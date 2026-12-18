"use strict";
/* ============================================================
   WALLU — Resident App
   Client-side simulation: no backend. All state lives in memory
   for the duration of the session (resets on reload).
   ============================================================ */

/* ---------------- UTILS ---------------- */
function rand(a,b){ return a + Math.random()*(b-a); }
function randi(a,b){ return Math.floor(rand(a,b+1)); }
function choice(arr){ return arr[randi(0,arr.length-1)]; }
function pad(n){ return String(n).padStart(2,'0'); }
function uid(prefix){ return prefix + '-' + Date.now().toString(36).slice(-5) + randi(100,999); }
function escapeHtml(s){ return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function fmtClock(d){ return pad(d.getHours())+':'+pad(d.getMinutes()); }
function fmtMMSS(sec){ sec = Math.max(0, Math.round(sec)); return pad(Math.floor(sec/60))+':'+pad(sec%60); }
function fmtDate(d){
  const days = ['dim','lun','mar','mer','jeu','ven','sam'];
  const months = ['jan','fév','mars','avr','mai','juin','juil','août','sept','oct','nov','déc'];
  return `${days[d.getDay()]} ${d.getDate()} ${months[d.getMonth()]}, ${fmtClock(d)}`;
}
function timeAgo(ts){
  const s = Math.max(0, Math.round((Date.now()-ts)/1000));
  if (s < 60) return 'à l\'instant';
  if (s < 3600) return Math.floor(s/60)+' min';
  if (s < 86400) return Math.floor(s/3600)+' h';
  return Math.floor(s/86400)+' j';
}
function el(html){ const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; }

/* ---------------- WORLD / PERSONA ----------------
   Mirrors the seed data used in the Control Center app for narrative
   consistency (same residence, same resident). */
const HOME = {
  lat: 14.7469, lng: -17.5117,           // Résidence Almadies, approx.
  residence: 'Résidence Almadies',
  building: 'A',
  unit: 'A-305',
};
const RESIDENT = {
  name: 'Fatou Sarr',
  phone: '+221 78 219 60 44',
  initials: 'FS',
};
// Must match control-center/js/app.js's and agent-app/js/app.js's
// WALLU_TENANT_ID exactly — same loose coupling as the rest of this
// cross-app link (see ../ARCHITECTURE-PROPOSAL.md).
const WALLU_TENANT_ID = 'sentinel-securite-sn';
// Swaps in the identity of whichever registered apartment's phone just
// logged in — see the AUTH FLOW section below for why this only ever runs
// for a number found via rpc_find_apartment_by_phone.
function applyRegisteredResident(entry){
  RESIDENT.name = entry.resident_name;
  RESIDENT.phone = entry.phone;
  RESIDENT.initials = entry.resident_name.split(' ').map(w=>w[0]).slice(0,2).join('').toUpperCase();
  HOME.lat = entry.lat;
  HOME.lng = entry.lng;
  HOME.residence = entry.residence_name;
  HOME.building = entry.building_code;
  HOME.unit = entry.unit;
}

const AGENT_NAMES = [
  { name:'Cheikh Tidiane Fall', vehicle:'Moto de patrouille', id:'SEC-007' },
  { name:'Aminata Ba', vehicle:'Véhicule 4x4', id:'SEC-003' },
  { name:'Ousmane Diallo', vehicle:'Moto de patrouille', id:'SEC-011' },
  { name:'Mariama Cissé', vehicle:'Véhicule de ronde', id:'SEC-005' },
];

/* ---------------- FREE PLAN — community escalation network ----------------
   Free-plan residents don't have a professional dispatch team behind them —
   an alert is relayed to other people instead: first their own emergency
   contacts, then (if nobody responds) nearby app holders, in two widening
   rings. Only app holders in the SAME résidence (permanent geolocation) are
   ever eligible — someone with the app who lives elsewhere never receives it,
   however physically close they might be (see `zone` below, used to build
   `excludedPool` in sendCommunityIncident). */
const FREE_CONTACTS_MAX = 5;
const NEARBY_APP_USERS = [
  // même résidence, à 100 m ou moins → éligibles dès la 2e alerte (stage 2)
  { name:'Khadija Ba',      unit:'B-102', zone:HOME.residence, distanceM:45 },
  { name:'Ibrahima Diallo', unit:'B-204', zone:HOME.residence, distanceM:70 },
  { name:'Aminata Cissé',   unit:'B-401', zone:HOME.residence, distanceM:95 },
  // même résidence, au-delà de 100 m → éligibles seulement à la 3e alerte (stage 3)
  { name:'Moussa Ndiaye',   unit:'A-101', zone:HOME.residence, distanceM:150 },
  { name:'Serigne Mbaye',   unit:'C-3',   zone:HOME.residence, distanceM:180 },
  { name:'Aida Diouf',      unit:'C-8',   zone:HOME.residence, distanceM:240 },
  // a l'app mais habite une autre résidence → jamais notifié, même très proche
  { name:'Cheikh Guèye',    unit:'A-18',  zone:'Résidence Ngor', distanceM:55 },
];

const TIER_META = {
  critical: { label:'Urgence critique', className:'crit', color:'var(--crit)', firstMsg:'Danger immédiat signalé — intervention prioritaire déclenchée.' },
  warn:     { label:'Alerte sécurité',  className:'warn', color:'var(--warn)', firstMsg:'Alerte de sécurité envoyée à votre équipe de proximité.' },
  assist:   { label:'Assistance',       className:'assist', color:'var(--assist)', firstMsg:'Demande d\'assistance transmise, un agent va vous contacter.' },
};

const STATUS_STEPS = [
  { key:'SENT',       label:'Envoyée' },
  { key:'ASSIGNED',   label:'Assignée' },
  { key:'EN_ROUTE',   label:'En route' },
  { key:'ON_SITE',    label:'Sur place' },
  { key:'RESOLVED',   label:'Résolue' },
];

/* ---------------- APP STATE ---------------- */
const STATE = {
  authed:false,
  phone:'',
  tab:'home',
  theme: 'system',
  plan: 'paid',           // 'paid' (current built experience) | 'free' (single-button + community escalation)
  locationShare: true,    // forced true and locked whenever plan==='free'
  safeCode: '1234',       // entered to genuinely cancel/resolve an alert
  duressCode: '4444',     // entered instead, under coercion — see DURESS PROTOCOL below
  online: true,           // best-effort connectivity signal — see CONNECTIVITY below
  forceOffline: false,    // demo-only manual override (Profil → Connectivité)
  dataSaver: !!window.__WALLU_DATASAVER__, // seeded before parse — see DATA SAVER below
  history: [],           // past + current incidents, newest first
  active: null,           // the currently open incident (or null)
  contacts: [
    { id:uid('CT'), name:'Amadou Fall', phone:'+221 76 402 88 17', relation:'Voisin (A-203)' },
    { id:uid('CT'), name:'Aïcha Diop',  phone:'+221 77 900 12 45', relation:'Sœur' },
  ],
  prefs: { push:true, sms:true, call:true },
  unread: 2,
};

/* ============================================================
   THEME
   ============================================================ */
const THEME_ICONS = { light:'i-sun', dark:'i-moon', system:'i-monitor' };
function applyTheme(mode){
  STATE.theme = mode;
  if (mode === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', mode);
  try{ localStorage.setItem('wallu-resident-theme', mode); }catch(e){}
  const btn = document.getElementById('btn-theme');
  if (btn) btn.querySelector('use').setAttribute('href', '#' + (mode==='dark' ? 'i-moon' : mode==='light' ? 'i-sun' : 'i-monitor'));
  const sub = document.getElementById('theme-label-sub');
  if (sub) sub.textContent = mode==='dark' ? 'Sombre' : mode==='light' ? 'Clair' : 'Système';
  document.querySelectorAll('.theme-opt').forEach(b=>{
    b.style.background = b.dataset.themeChoice === mode ? 'var(--accent-500)' : '';
    b.style.color = b.dataset.themeChoice === mode ? '#fff' : '';
  });
}
function initTheme(){
  let saved = null;
  try{ saved = localStorage.getItem('wallu-resident-theme'); }catch(e){}
  applyTheme(saved || 'system');
}

/* ============================================================
   TOASTS
   ============================================================ */
function clearToasts(){
  document.getElementById('toast-stack').innerHTML = '';
}
function toast(title, sub, kind){
  const stack = document.getElementById('toast-stack');
  const icoMap = { crit:'i-alert', good:'i-check' };
  const t = el(`<div class="toast ${kind||''}">
    <svg class="ico"><use href="#${icoMap[kind]||'i-bell'}"/></svg>
    <div class="tx"><div class="t">${escapeHtml(title)}</div>${sub?`<div class="s">${escapeHtml(sub)}</div>`:''}</div>
  </div>`);
  stack.appendChild(t);
  setTimeout(()=>{ t.style.transition='opacity .25s, transform .25s'; t.style.opacity='0'; t.style.transform='translateY(-8px)'; setTimeout(()=>t.remove(), 260); }, 3600);
}

/* ============================================================
   SHEET MODAL (generic bottom sheet used by contacts/FAQ/history/notifs)
   ============================================================ */
function openSheet(html){
  const sheet = document.getElementById('sheet-modal');
  sheet.innerHTML = html;
  document.getElementById('scrim').classList.add('open');
  requestAnimationFrame(()=> sheet.classList.add('open'));
}
/* Wires auto-advance/backspace behaviour onto a fresh set of 4 `.otp-d` boxes
   injected into a sheet (the static login OTP boxes wire themselves once at
   load — this is the same behaviour for boxes created on demand). */
function wireDigitInputs(container){
  const inputs = Array.from(container.querySelectorAll('.otp-d'));
  inputs.forEach((inp, i)=>{
    inp.addEventListener('input', ()=>{
      inp.value = inp.value.replace(/\D/g,'').slice(0,1);
      if (inp.value && inputs[i+1]) inputs[i+1].focus();
    });
    inp.addEventListener('keydown', (e)=>{
      if (e.key === 'Backspace' && !inp.value && inputs[i-1]) inputs[i-1].focus();
    });
  });
  return inputs;
}
function closeSheet(){
  document.getElementById('sheet-modal').classList.remove('open');
  document.getElementById('scrim').classList.remove('open');
}
document.getElementById('scrim').addEventListener('click', closeSheet);

/* ============================================================
   AUTH FLOW
   ============================================================ */
function showScreen(id){
  document.querySelectorAll('.screen').forEach(s=>s.classList.remove('active'));
  document.getElementById(id).classList.add('active');
}

// Builds the E.164 phone Supabase Auth/Twilio need (+221XXXXXXXXX) from
// whatever the resident typed — même normalisation que agent-app/js/app.js.
// Échappatoire volontaire pour les tests réels hors Sénégal (l'équipe du
// projet est basée au Japon, sans numéro sénégalais à disposition pour
// recevoir un vrai SMS) : si la saisie commence par "+", elle est déjà un
// numéro international complet — on la garde telle quelle au lieu de forcer
// +221 devant. rpc_find_apartment_by_phone compare par chiffres uniquement,
// donc le lookup fonctionne pareil pour ce genre de numéro de test.
function toE164Senegal(raw){
  const trimmed = String(raw||'').trim();
  if (trimmed.startsWith('+')) return trimmed.replace(/\s+/g,'');
  const digits = trimmed.replace(/\D/g,'').replace(/^221/, '');
  return '+221' + digits;
}
function setSendBusy(busy){
  const btn = document.getElementById('btn-send-otp');
  btn.disabled = busy;
  btn.innerHTML = busy ? 'Envoi en cours…' : 'Recevoir le code <svg><use href="#i-arrow"/></svg>';
}

document.getElementById('btn-send-otp').addEventListener('click', async ()=>{
  const val = document.getElementById('phone-input').value.trim();
  if (val.length < 6){ toast('Numéro invalide', 'Entrez un numéro de téléphone valide', 'crit'); return; }

  if (!window.WalluSupabase){
    toast('Service indisponible', 'Vérifiez votre connexion internet et réessayez.', 'crit');
    return;
  }

  setSendBusy(true);
  const { data: match, error: lookupError } = await WalluSupabase
    .rpc('rpc_find_apartment_by_phone', { p_tenant_id: WALLU_TENANT_ID, p_phone: val })
    .maybeSingle();

  if (lookupError){
    setSendBusy(false);
    toast('Erreur de connexion', 'Impossible de contacter le service — réessayez dans un instant.', 'crit');
    return;
  }
  if (!match){
    setSendBusy(false);
    toast('Numéro non reconnu', "Ce numéro n'est associé à aucun appartement de Sentinel Sécurité SN.", 'crit');
    return;
  }
  applyRegisteredResident(match);
  STATE.authApartmentId = match.apartment_id;

  const e164 = toE164Senegal(val);
  const { error: otpError } = await WalluSupabase.auth.signInWithOtp({ phone: e164 });
  setSendBusy(false);

  if (otpError){
    toast('Erreur d\'envoi', "Impossible d'envoyer le code SMS pour l'instant (" + otpError.message + ").", 'crit');
    return;
  }

  STATE.phone = match.phone;
  STATE.authPhoneE164 = e164;
  document.getElementById('otp-phone-display').textContent = match.phone;
  showScreen('screen-otp');
  setTimeout(()=> document.querySelector('.otp-d').focus(), 300);
  toast('Code envoyé', 'Un code de vérification a été envoyé par SMS');
});
document.getElementById('btn-back-phone').addEventListener('click', ()=> showScreen('screen-phone'));
document.getElementById('btn-resend').addEventListener('click', async (e)=>{
  e.preventDefault();
  if (!STATE.authPhoneE164 || !window.WalluSupabase) return;
  const { error } = await WalluSupabase.auth.signInWithOtp({ phone: STATE.authPhoneE164 });
  if (error) toast('Erreur', "Le renvoi du code a échoué, réessayez.", 'crit');
  else toast('Code renvoyé', 'Un nouveau code a été envoyé par SMS');
});

const otpInputs = Array.from(document.querySelectorAll('.otp-d'));
otpInputs.forEach((inp, i)=>{
  inp.addEventListener('input', ()=>{
    inp.value = inp.value.replace(/\D/g,'').slice(0,1);
    if (inp.value && otpInputs[i+1]) otpInputs[i+1].focus();
  });
  inp.addEventListener('keydown', (e)=>{
    if (e.key === 'Backspace' && !inp.value && otpInputs[i-1]) otpInputs[i-1].focus();
  });
});
document.getElementById('btn-verify-otp').addEventListener('click', async ()=>{
  const code = otpInputs.map(i=>i.value).join('');
  if (code.length < 6){ toast('Code incomplet', 'Entrez les 6 chiffres reçus par SMS', 'crit'); return; }
  if (!window.WalluSupabase || !STATE.authPhoneE164){
    toast('Erreur', 'Session de connexion perdue — revenez en arrière et réessayez.', 'crit');
    return;
  }

  const btn = document.getElementById('btn-verify-otp');
  btn.disabled = true;

  const { data, error } = await WalluSupabase.auth.verifyOtp({
    phone: STATE.authPhoneE164,
    token: code,
    type: 'sms',
  });

  if (error){
    btn.disabled = false;
    toast('Code incorrect', error.message || 'Vérifiez le code reçu par SMS et réessayez.', 'crit');
    return;
  }

  // Lie le compte Supabase tout juste authentifié (auth.users) à l'identité
  // résident déjà trouvée via rpc_find_apartment_by_phone — upsert, car une
  // reconnexion ultérieure du même résident retombe sur un profil existant.
  const user = data.user;
  if (user){
    await WalluSupabase.from('profiles').upsert({
      id: user.id,
      tenant_id: WALLU_TENANT_ID,
      role: 'resident',
      phone: RESIDENT.phone,
      apartment_id: STATE.authApartmentId,
    }, { onConflict: 'id' });
  }

  btn.disabled = false;
  STATE.authed = true;
  showScreen('screen-app');
  document.getElementById('hdr-greet').textContent = greeting() + ',';
  document.getElementById('hdr-avatar').textContent = RESIDENT.initials;
  document.getElementById('hdr-locname').lastElementChild ? null : null;
  setPlan(STATE.plan);
  updateConnectivityUI();
  renderHome();
});

/* ============================================================
   PLAN (Gratuit / Payant) — toggled from Profil for this demo,
   since there is no billing backend to derive it from.
   ============================================================ */
function setPlan(plan){
  STATE.plan = plan === 'free' ? 'free' : 'paid';
  document.getElementById('home-premium').hidden = STATE.plan === 'free';
  document.getElementById('home-free').hidden = STATE.plan !== 'free';
  const pill = document.getElementById('hdr-plan-pill');
  pill.textContent = STATE.plan === 'free' ? 'Gratuit' : 'Payant';
  pill.classList.toggle('paid', STATE.plan === 'paid');
  if (STATE.plan === 'free') STATE.locationShare = true; // spec: shared by default and locked on free
  if (STATE.tab === 'profile') renderProfile();
  if (STATE.tab === 'home') renderHome();
}
function greeting(){
  const h = new Date().getHours();
  const first = RESIDENT.name.split(' ')[0];
  if (h < 12) return `Bonjour ${first}`;
  if (h < 18) return `Bon après-midi ${first}`;
  return `Bonsoir ${first}`;
}

/* ============================================================
   TAB NAVIGATION
   ============================================================ */
document.querySelectorAll('.tab-item').forEach(btn=>{
  btn.addEventListener('click', ()=> switchTab(btn.dataset.tab));
});
document.getElementById('link-see-history').addEventListener('click', ()=> switchTab('history'));
function switchTab(tab){
  STATE.tab = tab;
  document.querySelectorAll('.tab-item').forEach(b=>b.classList.toggle('active', b.dataset.tab===tab));
  document.querySelectorAll('.tab-panel').forEach(p=>p.hidden = true);
  document.getElementById('tab-'+tab).hidden = false;
  if (tab==='home') renderHome();
  if (tab==='history') renderHistory();
  if (tab==='profile') renderProfile();
}

/* ============================================================
   HOME TAB
   ============================================================ */
function renderHome(){
  const card = document.getElementById('status-card');
  const title = document.getElementById('status-title');
  const sub = document.getElementById('status-sub');
  if (STATE.active){
    card.classList.add('alerting');
    card.querySelector('.ico use').setAttribute('href', '#i-siren');
    title.textContent = 'Alerte en cours';
    sub.textContent = TIER_META[STATE.active.tier].label + ' · ' + STATE.active.unit;
  } else {
    card.classList.remove('alerting');
    card.querySelector('.ico use').setAttribute('href', '#i-shield-check');
    title.textContent = 'Tout va bien';
    sub.textContent = 'Aucun incident actif sur votre résidence';
  }

  const recent = STATE.history.slice(0,3);
  const listEl = document.getElementById('recent-activity-card');
  if (!recent.length){
    listEl.innerHTML = `<div class="empty-note">Aucune activité récente. Votre historique apparaîtra ici.</div>`;
  } else {
    listEl.innerHTML = recent.map(inc => activityRowHTML(inc)).join('');
    listEl.querySelectorAll('[data-inc]').forEach(row=> row.addEventListener('click', ()=> openHistoryDetail(row.dataset.inc)));
  }
}
function activityRowHTML(inc){
  const meta = TIER_META[inc.tier];
  const st = incidentStatusPill(inc);
  return `<div class="act-item" data-inc="${inc.id}" style="cursor:pointer">
    <span class="act-dot ${meta.className}"></span>
    <span class="tx"><span class="t">${meta.label}${inc.mode==='sms' ? ' · SMS' : ''}</span><span class="s">${inc.unit} · ${st.text}</span></span>
    <span class="when">${timeAgo(inc.createdAt)}</span>
  </div>`;
}
function incidentStatusPill(inc){
  if (inc.mode === 'sms') return inc.status === 'SMS_SENT' ? { cls:'good', text:'Envoyée par SMS' } : { cls:'warn', text:'SMS prêt à envoyer' };
  if (inc.status === 'FALSE_ALARM') return { cls:'neutral', text:'Fausse alerte' };
  if (inc.status === 'RESOLVED') return { cls:'good', text:'Résolue' };
  if (inc.mode === 'community'){
    if (inc.status === 'CONFIRMED') return { cls:'good', text:'Confirmée' };
    return { cls:'warn', text: COMMUNITY_STATUS_TEXT[inc.status] || inc.status };
  }
  const step = STATUS_STEPS.find(s=>s.key===inc.status);
  return { cls:'warn', text: step ? step.label : inc.status };
}

document.getElementById('btn-call-security').addEventListener('click', ()=>{
  toast('Appel en cours…', 'Ligne directe centre de contrôle — Sentinel Sécurité SN');
});
document.getElementById('btn-share-location').addEventListener('click', ()=>{
  toast('Position partagée', 'Votre équipe de sécurité peut voir votre position pendant 15 minutes');
});
document.querySelectorAll('.tier-btn').forEach(btn=>{
  btn.addEventListener('click', ()=> openTrigger(btn.dataset.tier));
});

/* ============================================================
   TRIGGER / HOLD-TO-SEND OVERLAY
   ============================================================ */
const HOLD_MS = 1400;
let holdRAF = null, holdStart = null, holdActive = false;
const RING_CIRC = 2 * Math.PI * 85; // r=85

function openTrigger(tier){
  clearToasts();
  const scr = document.getElementById('trigger-screen');
  scr.className = 'trigger-screen ' + tier;
  scr.hidden = false;
  document.getElementById('trigger-title').textContent = TIER_META[tier].label;
  document.getElementById('trigger-sub').textContent = isOfflineMode()
    ? 'Aucune connexion internet détectée : maintenez le bouton pour préparer un SMS d\'alerte vers votre opérateur, sans données mobiles.'
    : STATE.plan === 'free'
    ? 'Maintenez le bouton appuyé pour alerter vos contacts d\'urgence, puis vos voisins si personne ne répond, et partager votre position.'
    : 'Maintenez le bouton appuyé pour alerter immédiatement votre équipe de sécurité et partager votre position.';
  scr.dataset.tier = tier;
  resetHoldRing();
}
document.getElementById('btn-close-trigger').addEventListener('click', closeTrigger);
function closeTrigger(){
  document.getElementById('trigger-screen').hidden = true;
  cancelHold();
}
function resetHoldRing(){
  const ring = document.getElementById('hold-ring-fg').querySelector('circle');
  ring.style.strokeDasharray = RING_CIRC;
  ring.style.strokeDashoffset = RING_CIRC;
}
function cancelHold(){
  holdActive = false;
  if (holdRAF) cancelAnimationFrame(holdRAF);
  document.getElementById('hold-btn').classList.remove('pressed');
  resetHoldRing();
  document.getElementById('hold-btn-label').textContent = 'MAINTENIR';
}
const holdBtn = document.getElementById('hold-btn');
function holdStep(ts){
  if (!holdActive) return;
  if (!holdStart) holdStart = ts;
  const elapsed = ts - holdStart;
  const pct = Math.min(1, elapsed / HOLD_MS);
  const ring = document.getElementById('hold-ring-fg').querySelector('circle');
  ring.style.strokeDashoffset = RING_CIRC * (1 - pct);
  if (pct >= 1){
    holdActive = false;
    const tier = document.getElementById('trigger-screen').dataset.tier;
    dispatchOnTrigger(tier);
    return;
  }
  holdRAF = requestAnimationFrame(holdStep);
}
function startHold(e){
  e.preventDefault();
  holdActive = true; holdStart = null;
  holdBtn.classList.add('pressed');
  document.getElementById('hold-btn-label').textContent = 'CONTINUEZ…';
  holdRAF = requestAnimationFrame(holdStep);
}
function endHold(){
  if (!holdActive) return;
  cancelHold();
}
holdBtn.addEventListener('pointerdown', startHold);
holdBtn.addEventListener('pointerup', endHold);
holdBtn.addEventListener('pointerleave', endHold);
holdBtn.addEventListener('pointercancel', endHold);
document.getElementById('btn-tap-send').addEventListener('click', ()=>{
  const tier = document.getElementById('trigger-screen').dataset.tier;
  dispatchOnTrigger(tier);
});
function dispatchOnTrigger(tier){
  if (isOfflineMode()) sendSmsFallbackAlert(tier);
  else if (STATE.plan === 'free') sendCommunityIncident();
  else sendIncident(tier);
}

/* ============================================================
   CONNECTIVITY & SMS/USSD FALLBACK (faible couverture internet)
   ------------------------------------------------------------
   Senegal-style connectivity reality: near-universal GSM/SMS coverage and
   SIM ownership, but a meaningful share of the population without an active
   data plan or in a low-coverage area (DataReportal 2026: ~39% of Senegal's
   population still offline despite 91%+ of mobile connections supporting
   3G/4G — the gap is data cost/usage, not network absence). Inspired by
   Ushahidi's SMS-first reporting channel (built for exactly this reality,
   used at scale with zero internet access) and by how Orange Money/Wave
   already rely on plain USSD in Senegal — this app degrades the same way:
     1) The app shell itself stays usable offline (see sw.js).
     2) With signal but no data, triggering an alert opens a pre-filled SMS
        to the security center instead of the normal data-based dispatch —
        works on any phone, any plan, as long as SMS credit remains.
     3) As a last resort, a USSD quick-dial link is offered too.
   `navigator.onLine` alone only reflects the OS/adapter state, not real
   reachability, so it's combined with a lightweight periodic same-origin
   fetch probe for a more trustworthy signal — plus a manual demo override
   since this sandboxed demo can't literally cut the connection for you.
   ============================================================ */
const SECURITY_SMS_NUMBER = '+221 33 800 00 00'; // numéro vert du centre de sécurité (démonstration)
const SECURITY_USSD_CODE = '*144*7#';            // raccourci démonstratif, style Orange Money

function isOfflineMode(){ return STATE.forceOffline || !STATE.online; }

/* ============================================================
   DATA SAVER MODE — inspired by Cell Broadcast / disaster-alert platforms'
   obsession with minimal payload, and by data-saver modes of apps like
   Facebook Lite: when active, the app never fetches web fonts nor the
   Leaflet map library/tiles (decided in index.html <head>, before any
   external request is even issued), and the live-tracking screen falls
   back to a lightweight inline HTML/SVG progress track instead of an
   interactive map — see buildLightweightTrack()/updateLightweightTrack().
   ============================================================ */
function isDataSaverMode(){ return !!STATE.dataSaver; }
function setDataSaver(on){
  STATE.dataSaver = on;
  try{ localStorage.setItem('wallu-resident-datasaver', on ? '1' : '0'); }catch(e){}
  updateDataSaverUI();
  toast(on ? 'Mode données économes activé' : 'Mode données économes désactivé',
    on ? 'Polices web et carte interactive désactivées — prend effet au prochain chargement de l\'app' : null,
    on ? 'warn' : 'good');
}
function updateDataSaverUI(){
  const toggle = document.getElementById('switch-datasaver');
  if (toggle) toggle.classList.toggle('on', isDataSaverMode());
  const hint = document.getElementById('datasaver-hint');
  if (hint) hint.style.display = (!isDataSaverMode() && window.__WALLU_DATASAVER_AUTOSUGGEST__) ? 'block' : 'none';
}

function setOnlineState(online){
  if (STATE.online === online) return;
  STATE.online = online;
  updateConnectivityUI();
}
window.addEventListener('online', ()=> setOnlineState(true));
window.addEventListener('offline', ()=> setOnlineState(false));

async function probeConnectivity(){
  if (STATE.forceOffline) return; // manual override already forces the UI, skip the noisy probe
  try{
    const ctrl = new AbortController();
    const timer = setTimeout(()=> ctrl.abort(), 2500);
    await fetch('manifest.json?_=' + Date.now(), { cache:'no-store', signal: ctrl.signal });
    clearTimeout(timer);
    setOnlineState(true);
  } catch(e){
    setOnlineState(false);
  }
}

function updateConnectivityUI(){
  const offline = isOfflineMode();
  const banner = document.getElementById('offline-banner');
  if (banner) banner.hidden = !offline;
  const pill = document.getElementById('connectivity-pill');
  const sub = document.getElementById('connectivity-sub');
  if (pill){
    pill.className = 'pill ' + (offline ? 'warn' : 'good');
    pill.innerHTML = `<span class="d"></span>${offline ? 'Mode SMS de secours' : 'En ligne'}`;
  }
  if (sub) sub.textContent = offline
    ? 'Aucune donnée détectée — les alertes basculent automatiquement en SMS'
    : 'En ligne — les alertes utilisent le suivi en direct';
  const toggle = document.getElementById('switch-force-offline');
  if (toggle) toggle.classList.toggle('on', STATE.forceOffline);
}

function smsBodyFor(tier){
  const label = (TIER_META[tier] && TIER_META[tier].label) || 'Alerte sécurité';
  return `WALLU ALERTE - ${label} - ${RESIDENT.name} - ${HOME.residence} ${HOME.unit} - Tel ${RESIDENT.phone} - Envoyé sans connexion data`;
}
function smsUriFor(tier){
  return `sms:${SECURITY_SMS_NUMBER.replace(/\s+/g,'')}?body=${encodeURIComponent(smsBodyFor(tier))}`;
}
function ussdTelHref(){
  return 'tel:' + encodeURIComponent(SECURITY_USSD_CODE);
}

function sendSmsFallbackAlert(tier){
  document.getElementById('trigger-screen').hidden = true;
  cancelHold();
  const now = Date.now();
  const inc = {
    id: uid('INC'), mode:'sms', tier, status:'SMS_READY',
    unit: HOME.unit, residence: HOME.residence, createdAt: now,
    log: [{ at: now, text: `SMS d'alerte préparé pour ${SECURITY_SMS_NUMBER} — aucune connexion internet détectée.` }],
  };
  STATE.history.unshift(inc);
  STATE.active = inc;
  renderHome();
  openSmsFallbackScreen(inc);
}
function openSmsFallbackScreen(inc){
  openSheet(`
    <div class="head"><h3>Envoyer par SMS</h3><button class="icon-btn" id="sheet-close"><svg><use href="#i-x"/></svg></button></div>
    <p style="font-size:12.5px;color:var(--text-muted);margin-bottom:14px">Aucune connexion internet n'a été détectée. Votre alerte va être envoyée par SMS à votre opérateur, sans données mobiles — appuyez sur « Ouvrir l'application SMS », vérifiez le message pré-rempli, puis envoyez-le normalement.</p>
    <div class="sms-preview">
      <div class="sms-to"><svg class="icon-sm" style="width:12px;height:12px;display:inline;vertical-align:-2px"><use href="#i-message"/></svg> À ${escapeHtml(SECURITY_SMS_NUMBER)}</div>
      <div class="sms-body">${escapeHtml(smsBodyFor(inc.tier))}</div>
    </div>
    <a class="btn btn-primary" id="btn-open-sms-app" href="${smsUriFor(inc.tier)}">Ouvrir l'application SMS</a>
    <button class="btn btn-ghost" style="margin-top:8px" id="btn-confirm-sms-sent">J'ai envoyé le SMS</button>
    <p class="hint" style="margin-top:14px">Pas de réseau SMS non plus ? <a href="${ussdTelHref()}">Composez ${escapeHtml(SECURITY_USSD_CODE)}</a> pour déclencher une alerte via le service USSD de votre opérateur.</p>
  `);
  document.getElementById('sheet-close').addEventListener('click', closeSheet);
  document.getElementById('btn-confirm-sms-sent').addEventListener('click', ()=>{
    inc.status = 'SMS_SENT';
    inc.log.push({ at: Date.now(), text: 'Résident confirme l\'envoi du SMS.' });
    if (STATE.active && STATE.active.id === inc.id) STATE.active = null;
    closeSheet();
    toast('SMS envoyé', 'Votre équipe de sécurité vous recontactera dès réception', 'good');
    renderHome();
  });
}

/* ============================================================
   INCIDENT LIFECYCLE SIMULATION
   ============================================================ */
const SIM_SPEED = 6; // 1 real second = 6 simulated seconds of ETA countdown
let simTimer = null;
let alertMap = null, agentMarkerObj = null, residentMarkerObj = null;

function sendIncident(tier){
  document.getElementById('trigger-screen').hidden = true;
  cancelHold();

  const startOffsetLat = rand(-0.012, 0.012);
  const startOffsetLng = rand(-0.012, 0.012);
  const inc = {
    id: uid('INC'),
    mode: 'dispatch',
    tier,
    unit: HOME.unit,
    residence: HOME.residence,
    createdAt: Date.now(),
    status: 'SENT',
    agent: null,
    etaSec: 0,
    totalEtaSec: 0,
    startPos: { lat: HOME.lat + startOffsetLat, lng: HOME.lng + startOffsetLng },
    log: [ { at: Date.now(), text: TIER_META[tier].firstMsg } ],
  };
  STATE.active = inc;
  STATE.history.unshift(inc);
  STATE.unread++;

  clearToasts();
  openAlertScreen();
  toast(TIER_META[tier].label + ' envoyée', 'Votre position a été transmise au centre de contrôle', tier==='critical'?'crit':undefined);

  simTimer = setInterval(()=> simTick(inc), 250);
  simTick(inc, true);
}

function simTick(inc, immediate){
  if (!STATE.active || STATE.active.id !== inc.id) return;
  const now = Date.now();

  if (inc.status === 'SENT'){
    inc._sentAt = inc._sentAt || now;
    if (immediate) inc._assignAt = now + randi(2200, 3800);
    if (now >= inc._assignAt){
      inc.status = 'ASSIGNED';
      const a = choice(AGENT_NAMES);
      inc.agent = { ...a, initials: a.name.split(' ').map(w=>w[0]).slice(0,2).join('') };
      inc.log.push({ at: now, text: `${inc.agent.name} a accepté l'intervention.` });
      toast('Agent assigné', inc.agent.name + ' prend en charge votre alerte');
      inc.totalEtaSec = randi(180, 340);
      inc.etaSec = inc.totalEtaSec;
      inc._enRouteAt = now + 1400;
      renderAlertScreen(inc);
    }
  } else if (inc.status === 'ASSIGNED'){
    if (now >= inc._enRouteAt){
      inc.status = 'EN_ROUTE';
      inc.log.push({ at: now, text: `${inc.agent.name} est en route vers votre position.` });
      ensureAlertMap(inc);
      renderAlertScreen(inc);
    }
  } else if (inc.status === 'EN_ROUTE'){
    const dt = 0.25 * SIM_SPEED;
    inc.etaSec = Math.max(0, inc.etaSec - dt);
    updateAgentPosition(inc);
    updateEtaDisplay(inc);
    if (inc.etaSec <= 0){
      inc.status = 'ON_SITE';
      inc.log.push({ at: now, text: `${inc.agent.name} est arrivé sur place.` });
      inc._onSiteAt = now;
      toast('Agent sur place', inc.agent.name + ' est arrivé à ' + inc.unit, 'good');
      renderAlertScreen(inc);
    }
  } else if (inc.status === 'ON_SITE'){
    if (now - inc._onSiteAt > 11000){
      resolveIncident(inc);
    }
  }
}

let mapUnavailable = false;
function ensureAlertMap(inc){
  if (isDataSaverMode()) { buildLightweightTrack(inc); return; }
  if (mapUnavailable || typeof L === 'undefined') { mapUnavailable = true; buildLightweightTrack(inc); return; }
  try{
    if (alertMap) { fitAlertBounds(inc); return; }
    alertMap = L.map('alert-map', { zoomControl:false, attributionControl:true }).setView([HOME.lat, HOME.lng], 15);
    // Esri's free World Street Map basemap — no API key required, unlike the
    // raw OpenStreetMap tile server (which blocks embedded/app traffic beyond
    // very light use) or CARTO's raster basemaps (which now require an
    // account/key). Esri's tile URL is z/y/x, not the usual z/x/y — note the
    // swapped {y}/{x} below.
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', {
      attribution: 'Tiles &copy; Esri — Source: Esri, DeLorme, NAVTEQ',
      maxZoom: 19,
    }).addTo(alertMap);

    residentMarkerObj = L.marker([HOME.lat, HOME.lng], {
      icon: L.divIcon({ className:'', html:'<div class="wallu-marker-resident"></div>', iconSize:[16,16] })
    }).addTo(alertMap);

    agentMarkerObj = L.marker([inc.startPos.lat, inc.startPos.lng], {
      icon: L.divIcon({ className:'', html:'<div class="wallu-marker-agent"><svg><use href="#i-car"/></svg></div>', iconSize:[34,34] })
    }).addTo(alertMap);

    fitAlertBounds(inc);
  }catch(e){ mapUnavailable = true; buildLightweightTrack(inc); console.warn('Wallu: carte indisponible, poursuite sans carte.', e); }
}
function fitAlertBounds(inc){
  const bounds = L.latLngBounds([ [HOME.lat, HOME.lng], [inc.startPos.lat, inc.startPos.lng] ]);
  alertMap.fitBounds(bounds, { padding:[60,60] });
}
function updateAgentPosition(inc){
  if (isDataSaverMode() || mapUnavailable || typeof L === 'undefined') { updateLightweightTrack(inc); return; }
  if (!agentMarkerObj) return;
  try{
    const pct = 1 - (inc.etaSec / inc.totalEtaSec);
    const lat = inc.startPos.lat + (HOME.lat - inc.startPos.lat) * pct;
    const lng = inc.startPos.lng + (HOME.lng - inc.startPos.lng) * pct;
    agentMarkerObj.setLatLng([lat, lng]);
  }catch(e){ /* map unavailable, ignore */ }
}

/* Lightweight, data-saver-friendly stand-in for the Leaflet map: an inline
   HTML/SVG progress track (resident ↔ agent) with no external request at
   all — no tiles, no map library, just a fill bar sized from the same
   inc.etaSec/inc.totalEtaSec ratio the real map uses to move its marker. */
function buildLightweightTrack(inc){
  const wrap = document.getElementById('alert-map');
  if (!wrap) return;
  wrap.innerHTML = `
    <div class="lite-track">
      <div class="lt-row">
        <div class="lt-pt lt-home"><svg><use href="#i-home"/></svg></div>
        <div class="lt-bar">
          <div class="lt-fill" id="lt-fill"></div>
          <div class="lt-pt lt-agent" id="lt-agent-pt"><svg><use href="#i-car"/></svg></div>
        </div>
      </div>
      <div class="lt-caption"><svg style="width:12px;height:12px;display:inline;vertical-align:-2px"><use href="#i-wifi-off"/></svg> Mode données économes — carte désactivée, position approximative</div>
    </div>`;
  updateLightweightTrack(inc);
}
function updateLightweightTrack(inc){
  const fill = document.getElementById('lt-fill');
  const pt = document.getElementById('lt-agent-pt');
  if (!fill || !pt || !inc.totalEtaSec) return;
  const pct = Math.max(0, Math.min(1, 1 - (inc.etaSec / inc.totalEtaSec))); // 0 = agent far, 1 = agent arrived
  fill.style.width = (pct * 100) + '%';
  pt.style.left = 'calc(' + ((1 - pct) * 100) + '% - 15px)';
}
function updateEtaDisplay(inc){
  const etaEl = document.getElementById('agent-eta-val');
  if (etaEl) etaEl.textContent = fmtMMSS(inc.etaSec);
}

function resolveIncident(inc){
  inc.status = 'RESOLVED';
  inc.log.push({ at: Date.now(), text: 'Incident marqué comme résolu.' });
  toast('Incident résolu', 'Merci, votre équipe de sécurité reste disponible', 'good');
  renderAlertScreen(inc);
  clearInterval(simTimer);
  setTimeout(()=>{
    if (STATE.active && STATE.active.id === inc.id){
      STATE.active = null;
      closeAlertScreen();
      renderHome();
    }
  }, 2600);
}
function cancelIncident(inc, falseAlarm){
  clearInterval(simTimer);
  inc.status = falseAlarm ? 'FALSE_ALARM' : 'RESOLVED';
  inc.log.push({ at: Date.now(), text: falseAlarm ? 'Marqué comme fausse alerte par le résident.' : 'Alerte annulée par le résident.' });
  STATE.active = null;
  toast(falseAlarm ? 'Fausse alerte enregistrée' : 'Alerte annulée', null);
  closeAlertScreen();
  renderHome();
}

/* ---------------- ACTIVE ALERT SCREEN (open/close/render) ---------------- */
let elapsedTimer = null;
function openAlertScreen(){
  document.getElementById('alert-screen').hidden = false;
  document.getElementById('alert-ref').textContent = STATE.active.id;
  renderAlertScreen(STATE.active);
  elapsedTimer = setInterval(()=>{
    if (!STATE.active) return;
    const s = Math.floor((Date.now() - STATE.active.createdAt)/1000);
    document.getElementById('alert-elapsed').textContent = fmtMMSS(s);
  }, 1000);
}
function closeAlertScreen(){
  document.getElementById('alert-screen').hidden = true;
  if (elapsedTimer) clearInterval(elapsedTimer);
  if (alertMap){ alertMap.remove(); alertMap = null; agentMarkerObj = null; residentMarkerObj = null; }
}
document.getElementById('btn-minimize-alert').addEventListener('click', ()=>{
  // Minimize just hides the screen; the alert keeps progressing in the background
  // and the status card on Home reflects it. Tapping it again from Home reopens it.
  document.getElementById('alert-screen').hidden = true;
  renderHome();
});
document.getElementById('status-card').addEventListener('click', ()=>{
  if (!STATE.active) return;
  if (STATE.active.mode === 'community'){ document.getElementById('community-screen').hidden = false; renderCommunityScreen(STATE.active); }
  else if (STATE.active.mode === 'sms'){ openSmsFallbackScreen(STATE.active); }
  else { document.getElementById('alert-screen').hidden = false; renderAlertScreen(STATE.active); }
});

const STATUS_DOT_COLOR = { SENT:'var(--warn)', ASSIGNED:'var(--warn)', EN_ROUTE:'var(--accent-500)', ON_SITE:'var(--good)', RESOLVED:'var(--good)' };
const STATUS_TEXT = { SENT:'Recherche d\'un agent…', ASSIGNED:'Agent assigné…', EN_ROUTE:'Agent en route', ON_SITE:'Agent sur place', RESOLVED:'Incident résolu' };

function renderAlertScreen(inc){
  document.getElementById('alert-status-dot').style.background = STATUS_DOT_COLOR[inc.status] || 'var(--warn)';
  document.getElementById('alert-status-text').textContent = STATUS_TEXT[inc.status] || inc.status;

  const stepIdx = STATUS_STEPS.findIndex(s=>s.key === (inc.status==='FALSE_ALARM' ? 'SENT' : inc.status));
  document.getElementById('alert-stepper').innerHTML = STATUS_STEPS.map((s,i)=>{
    const cls = i < stepIdx ? 'done' : i === stepIdx ? 'current' : '';
    return `<div class="step ${cls}"><span class="sdot">${i<stepIdx?'<svg><use href="#i-check"/></svg>':''}</span><span class="slabel">${s.label}</span></div>`;
  }).join('');

  const zone = document.getElementById('alert-agent-zone');
  if (!inc.agent){
    zone.innerHTML = `<div class="center-col" style="padding:18px 0">
      <div class="spinner" style="border-color:var(--border-strong);border-top-color:var(--accent-500);margin-bottom:10px"></div>
      <p style="font-size:12.5px;color:var(--text-muted)">Attribution d'un agent de sécurité disponible…</p>
      <button class="btn btn-danger-outline" style="margin-top:16px" id="btn-cancel-alert">Annuler l'alerte</button>
    </div>`;
  } else {
    const showEta = inc.status === 'EN_ROUTE';
    zone.innerHTML = `
      <div class="agent-card-row">
        <div class="av">${inc.agent.initials}</div>
        <div class="tx">
          <div class="n">${escapeHtml(inc.agent.name)}</div>
          <div class="s"><svg><use href="#i-car"/></svg>${inc.agent.vehicle} · ${inc.agent.id}</div>
        </div>
        ${showEta ? `<div class="eta"><div class="n" id="agent-eta-val">${fmtMMSS(inc.etaSec)}</div><div class="u">ETA</div></div>` : ''}
      </div>
      <div class="agent-actions">
        <button class="btn btn-ghost" id="btn-call-agent"><svg><use href="#i-phone"/></svg>Appeler</button>
        ${inc.status === 'ON_SITE'
          ? `<button class="btn btn-primary" id="btn-mark-resolved"><svg><use href="#i-check"/></svg>Marquer résolu</button>`
          : `<button class="btn btn-danger-outline" id="btn-cancel-alert">Fausse alerte</button>`}
      </div>`;
  }
  const callBtn = document.getElementById('btn-call-agent');
  if (callBtn) callBtn.addEventListener('click', ()=> toast('Appel en cours…', inc.agent.name));
  const cancelBtn = document.getElementById('btn-cancel-alert');
  if (cancelBtn) cancelBtn.addEventListener('click', ()=> confirmCancelAlert(inc));
  const resolveBtn = document.getElementById('btn-mark-resolved');
  if (resolveBtn) resolveBtn.addEventListener('click', ()=> resolveIncident(inc));
}

/* ============================================================
   DURESS PROTOCOL (code de détresse)
   ------------------------------------------------------------
   Cancelling an active alert — either the professional dispatch flow or the
   free-plan community escalation — now requires entering a 4-digit code,
   the way a real alarm panel requires a code to disarm. Two codes are
   recognized: the resident's normal "code de sécurité" cancels for real,
   and a separate "code de détresse" produces the EXACT SAME outward result
   (same toast, same screen transition, same wording) so nothing on screen
   ever gives away that anything different happened — but it silently flags
   the incident (`inc.duress = true`) with a chronology entry, standing in
   for a real silent alert to the Control Center requesting a discreet
   response (no siren, no lights, unannounced approach), inspired by the
   duress-PIN pattern used by professional alarm monitoring platforms.
   ============================================================ */
function confirmCancelWithCode(inc, opts){
  openSheet(`
    <div class="head"><h3>Confirmer l'annulation</h3><button class="icon-btn" id="sheet-close"><svg><use href="#i-x"/></svg></button></div>
    <p style="font-size:13px;color:var(--text-muted);margin-bottom:16px">${opts.subtitle}</p>
    <div class="field">
      <label>Code de sécurité</label>
      <div class="otp-row" id="cancel-code-row">
        <input class="otp-d" type="tel" inputmode="numeric" maxlength="1">
        <input class="otp-d" type="tel" inputmode="numeric" maxlength="1">
        <input class="otp-d" type="tel" inputmode="numeric" maxlength="1">
        <input class="otp-d" type="tel" inputmode="numeric" maxlength="1">
      </div>
    </div>
    <button class="btn btn-danger-outline" id="btn-confirm-code">Valider</button>
    <button class="btn btn-ghost" style="margin-top:8px" id="sheet-cancel">Retour</button>
  `);
  const inputs = wireDigitInputs(document.getElementById('cancel-code-row'));
  setTimeout(()=> inputs[0] && inputs[0].focus(), 250);
  document.getElementById('sheet-close').addEventListener('click', closeSheet);
  document.getElementById('sheet-cancel').addEventListener('click', closeSheet);
  document.getElementById('btn-confirm-code').addEventListener('click', ()=>{
    const code = inputs.map(i=>i.value).join('');
    if (code.length < 4){ toast('Code incomplet', 'Entrez les 4 chiffres', 'crit'); return; }
    if (code === STATE.duressCode){
      closeSheet();
      opts.onValidated(true);
    } else if (code === STATE.safeCode){
      closeSheet();
      opts.onValidated(false);
    } else {
      toast('Code incorrect', 'Réessayez', 'crit');
      inputs.forEach(i=> i.value='');
      inputs[0].focus();
    }
  });
}
function triggerDuressIfNeeded(inc, duress, proceedFn){
  if (duress){
    inc.duress = true;
    inc.log.push({ at: Date.now(), text: 'Code de détresse saisi — alerte silencieuse transmise au Control Center, intervention discrète demandée.' });
  }
  proceedFn(); // outward experience stays identical whether duress or not
}
function confirmCancelAlert(inc){
  confirmCancelWithCode(inc, {
    subtitle: 'Entrez votre code de sécurité pour confirmer que vous êtes en sécurité et marquer cette alerte comme fausse alerte. L\'équipe de sécurité en sera informée.',
    onValidated: (duress) => triggerDuressIfNeeded(inc, duress, () => cancelIncident(inc, true)),
  });
}

/* ============================================================
   COMMUNITY ESCALATION ENGINE (free plan — no professional dispatch)
   ------------------------------------------------------------
   Stage 1 (t=0s):   the resident's own emergency contacts (max 5).
   Stage 2 (t=60s):  if nobody has acknowledged, widen to app holders who
                      live in the SAME résidence and are within 100 m.
   Stage 3 (t=180s): if still nobody, widen again to app holders in the
                      same résidence beyond 100 m.
   People who have the app but live in a different résidence are never
   notified, at any stage (see `excludedPool`), and stage 2/3 recipients
   are drawn only from people already known to be residents of this
   building group ("same zone, based on permanent geolocation").
   Real acknowledgment would come from someone else's phone, which this
   single-device demo can't produce — so, like the professional dispatch
   engine's randomized agent-assignment timing, whether/when someone
   responds is decided once at send time and simply played back on a
   compressed clock (COMMUNITY_SIM_SPEED) so a 3-minute escalation is
   watchable without literally waiting 3 minutes.
   ============================================================ */
const COMMUNITY_SIM_SPEED = 5; // 1 real second = 5 simulated seconds, this clock only
const STAGE2_AT_SEC = 60;
const STAGE3_AT_SEC = 180;
const COMMUNITY_STATUS_TEXT = {
  STAGE1:'Contacts notifiés', STAGE2:'Élargie — voisins à 100 m',
  STAGE3:'Élargie — voisins au-delà de 100 m', CONFIRMED:'Confirmée', RESOLVED:'Résolue',
};
const COMMUNITY_STATUS_DOT = {
  STAGE1:'var(--warn)', STAGE2:'var(--warn)', STAGE3:'var(--crit)', CONFIRMED:'var(--good)', RESOLVED:'var(--good)',
};
let communityTimer = null, communityElapsedTimer = null;

function sendCommunityIncident(){
  document.getElementById('trigger-screen').hidden = true;
  cancelHold();

  const contacts = STATE.contacts.slice(0, FREE_CONTACTS_MAX);
  const stage2Pool = NEARBY_APP_USERS.filter(u => u.zone === HOME.residence && u.distanceM <= 100);
  const stage3Pool = NEARBY_APP_USERS.filter(u => u.zone === HOME.residence && u.distanceM > 100);
  const excludedPool = NEARBY_APP_USERS.filter(u => u.zone !== HOME.residence);

  // Decided once, up front — see comment above.
  const roll = Math.random();
  let resolveAtSimSec;
  if (roll < 0.3) resolveAtSimSec = randi(15, 55);                                  // resolves in stage 1
  else if (roll < 0.65) resolveAtSimSec = randi(STAGE2_AT_SEC + 10, STAGE3_AT_SEC - 10); // resolves in stage 2
  else resolveAtSimSec = randi(STAGE3_AT_SEC + 15, STAGE3_AT_SEC + 70);              // resolves in stage 3 (always, eventually)

  const inc = {
    id: uid('CINC'),
    mode: 'community',
    tier: 'warn',
    unit: HOME.unit,
    residence: HOME.residence,
    createdAt: Date.now(),
    status: 'STAGE1',
    elapsedSimSec: 0,
    resolveAtSimSec,
    contacts, stage2Pool, stage3Pool, excludedPool,
    ackedBy: null,
    log: [ { at: Date.now(), text: `Alerte envoyée à ${contacts.length} contact${contacts.length>1?'s':''} d'urgence.` } ],
  };
  STATE.active = inc;
  STATE.history.unshift(inc);
  STATE.unread++;

  clearToasts();
  openCommunityScreen(inc);
  toast('Alerte sécurité envoyée', `Vos ${contacts.length} contact${contacts.length>1?'s':''} d'urgence ${contacts.length>1?'ont':'a'} été notifié${contacts.length>1?'s':''}`, 'crit');

  communityTimer = setInterval(()=> communityTick(inc), 200);
}

function communityTick(inc){
  if (!STATE.active || STATE.active.id !== inc.id) return;
  inc.elapsedSimSec += 0.2 * COMMUNITY_SIM_SPEED;

  if (inc.status === 'STAGE1' && inc.elapsedSimSec >= inc.resolveAtSimSec){
    confirmCommunityIncident(inc, choice(inc.contacts));
    return;
  }
  if (inc.status === 'STAGE1' && inc.elapsedSimSec >= STAGE2_AT_SEC){
    inc.status = 'STAGE2';
    inc.log.push({ at: Date.now(), text: `Aucune réponse après 60 s — alerte élargie aux voisins de ${inc.residence} dans un rayon de 100 m (${inc.stage2Pool.length} personne${inc.stage2Pool.length>1?'s':''}).` });
    toast('Alerte élargie · 100 m', `${inc.stage2Pool.length} voisin${inc.stage2Pool.length>1?'s':''} notifié${inc.stage2Pool.length>1?'s':''}`, 'crit');
    renderCommunityScreen(inc);
    return;
  }
  if (inc.status === 'STAGE2' && inc.elapsedSimSec >= inc.resolveAtSimSec){
    confirmCommunityIncident(inc, choice(inc.stage2Pool.length ? inc.stage2Pool : inc.contacts));
    return;
  }
  if (inc.status === 'STAGE2' && inc.elapsedSimSec >= STAGE3_AT_SEC){
    inc.status = 'STAGE3';
    inc.log.push({ at: Date.now(), text: `Toujours aucune réponse après 3 min — alerte élargie au-delà de 100 m (${inc.stage3Pool.length} personne${inc.stage3Pool.length>1?'s':''}).` });
    toast('Alerte élargie', `${inc.stage3Pool.length} voisin${inc.stage3Pool.length>1?'s':''} supplémentaire${inc.stage3Pool.length>1?'s':''} notifié${inc.stage3Pool.length>1?'s':''}`, 'crit');
    renderCommunityScreen(inc);
    return;
  }
  if (inc.status === 'STAGE3' && inc.elapsedSimSec >= inc.resolveAtSimSec){
    const pool = inc.stage3Pool.length ? inc.stage3Pool : (inc.stage2Pool.length ? inc.stage2Pool : inc.contacts);
    confirmCommunityIncident(inc, choice(pool));
    return;
  }
  updateCommunityCountdown(inc);
}

function confirmCommunityIncident(inc, person){
  inc.status = 'CONFIRMED';
  inc.ackedBy = person;
  inc.log.push({ at: Date.now(), text: `${person.name} a répondu sur l'application et arrive vous aider.` });
  toast(`${person.name} arrive`, 'A confirmé avoir vu votre alerte', 'good');
  renderCommunityScreen(inc);
  clearInterval(communityTimer);
  setTimeout(()=>{
    if (STATE.active && STATE.active.id === inc.id){
      inc.status = 'RESOLVED';
      inc.log.push({ at: Date.now(), text: 'Alerte résolue.' });
      STATE.active = null;
      closeCommunityScreen();
      renderHome();
    }
  }, 6000);
}

function cancelCommunityIncident(inc, falseAlarm){
  clearInterval(communityTimer);
  inc.status = falseAlarm ? 'FALSE_ALARM' : 'RESOLVED';
  inc.log.push({ at: Date.now(), text: falseAlarm ? 'Marqué comme fausse alerte par le résident.' : 'Le résident a indiqué être en sécurité — alerte annulée.' });
  STATE.active = null;
  toast(falseAlarm ? 'Fausse alerte enregistrée' : 'Alerte annulée', null);
  closeCommunityScreen();
  renderHome();
}

function openCommunityScreen(inc){
  document.getElementById('community-screen').hidden = false;
  document.getElementById('community-ref').textContent = inc.id;
  renderCommunityScreen(inc);
  communityElapsedTimer = setInterval(()=>{
    if (!STATE.active) return;
    const s = Math.floor((Date.now() - STATE.active.createdAt)/1000);
    document.getElementById('community-elapsed').textContent = fmtMMSS(s);
  }, 1000);
}
function closeCommunityScreen(){
  document.getElementById('community-screen').hidden = true;
  if (communityElapsedTimer) clearInterval(communityElapsedTimer);
}
document.getElementById('btn-minimize-community').addEventListener('click', ()=>{
  document.getElementById('community-screen').hidden = true;
  renderHome();
});

function renderCommunityScreen(inc){
  document.getElementById('community-status-dot').style.background = COMMUNITY_STATUS_DOT[inc.status] || 'var(--warn)';
  document.getElementById('community-status-text').textContent = COMMUNITY_STATUS_TEXT[inc.status] || inc.status;
  const radar = document.getElementById('community-radar');
  radar.className = 'community-radar ' + (
    inc.status === 'STAGE3' ? 'stage3' :
    (inc.status === 'CONFIRMED' || inc.status === 'RESOLVED') ? 'confirmed' :
    inc.status === 'STAGE2' ? 'stage2' : 'stage1');

  const stage1Done = inc.status !== 'STAGE1';
  const stage2Done = ['STAGE3','CONFIRMED','RESOLVED'].includes(inc.status);
  const confirmed = inc.status === 'CONFIRMED' || inc.status === 'RESOLVED';
  const ackedIn = (pool) => confirmed && inc.ackedBy && pool.some(p => p.name === inc.ackedBy.name);

  const chip = (name, acked) => `<span class="recipient-chip ${acked?'acked':''}">${escapeHtml(name)}${acked?' <svg><use href="#i-check"/></svg>':''}</span>`;

  let html = '';
  html += `<div class="stage-block ${ackedIn(inc.contacts) ? 'confirmed' : (stage1Done ? '' : 'waiting')}">
    <div class="stage-head"><span class="stage-ico"><svg><use href="#i-user"/></svg></span><span class="stage-t"><span class="t">Vos contacts d'urgence</span><span class="s">${inc.contacts.length} personne${inc.contacts.length>1?'s':''} enregistrée${inc.contacts.length>1?'s':''} dans votre profil</span></span></div>
    <div class="stage-recipients">${inc.contacts.length ? inc.contacts.map(c=>chip(c.name, confirmed && inc.ackedBy && inc.ackedBy.id===c.id)).join('') : '<span class="recipient-chip">Aucun contact enregistré</span>'}</div>
    ${inc.status==='STAGE1' ? `<div class="stage-countdown">Élargie aux voisins dans <b>${fmtMMSS(Math.max(0,STAGE2_AT_SEC-inc.elapsedSimSec))}</b> si aucune réponse</div>` : ''}
  </div>`;

  html += `<div class="stage-block ${inc.stage2Pool.length===0 && stage1Done ? 'locked' : ''} ${inc.status==='STAGE2'?'waiting':''} ${ackedIn(inc.stage2Pool)?'confirmed':''}">
    <div class="stage-head"><span class="stage-ico"><svg><use href="#i-pin"/></svg></span><span class="stage-t"><span class="t">Voisins à moins de 100 m</span><span class="s">Résidents de ${escapeHtml(inc.residence)} avec l'application, même zone</span></span></div>
    ${!stage1Done
      ? `<div class="stage-recipients">${inc.stage2Pool.map(u=>chip(u.name,false)).join('')}</div><div class="stage-countdown">En attente de l'étape 1…</div>`
      : `<div class="stage-recipients">${inc.stage2Pool.length ? inc.stage2Pool.map(u=>chip(u.name, ackedIn([u]))).join('') : '<span class="recipient-chip">Aucun voisin à proximité</span>'}</div>
         ${inc.status==='STAGE2' ? `<div class="stage-countdown">Élargie davantage dans <b>${fmtMMSS(Math.max(0,STAGE3_AT_SEC-inc.elapsedSimSec))}</b> si aucune réponse</div>` : ''}`}
  </div>`;

  html += `<div class="stage-block ${!stage2Done && inc.status!=='STAGE3' ? 'locked' : ''} ${inc.status==='STAGE3'?'waiting':''} ${ackedIn(inc.stage3Pool)?'confirmed':''}">
    <div class="stage-head"><span class="stage-ico"><svg><use href="#i-share"/></svg></span><span class="stage-t"><span class="t">Voisins au-delà de 100 m</span><span class="s">Rayon élargi, toujours ${escapeHtml(inc.residence)}</span></span></div>
    ${!stage2Done
      ? `<div class="stage-countdown">Se déclenche seulement si les 2 premières étapes restent sans réponse</div>`
      : `<div class="stage-recipients">${inc.stage3Pool.length ? inc.stage3Pool.map(u=>chip(u.name, ackedIn([u]))).join('') : '<span class="recipient-chip">Aucun voisin plus loin</span>'}</div>`}
  </div>`;

  if (inc.excludedPool.length){
    html += `<div class="stage-block locked">
      <div class="stage-head"><span class="stage-ico"><svg><use href="#i-x"/></svg></span><span class="stage-t"><span class="t">Jamais notifiés</span><span class="s">Ont l'application, mais habitent une autre résidence</span></span></div>
      <div class="stage-recipients">${inc.excludedPool.map(u=>`<span class="recipient-chip excluded">${escapeHtml(u.name)} · ${escapeHtml(u.zone)}</span>`).join('')}</div>
    </div>`;
  }

  if (confirmed){
    html += `<div class="empty-note" style="padding:10px 0 0">${escapeHtml(inc.ackedBy.name)} a confirmé arriver — merci de rester joignable.</div>`;
  } else {
    html += `<div class="community-actions">
      <button class="btn btn-ghost" id="btn-preview-receiver">Aperçu destinataire</button>
      <button class="btn btn-danger-outline" id="btn-cancel-community">Je suis en sécurité</button>
    </div>`;
  }

  document.getElementById('community-stages').innerHTML = html;
  const previewBtn = document.getElementById('btn-preview-receiver');
  if (previewBtn) previewBtn.addEventListener('click', ()=> showReceiverPreview(inc));
  const cancelBtn = document.getElementById('btn-cancel-community');
  if (cancelBtn) cancelBtn.addEventListener('click', ()=> confirmCancelCommunity(inc));
}
function updateCommunityCountdown(inc){
  // Cheap partial update (avoids rebuilding the whole stage list 5x/second): at any
  // given time at most one countdown is on screen, matching the current stage.
  const cd = document.querySelector('#community-stages .stage-countdown b');
  if (!cd) return;
  if (inc.status === 'STAGE1') cd.textContent = fmtMMSS(Math.max(0, STAGE2_AT_SEC - inc.elapsedSimSec));
  else if (inc.status === 'STAGE2') cd.textContent = fmtMMSS(Math.max(0, STAGE3_AT_SEC - inc.elapsedSimSec));
}

function confirmCancelCommunity(inc){
  confirmCancelWithCode(inc, {
    subtitle: 'Entrez votre code de sécurité pour confirmer que vous êtes en sécurité. Les contacts et voisins déjà notifiés en seront informés.',
    onValidated: (duress) => triggerDuressIfNeeded(inc, duress, () => cancelCommunityIncident(inc, false)),
  });
}

/* Simulates the receiving side: this single-device demo has no second phone to actually
   ring, so this preview makes the spec'd behavior ("explicit, audible ringtone; screen
   auto-shows the sender's location and alert details") visible and demonstrable. */
function showReceiverPreview(inc){
  const recipient =
    (inc.status === 'STAGE3' && (inc.stage3Pool[0] || inc.stage2Pool[0])) ||
    (inc.status !== 'STAGE1' && inc.stage2Pool[0]) ||
    inc.contacts[0] || { name:'un contact' };
  openSheet(`
    <div class="head"><h3>Aperçu — côté destinataire</h3><button class="icon-btn" id="sheet-close"><svg><use href="#i-x"/></svg></button></div>
    <p style="font-size:12.5px;color:var(--text-muted);margin-bottom:4px">Ce que ${escapeHtml(recipient.name)} verrait sur son téléphone à l'instant :</p>
    <div class="receiver-mock">
      <div class="rm-time">${fmtClock(new Date())}</div>
      <div class="rm-card">
        <div class="rm-siren"><svg><use href="#i-siren"/></svg></div>
        <div class="rm-title">ALERTE SÉCURITÉ</div>
        <div class="rm-sub">${escapeHtml(RESIDENT.name)} · ${escapeHtml(inc.residence)}, ${escapeHtml(inc.unit)}</div>
        <div class="rm-map"><svg><use href="#i-pin"/></svg><span>Position en direct partagée</span></div>
        <div class="rm-actions"><button class="btn btn-primary btn-sm">J'arrive</button><button class="btn btn-ghost btn-sm">Ignorer</button></div>
      </div>
      <p class="rm-note">Sonnerie forte et vibration continue jusqu'à ouverture de l'alerte, écran verrouillé ou non.</p>
    </div>
  `);
  document.getElementById('sheet-close').addEventListener('click', closeSheet);
}

/* ============================================================
   HISTORY TAB
   ============================================================ */
function renderHistory(){
  const list = document.getElementById('history-list');
  if (!STATE.history.length){
    list.innerHTML = `<div class="empty-note">Vous n'avez déclenché aucune alerte pour le moment.</div>`;
    return;
  }
  list.innerHTML = STATE.history.map(inc => activityRowHTML(inc)).join('');
  list.querySelectorAll('[data-inc]').forEach(row=> row.addEventListener('click', ()=> openHistoryDetail(row.dataset.inc)));
}
function openHistoryDetail(id){
  const inc = STATE.history.find(i=>i.id===id);
  if (!inc) return;
  const meta = TIER_META[inc.tier];
  const st = incidentStatusPill(inc);
  openSheet(`
    <div class="head"><h3>${meta.label}</h3><button class="icon-btn" id="sheet-close"><svg><use href="#i-x"/></svg></button></div>
    <div style="display:flex;gap:8px;margin-bottom:16px;flex-wrap:wrap">
      <span class="pill ${st.cls}"><span class="d"></span>${st.text}</span>
      <span class="pill neutral">${inc.id}</span>
      ${inc.duress ? `<span class="pill crit"><span class="d"></span>Code de détresse utilisé</span>` : ''}
    </div>
    <dl style="font-size:12.5px;margin-bottom:16px">
      <div style="display:flex;justify-content:space-between;padding:7px 0;border-bottom:1px solid var(--border)"><dt style="color:var(--text-faint)">Lieu</dt><dd>${inc.unit}, ${inc.residence}</dd></div>
      <div style="display:flex;justify-content:space-between;padding:7px 0;border-bottom:1px solid var(--border)"><dt style="color:var(--text-faint)">Déclenchée</dt><dd>${fmtDate(new Date(inc.createdAt))}</dd></div>
      ${inc.agent ? `<div style="display:flex;justify-content:space-between;padding:7px 0"><dt style="color:var(--text-faint)">Agent</dt><dd>${escapeHtml(inc.agent.name)}</dd></div>` : ''}
    </dl>
    <div class="sec-title" style="margin-top:0">Chronologie</div>
    <div>
      ${inc.log.map(l=>`<div style="display:flex;gap:10px;padding:8px 0;border-bottom:1px solid var(--border);font-size:12px">
        <span class="mono" style="color:var(--text-faint);flex-shrink:0">${fmtClock(new Date(l.at))}</span>
        <span>${escapeHtml(l.text)}</span>
      </div>`).join('')}
    </div>
    ${inc.mode!=='sms' && inc.status !== 'RESOLVED' && inc.status !== 'FALSE_ALARM' ? `<button class="btn btn-ghost" style="margin-top:16px" id="btn-reopen-alert">Voir le suivi en direct</button>` : ''}
    ${inc.mode==='sms' && inc.status==='SMS_READY' ? `<button class="btn btn-ghost" style="margin-top:16px" id="btn-reopen-sms">Voir le message SMS</button>` : ''}
    ${inc.duress ? `<button class="btn btn-ghost" style="margin-top:10px" id="btn-preview-dispatch">Aperçu — vue Control Center</button>` : ''}
  `);
  document.getElementById('sheet-close').addEventListener('click', closeSheet);
  const reopenBtn = document.getElementById('btn-reopen-alert');
  if (reopenBtn) reopenBtn.addEventListener('click', ()=>{
    closeSheet();
    if (inc.mode === 'community'){ document.getElementById('community-screen').hidden = false; renderCommunityScreen(inc); }
    else { document.getElementById('alert-screen').hidden = false; renderAlertScreen(inc); if(!alertMap && inc.status==='EN_ROUTE') ensureAlertMap(inc); }
  });
  const reopenSmsBtn = document.getElementById('btn-reopen-sms');
  if (reopenSmsBtn) reopenSmsBtn.addEventListener('click', ()=>{ closeSheet(); openSmsFallbackScreen(inc); });
  const dispatchPreviewBtn = document.getElementById('btn-preview-dispatch');
  if (dispatchPreviewBtn) dispatchPreviewBtn.addEventListener('click', ()=> showDuressDispatchPreview(inc));
}
/* Mirrors showReceiverPreview's trick: this single-device demo has no second
   screen to show the Control Center actually reacting, so this mocks what a
   dispatcher would have seen the instant the duress code was entered — with
   nothing at all shown on the resident's own screen at that moment. */
function showDuressDispatchPreview(inc){
  openSheet(`
    <div class="head"><h3>Aperçu — vue Control Center</h3><button class="icon-btn" id="sheet-close"><svg><use href="#i-x"/></svg></button></div>
    <p style="font-size:12.5px;color:var(--text-muted);margin-bottom:4px">Ce que le dispatcher aurait vu apparaître, sans qu'aucun signe visible n'ait été montré sur votre téléphone :</p>
    <div class="receiver-mock">
      <div class="rm-time">${fmtClock(new Date(inc.createdAt))}</div>
      <div class="rm-card">
        <div class="rm-siren duress"><svg><use href="#i-lock"/></svg></div>
        <div class="rm-title">SOUS CONTRAINTE</div>
        <div class="rm-sub">${escapeHtml(RESIDENT.name)} · ${escapeHtml(inc.residence)}, ${escapeHtml(inc.unit)}</div>
        <div class="rm-map"><svg><use href="#i-pin"/></svg><span>Position en direct partagée</span></div>
        <div class="rm-actions"><button class="btn btn-primary btn-sm" style="flex:1">Intervention discrète requise</button></div>
      </div>
      <p class="rm-note">Aucune sirène, aucun gyrophare, aucune annonce à l'approche — protocole de contrainte activé automatiquement dès la saisie du code.</p>
    </div>
  `);
  document.getElementById('sheet-close').addEventListener('click', closeSheet);
}

/* ============================================================
   PROFILE TAB
   ============================================================ */
function renderProfile(){
  document.getElementById('prof-name').textContent = RESIDENT.name;
  document.getElementById('prof-unit').textContent = `${HOME.residence} · Bât. ${HOME.building} · ${HOME.unit}`;
  document.getElementById('prof-phone').textContent = RESIDENT.phone;
  renderContacts();
  renderPlanSection();
  const locSwitch = document.getElementById('switch-location');
  locSwitch.classList.toggle('on', STATE.locationShare);
  locSwitch.disabled = STATE.plan === 'free';
  document.getElementById('loc-share-sub').textContent = STATE.plan === 'free'
    ? 'Toujours activé pour la formule gratuite — nécessaire pour vous localiser en cas d\'alerte.'
    : 'Nécessaire pour vous localiser en cas d\'alerte';
  document.querySelectorAll('[data-pref]').forEach(sw=>{
    sw.classList.toggle('on', !!STATE.prefs[sw.dataset.pref]);
  });
  updateConnectivityUI();
}
function renderPlanSection(){
  document.querySelectorAll('.plan-opt').forEach(b => b.classList.toggle('active', b.dataset.plan === STATE.plan));
  document.getElementById('plan-desc').textContent = STATE.plan === 'free'
    ? 'Formule gratuite : une seule alerte « Sécurité », envoyée à vos contacts puis élargie à vos voisins si personne ne répond. Localisation toujours partagée.'
    : 'Formule payante : 3 niveaux d\'alerte, agent de sécurité professionnel assigné (Sentinel Sécurité SN) et suivi en direct sur la carte.';
}
function renderContacts(){
  const card = document.getElementById('contacts-card');
  const atCap = STATE.plan === 'free' && STATE.contacts.length >= FREE_CONTACTS_MAX;
  card.innerHTML = STATE.contacts.map(c => `
    <div class="list-row" data-ct="${c.id}">
      <span class="ico"><svg><use href="#i-user"/></svg></span>
      <span class="tx"><span class="t">${escapeHtml(c.name)}</span><span class="s">${escapeHtml(c.relation)} · ${c.phone}</span></span>
      <button class="del-btn" data-del="${c.id}"><svg><use href="#i-trash"/></svg></button>
    </div>`).join('')
    + (STATE.plan === 'free' ? `<div class="hint" style="padding:8px 0 0">${STATE.contacts.length}/${FREE_CONTACTS_MAX} contacts utilisés — la formule gratuite n'alerte que ces numéros en priorité.</div>` : '')
    + (atCap ? '' : `<button class="add-row-btn" id="btn-add-contact"><span class="plus-ico"><svg><use href="#i-plus"/></svg></span>Ajouter un contact d'urgence</button>`);
  card.querySelectorAll('[data-del]').forEach(b=> b.addEventListener('click', (e)=>{
    e.stopPropagation();
    STATE.contacts = STATE.contacts.filter(c=>c.id !== b.dataset.del);
    renderContacts();
    toast('Contact supprimé', null);
  }));
  const addBtn = document.getElementById('btn-add-contact');
  if (addBtn) addBtn.addEventListener('click', openAddContactSheet);
}
function openAddContactSheet(){
  openSheet(`
    <div class="head"><h3>Ajouter un contact</h3><button class="icon-btn" id="sheet-close"><svg><use href="#i-x"/></svg></button></div>
    <div class="field"><label>Nom complet</label><input id="ct-name" type="text" placeholder="Ex. Ibrahima Sow"></div>
    <div class="field"><label>Téléphone</label><input id="ct-phone" type="tel" placeholder="+221 77 000 00 00"></div>
    <div class="field"><label>Lien</label><input id="ct-relation" type="text" placeholder="Ex. Frère, voisin, ami"></div>
    <button class="btn btn-primary" id="btn-save-contact">Enregistrer</button>
  `);
  document.getElementById('sheet-close').addEventListener('click', closeSheet);
  document.getElementById('btn-save-contact').addEventListener('click', ()=>{
    const name = document.getElementById('ct-name').value.trim();
    const phone = document.getElementById('ct-phone').value.trim();
    const relation = document.getElementById('ct-relation').value.trim() || 'Contact';
    if (!name || !phone){ toast('Champs manquants', 'Le nom et le téléphone sont requis', 'crit'); return; }
    if (STATE.plan === 'free' && STATE.contacts.length >= FREE_CONTACTS_MAX){ toast('Limite atteinte', `La formule gratuite est limitée à ${FREE_CONTACTS_MAX} contacts`, 'crit'); return; }
    STATE.contacts.push({ id: uid('CT'), name, phone, relation });
    closeSheet();
    renderContacts();
    toast('Contact ajouté', name);
  });
}

document.querySelectorAll('[data-pref]').forEach(sw=>{
  sw.addEventListener('click', ()=>{
    const key = sw.dataset.pref;
    STATE.prefs[key] = !STATE.prefs[key];
    sw.classList.toggle('on', STATE.prefs[key]);
  });
});
document.querySelectorAll('.plan-opt').forEach(b=>{
  b.addEventListener('click', ()=> setPlan(b.dataset.plan));
});
document.getElementById('link-upgrade-home').addEventListener('click', (e)=>{
  e.preventDefault();
  setPlan('paid');
  switchTab('profile');
  toast('Formule payante activée', 'Agent de sécurité professionnel et suivi en direct disponibles', 'good');
});
document.getElementById('switch-location').addEventListener('click', function(){
  if (STATE.plan === 'free') return; // forcé, ce bouton est désactivé dans ce cas
  STATE.locationShare = !STATE.locationShare;
  this.classList.toggle('on', STATE.locationShare);
});
document.getElementById('btn-set-safe-code').addEventListener('click', ()=> openSetCodeSheet('safe'));
document.getElementById('btn-set-duress-code').addEventListener('click', ()=> openSetCodeSheet('duress'));
document.getElementById('switch-force-offline').addEventListener('click', function(){
  STATE.forceOffline = !STATE.forceOffline;
  if (STATE.forceOffline) setOnlineState(false); else probeConnectivity();
  updateConnectivityUI();
  if (STATE.tab === 'home') renderHome();
  toast(STATE.forceOffline ? 'Mode SMS de secours simulé' : 'Connexion normale restaurée', null, STATE.forceOffline ? 'warn' : 'good');
});
document.getElementById('link-offline-info').addEventListener('click', (e)=>{
  e.preventDefault();
  openSheet(`
    <div class="head"><h3>Fonctionnement sans connexion internet</h3><button class="icon-btn" id="sheet-close"><svg><use href="#i-x"/></svg></button></div>
    <p style="font-size:12.5px;color:var(--text-muted);margin-bottom:12px">Wallu reste utilisable même à zéro réseau data, en 3 niveaux :</p>
    <div class="sec-title" style="margin-top:0">1. L'application reste accessible</div>
    <p style="font-size:12.5px;color:var(--text-muted);margin-bottom:12px">L'écran d'accueil et le bouton d'alerte s'ouvrent même sans aucun réseau, l'application étant mise en cache sur votre téléphone.</p>
    <div class="sec-title">2. Basculement automatique en SMS</div>
    <p style="font-size:12.5px;color:var(--text-muted);margin-bottom:12px">Sans connexion data, déclencher une alerte prépare un SMS vers le centre de sécurité au lieu du suivi en direct habituel — ça fonctionne avec n'importe quel forfait, tant qu'il reste du crédit SMS.</p>
    <div class="sec-title">3. Raccourci USSD en dernier recours</div>
    <p style="font-size:12.5px;color:var(--text-muted)">Si même le SMS ne passe pas, un raccourci compose directement le code USSD de votre opérateur pour déclencher une alerte — le même principe qu'Orange Money ou Wave.</p>
  `);
  document.getElementById('sheet-close').addEventListener('click', closeSheet);
});
document.getElementById('switch-datasaver').addEventListener('click', function(){
  setDataSaver(!isDataSaverMode());
});
function openSetCodeSheet(kind){
  const isDuress = kind === 'duress';
  openSheet(`
    <div class="head"><h3>${isDuress ? 'Code de détresse' : 'Code de sécurité'}</h3><button class="icon-btn" id="sheet-close"><svg><use href="#i-x"/></svg></button></div>
    <p style="font-size:12.5px;color:var(--text-muted);margin-bottom:16px">${isDuress
      ? 'Si vous êtes un jour forcé(e) d\'annuler une alerte, entrez ce code à la place de votre code de sécurité habituel. L\'écran affichera exactement la même confirmation qu\'une annulation normale, mais une alerte silencieuse sera transmise à votre équipe de sécurité, avec consigne d\'intervention discrète — sans sirène ni gyrophare.'
      : 'Ce code confirme que vous annulez réellement une alerte parce que vous êtes en sécurité.'}</p>
    <div class="field">
      <label>Nouveau code à 4 chiffres</label>
      <input id="new-code-input" type="tel" inputmode="numeric" maxlength="4" placeholder="••••">
    </div>
    <button class="btn btn-primary" id="btn-save-code">Enregistrer</button>
  `);
  document.getElementById('sheet-close').addEventListener('click', closeSheet);
  setTimeout(()=> document.getElementById('new-code-input').focus(), 250);
  document.getElementById('btn-save-code').addEventListener('click', ()=>{
    const val = document.getElementById('new-code-input').value.trim();
    if (!/^\d{4}$/.test(val)){ toast('Code invalide', 'Entrez exactement 4 chiffres', 'crit'); return; }
    const other = isDuress ? STATE.safeCode : STATE.duressCode;
    if (val === other){ toast('Codes identiques', 'Le code de détresse doit être différent du code de sécurité', 'crit'); return; }
    if (isDuress) STATE.duressCode = val; else STATE.safeCode = val;
    closeSheet();
    toast('Code mis à jour', null, 'good');
  });
}
document.querySelectorAll('.theme-opt').forEach(b=>{
  b.addEventListener('click', ()=> applyTheme(b.dataset.themeChoice));
});
document.getElementById('btn-theme').addEventListener('click', ()=>{
  const order = ['light','dark','system'];
  const next = order[(order.indexOf(STATE.theme)+1) % order.length];
  applyTheme(next);
});
document.getElementById('btn-faq').addEventListener('click', ()=>{
  openSheet(`
    <div class="head"><h3>Questions fréquentes</h3><button class="icon-btn" id="sheet-close"><svg><use href="#i-x"/></svg></button></div>
    <div class="sec-title" style="margin-top:0">Quelle est la différence entre les 3 niveaux d'alerte ?</div>
    <p style="font-size:12.5px;color:var(--text-muted);margin-bottom:14px"><b>Urgence critique</b> déclenche une intervention immédiate (danger physique, intrusion armée). <b>Alerte sécurité</b> est utilisée pour un comportement suspect ou un conflit. <b>Assistance</b> est réservée aux besoins non-urgents.</p>
    <div class="sec-title">Que se passe-t-il quand j'envoie une alerte ?</div>
    <p style="font-size:12.5px;color:var(--text-muted);margin-bottom:14px">Votre position est transmise au centre de contrôle, un agent disponible vous est assigné et vous pouvez suivre son arrivée en temps réel.</p>
    <div class="sec-title">Puis-je annuler une alerte ?</div>
    <p style="font-size:12.5px;color:var(--text-muted);margin-bottom:14px">Oui, tant qu'elle n'est pas résolue, vous pouvez la marquer comme fausse alerte depuis l'écran de suivi.</p>
    <div class="sec-title">Quelle est la différence entre la formule gratuite et payante ?</div>
    <p style="font-size:12.5px;color:var(--text-muted);margin-bottom:14px">En formule <b>gratuite</b>, une alerte est envoyée à vos contacts d'urgence, puis élargie à vos voisins ayant l'application si personne ne répond en 60 s, puis 3 min. En formule <b>payante</b>, vous avez les 3 niveaux d'alerte, un agent de sécurité professionnel assigné et un suivi en direct sur la carte.</p>
    <div class="sec-title">À quoi sert le code de détresse ?</div>
    <p style="font-size:12.5px;color:var(--text-muted);margin-bottom:14px">Si une personne vous force à annuler une alerte, entrez ce code au lieu de votre code de sécurité habituel : l'écran affiche exactement la même confirmation d'annulation, sans aucun signe visible, mais une alerte silencieuse est transmise à votre équipe de sécurité avec une consigne d'intervention discrète.</p>
    <div class="sec-title">Que se passe-t-il sans connexion internet ?</div>
    <p style="font-size:12.5px;color:var(--text-muted)">Wallu reste utilisable même à zéro réseau : l'application elle-même s'ouvre normalement, et si aucune connexion data n'est détectée au moment de déclencher une alerte, un SMS pré-rempli s'ouvre à la place vers le centre de sécurité — aucune donnée mobile n'est nécessaire, seul le réseau SMS de votre opérateur. En dernier recours, un raccourci permet de composer directement le code USSD de votre opérateur.</p>
  `);
  document.getElementById('sheet-close').addEventListener('click', closeSheet);
});
document.getElementById('btn-logout').addEventListener('click', ()=>{
  STATE.authed = false;
  otpInputs.forEach(i=>i.value='');
  document.getElementById('phone-input').value = '';
  showScreen('screen-phone');
});

/* ============================================================
   NOTIFICATION BELL
   ============================================================ */
document.getElementById('btn-notif').addEventListener('click', ()=>{
  STATE.unread = 0;
  document.getElementById('notif-dot').hidden = true;
  const items = STATE.history.flatMap(inc => inc.log.map(l => ({ at:l.at, text:l.text, tier:inc.tier })))
    .sort((a,b)=>b.at-a.at).slice(0,10);
  openSheet(`
    <div class="head"><h3>Notifications</h3><button class="icon-btn" id="sheet-close"><svg><use href="#i-x"/></svg></button></div>
    ${!items.length ? `<div class="empty-note">Aucune notification pour le moment.</div>` :
      items.map(it => `<div class="list-row"><span class="ico"><svg><use href="#i-bell"/></svg></span><span class="tx"><span class="t">${escapeHtml(it.text)}</span><span class="s">${fmtDate(new Date(it.at))}</span></span></div>`).join('')}
  `);
  document.getElementById('sheet-close').addEventListener('click', closeSheet);
});

/* ============================================================
   INIT
   ============================================================ */
initTheme();
showScreen('screen-phone');
if (STATE.unread > 0) document.getElementById('notif-dot').hidden = false;

// App-shell offline caching (see sw.js) — best-effort: an unsupported
// browser or a file:// context simply skips it, the rest of the app still
// works normally, just without the "stays open at zero signal" guarantee.
if ('serviceWorker' in navigator){
  window.addEventListener('load', ()=>{
    navigator.serviceWorker.register('sw.js').catch(()=>{ /* not fatal — see README */ });
  });
}
STATE.online = navigator.onLine !== false;
probeConnectivity();
setInterval(probeConnectivity, 8000);
updateDataSaverUI();
