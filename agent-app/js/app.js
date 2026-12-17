"use strict";
/* ============================================================
   WALLU AGENT — app logic
   ------------------------------------------------------------
   Third Wallu surface, alongside resident-app/ and control-center/: the
   screen a Sentinel Sécurité SN field agent sees on their own phone —
   incoming dispatch, active intervention, closing report. No backend: this
   file runs its own client-side dispatch simulation, independently from
   control-center/js/app.js, but reuses the exact same data model (agent
   codes, résidences, incident types/severities, the duress protocol) so
   the story told across all three apps stays consistent. See README.md
   for the field-app UX patterns (Uber driver "new trip" accept/decline
   with a countdown, PagerDuty mobile's acknowledge-from-notification) this
   screen draws on.
   ============================================================ */

/* ---------------- UTILITIES ---------------- */
function rand(a,b){ return a + Math.random()*(b-a); }
function randi(a,b){ return Math.floor(rand(a,b+1)); }
function choice(arr){ return arr[randi(0,arr.length-1)]; }
function weighted(pairs){
  const total = pairs.reduce((s,p)=>s+p[1],0);
  let r = Math.random()*total;
  for (const [v,w] of pairs){ if (r < w) return v; r -= w; }
  return pairs[pairs.length-1][0];
}
function pad(n){ return String(n).padStart(2,'0'); }
function uid(prefix){ return prefix + '-' + Date.now().toString(36).slice(-5) + randi(100,999); }
function escapeHtml(s){ return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function fmtMMSS(sec){ sec = Math.max(0, Math.round(sec)); return pad(Math.floor(sec/60))+':'+pad(sec%60); }
function fmtDate(d){
  const months = ['janv.','févr.','mars','avr.','mai','juin','juil.','août','sept.','oct.','nov.','déc.'];
  return `${d.getDate()} ${months[d.getMonth()]} · ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function timeAgo(ts){
  const s = Math.floor((Date.now()-ts)/1000);
  if (s<60) return 'à l’instant';
  if (s<3600) return `il y a ${Math.floor(s/60)} min`;
  if (s<86400) return `il y a ${Math.floor(s/3600)} h`;
  return fmtDate(new Date(ts));
}
function el(html){ const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; }

/* ---------------- IDENTITY (mirrors control-center's AGENT_SEED[0]) ---------------- */
const AGENT = {
  code: 'SEC-001',
  name: 'Moustapha Diagne',
  phone: '+221 77 512 34 08',
  role: 'Chef d’équipe',
  vehicle: 'moto',
  skills: ['Premiers secours','Intervention rapide'],
  zone: 'Résidence Almadies',
};
// Must match control-center/js/app.js's WALLU_TENANT_ID exactly — the two
// files aren't sharing a module for this literal, same loose coupling as the
// rest of this cross-app link (see ../ARCHITECTURE-PROPOSAL.md).
const WALLU_TENANT_ID = 'sentinel-securite-sn';
// Swaps in the identity of whichever registered agent's phone just logged
// in — see the AUTH FLOW section below for why this only ever runs for a
// number found in shared/wallu-directory.js's roster.
function applyRegisteredIdentity(entry){
  AGENT.code = entry.id;
  AGENT.name = entry.name;
  AGENT.phone = entry.phone;
  AGENT.role = entry.role || AGENT.role;
  AGENT.vehicle = entry.vehicle || AGENT.vehicle;
  AGENT.skills = (entry.skills && entry.skills.length) ? entry.skills : AGENT.skills;
}
const VEHICLE_META = {
  moto:   { icon:'i-moto', label:'Moto de patrouille', kmh:30 },
  voiture:{ icon:'i-car',  label:'Voiture de patrouille', kmh:22 },
  pied:   { icon:'i-walk', label:'Patrouille à pied', kmh:4.5 },
};
const DISPATCH_CENTER_PHONE = '+221 33 800 00 00'; // same numéro vert as resident-app's SMS fallback

/* ---------------- SIMULATED WORLD (mirrors control-center/js/app.js RESIDENCES) ---------------- */
const RESIDENCES = [
  { name:'Résidence Almadies', quartier:'Almadies', units:['A-101','A-203','A-305','B-102','B-204','B-401'] },
  { name:'Résidence Ngor',     quartier:'Ngor',     units:['A-05','A-12','A-18','C-07','C-14','C-22'] },
  { name:'Résidence Mermoz',   quartier:'Mermoz',   units:['A-3','A-9','A-15','D-2','D-11','D-19'] },
  { name:'Résidence Fann',     quartier:'Fann',     units:['A-101','A-207','A-312','B-101','B-208','B-315'] },
];
const RESIDENT_NAMES = ['Fatou Sarr','Amadou Fall','Khadija Ba','Ibrahima Diallo','Aminata Cissé','Ousmane Sy','Bineta Faye','Mariama Touré','Modou Diouf','Awa Kane','Astou Diakhaté','Marème Sagna','Cheikh Guèye','Rokhaya Mbaye'];
const TYPES = {
  1: ['Problème médical léger','Personne bloquée à l’extérieur','Panne technique (portail/ascenseur)','Véhicule en panne','Demande d’accompagnement'],
  2: ['Intrusion suspectée','Personne suspecte signalée','Conflit de voisinage','Tentative d’effraction','Danger à proximité de la résidence'],
  3: ['Agression en cours','Départ de feu','Urgence médicale critique','Danger majeur / arme signalée'],
};
const SEV_LABEL  = {1:'Assistance', 2:'Alerte sécurité', 3:'Urgence critique'};
const SEV_PILL   = {1:'assist', 2:'warn', 3:'crit'};
const SEV_TRIGGER= {1:'assist', 2:'warn', 3:'critical'};
function firstMessage(level,type){
  if (level===3) return "Besoin d'aide immédiate, s'il vous plaît envoyez quelqu'un !";
  if (level===2) return `${type} — merci de vérifier rapidement.`;
  return `Bonjour, j'aurais besoin d'assistance : ${type.toLowerCase()}.`;
}

/* ---------------- APP STATE ---------------- */
const STATE = {
  authed:false,
  phone:'',
  tab:'home',
  theme:'system',
  service:'available',     // 'available' | 'offline' | 'busy' (busy is set automatically while STATE.active is set)
  history:[],               // past interventions, newest first
  active:null,               // current intervention (or null)
  pendingDispatch:null,       // incident offered, awaiting accept/decline (or null)
  stats:{ count:0, totalMin:0, distanceKm:0 },
  prefs:{ push:true, sound:true, vibrate:true },
  unread:0,
  sos:null,                 // {active:true, startedAt, reason:'manual'|'checkin'} while an agent SOS is live, else null
  queue:[],                  // dispatches that arrived while STATE.active was already set, waiting to be proposed
  round:null,                 // current patrol round (checkpoints + progress), created lazily
};
const SIM_SPEED = 8; // 1 real second = 8 simulated seconds of ETA countdown, so a ~7 min ETA plays out in under a minute
let nextDispatchAt = Date.now() + rand(4000, 9000);
const CHECKIN_WINDOW_MS = 45000;   // real seconds an agent has, once on site, to confirm they're safe before auto-SOS
const SOS_HOLD_MS = 1800;           // hold-to-cancel duration for the agent SOS screen (deliberately a bit longer than the resident's own hold)
const CHECKPOINT_NAMES = ['Entrée principale','Parking sous-sol','Bloc A — cage d’escalier','Espace piscine / commun','Local technique'];

/* ============================================================
   THEME
   ============================================================ */
const THEME_ICONS = { light:'i-sun', dark:'i-moon', system:'i-monitor' };
function applyTheme(mode){
  STATE.theme = mode;
  document.documentElement.setAttribute('data-theme', mode);
  try{ localStorage.setItem('wallu-agent-theme', mode); }catch(e){}
  const btn = document.getElementById('btn-theme');
  if (btn) btn.querySelector('use').setAttribute('href', '#' + THEME_ICONS[mode]);
  document.querySelectorAll('.theme-opt').forEach(b=>b.classList.toggle('active', b.dataset.themeChoice===mode));
  const sub = document.getElementById('theme-label-sub');
  if (sub) sub.textContent = mode==='light'?'Clair':mode==='dark'?'Sombre':'Système';
}
function initTheme(){
  let saved = null;
  try{ saved = localStorage.getItem('wallu-agent-theme'); }catch(e){}
  applyTheme(saved || 'system');
}

/* ============================================================
   TOASTS
   ============================================================ */
function toast(title, sub, kind){
  const stack = document.getElementById('toast-stack');
  const icon = kind==='crit' ? 'i-alert' : kind==='good' ? 'i-check' : 'i-bell';
  const t = el(`<div class="toast ${kind||''}">
    <svg class="ico"><use href="#${icon}"/></svg>
    <div class="tx"><span class="t">${escapeHtml(title)}</span>${sub?`<span class="s">${escapeHtml(sub)}</span>`:''}</div>
  </div>`);
  stack.appendChild(t);
  setTimeout(()=>{ t.style.transition='opacity .25s'; t.style.opacity='0'; setTimeout(()=>t.remove(), 260); }, 3800);
  while (stack.children.length > 3) stack.removeChild(stack.firstChild);
}

/* ============================================================
   GENERIC BOTTOM SHEET
   ============================================================ */
function openSheet(html){
  const modal = document.getElementById('sheet-modal');
  modal.innerHTML = html;
  document.getElementById('scrim').classList.add('open');
  modal.classList.add('open');
}
function wireDigitInputs(container){
  const inputs = Array.from(container.querySelectorAll('.otp-d'));
  inputs.forEach((inp, i) => {
    inp.addEventListener('input', () => {
      inp.value = inp.value.replace(/[^0-9]/g,'').slice(0,1);
      if (inp.value && inputs[i+1]) inputs[i+1].focus();
    });
    inp.addEventListener('keydown', (e) => {
      if (e.key==='Backspace' && !inp.value && inputs[i-1]) inputs[i-1].focus();
    });
  });
  return inputs;
}
function closeSheet(){
  document.getElementById('scrim').classList.remove('open');
  document.getElementById('sheet-modal').classList.remove('open');
}
document.getElementById('scrim').addEventListener('click', closeSheet);

/* ============================================================
   SCREENS / TABS
   ============================================================ */
function showScreen(id){
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id===id));
}
function switchTab(tab){
  STATE.tab = tab;
  document.querySelectorAll('.tab-item').forEach(b => b.classList.toggle('active', b.dataset.tab===tab));
  document.querySelectorAll('.tab-panel').forEach(p => p.hidden = (p.id !== 'tab-'+tab));
  if (tab==='home') renderHome();
  if (tab==='round') renderRound();
  if (tab==='history') renderHistory();
  if (tab==='profile') renderProfile();
}
document.querySelectorAll('.tab-item').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));

/* ============================================================
   AUTH FLOW — real backend (Palier 2). A phone number must match an agent
   registered by a dispatcher in control-center's "Agents" page — checked
   via the rpc_find_agent_by_phone() database function (see
   ../supabase/functions_agent_auth.sql), which replaces the old
   client-side shared/wallu-directory.js lookup (a localStorage list,
   readable/writable from the devtools) with a real server-side check. A
   phone number alone is a weak login factor even with a real OTP behind
   it — anyone can type any number in — so a number the tenant never
   registered is rejected before it can even request a code, same security
   rationale as before, now actually enforced server-side.

   Once the number is recognized, agent-app requests a real OTP SMS via
   Supabase Auth + Twilio Verify (../shared/wallu-supabase.js) and the
   6-digit code must match what Twilio actually sent — the OTP step is no
   longer presentational.
   ============================================================ */
function setPhoneError(msg){
  const field = document.getElementById('phone-input').closest('.field');
  const box = document.getElementById('phone-error');
  field.classList.toggle('has-error', !!msg);
  box.hidden = !msg;
  if (msg) document.getElementById('phone-error-text').textContent = msg;
}
document.getElementById('phone-input').addEventListener('input', () => setPhoneError(null));

// Builds the E.164 phone Supabase Auth/Twilio need (+221XXXXXXXXX) from
// whatever the resident typed — mirrors shared/wallu-directory.js's own
// normalizePhone() (strip non-digits, drop a leading "221") so the same
// input always resolves to the same canonical number.
function toE164Senegal(raw){
  const digits = String(raw||'').replace(/\D/g,'').replace(/^221/, '');
  return '+221' + digits;
}
function setSendBusy(busy){
  const btn = document.getElementById('btn-send-otp');
  btn.disabled = busy;
  btn.innerHTML = busy ? 'Envoi en cours…' : 'Recevoir le code <svg><use href="#i-arrow"/></svg>';
}

document.getElementById('btn-send-otp').addEventListener('click', async () => {
  const raw = document.getElementById('phone-input').value.trim();
  const v = raw || AGENT.phone.replace(/^\+221\s*/,'');

  if (!window.WalluSupabase){
    setPhoneError("Connexion au service indisponible — vérifiez votre connexion internet et réessayez.");
    return;
  }

  setPhoneError(null);
  setSendBusy(true);

  const { data: match, error: lookupError } = await WalluSupabase
    .rpc('rpc_find_agent_by_phone', { p_tenant_id: WALLU_TENANT_ID, p_phone: v })
    .maybeSingle();

  if (lookupError){
    setSendBusy(false);
    setPhoneError("Erreur de connexion au service — réessayez dans un instant.");
    return;
  }
  if (!match){
    setSendBusy(false);
    setPhoneError("Numéro non reconnu pour Sentinel Sécurité SN. Demandez à votre superviseur de l'enregistrer dans Control Center → Agents.");
    return;
  }
  applyRegisteredIdentity(match);

  const e164 = toE164Senegal(v);
  const { error: otpError } = await WalluSupabase.auth.signInWithOtp({ phone: e164 });
  setSendBusy(false);

  if (otpError){
    setPhoneError("Impossible d'envoyer le code SMS pour l'instant (" + otpError.message + "). Réessayez.");
    return;
  }

  STATE.phone = v;
  STATE.authPhoneE164 = e164;
  document.getElementById('otp-phone-display').textContent = match.phone;
  showScreen('screen-otp');
  setTimeout(()=>document.querySelector('#screen-otp .otp-d').focus(), 250);
});
document.getElementById('btn-back-phone').addEventListener('click', () => showScreen('screen-phone'));
document.getElementById('btn-resend').addEventListener('click', async (e) => {
  e.preventDefault();
  if (!STATE.authPhoneE164 || !window.WalluSupabase) return;
  const { error } = await WalluSupabase.auth.signInWithOtp({ phone: STATE.authPhoneE164 });
  if (error) toast('Erreur', "Le renvoi du code a échoué, réessayez.", 'crit');
  else toast('Code renvoyé', 'Un nouveau code a été envoyé par SMS');
});
wireDigitInputs(document.getElementById('screen-otp'));
document.getElementById('btn-verify-otp').addEventListener('click', async () => {
  const digits = Array.from(document.querySelectorAll('#screen-otp .otp-d')).map(i => i.value).join('');
  if (digits.length < 6){
    toast('Code incomplet', 'Entrez les 6 chiffres reçus par SMS', 'crit');
    return;
  }
  if (!window.WalluSupabase || !STATE.authPhoneE164){
    toast('Erreur', 'Session de connexion perdue — revenez en arrière et réessayez.', 'crit');
    return;
  }

  const btn = document.getElementById('btn-verify-otp');
  btn.disabled = true;

  const { data, error } = await WalluSupabase.auth.verifyOtp({
    phone: STATE.authPhoneE164,
    token: digits,
    type: 'sms',
  });

  if (error){
    btn.disabled = false;
    toast('Code incorrect', error.message || "Vérifiez le code reçu par SMS et réessayez.", 'crit');
    return;
  }

  // Lie le compte Supabase tout juste authentifié (auth.users) à l'identité
  // agent déjà trouvée via rpc_find_agent_by_phone — upsert, car une
  // reconnexion ultérieure du même agent retombe sur un profil existant.
  const user = data.user;
  if (user){
    await WalluSupabase.from('profiles').upsert({
      id: user.id,
      tenant_id: WALLU_TENANT_ID,
      role: 'agent',
      phone: AGENT.phone,
      agent_id: AGENT.code,
    }, { onConflict: 'id' });
  }

  btn.disabled = false;
  STATE.authed = true;
  nextDispatchAt = Date.now() + rand(4000, 8000);
  showScreen('screen-app');
  renderHeader();
  switchTab('home');
});

/* ============================================================
   HEADER
   ============================================================ */
function renderHeader(){
  document.getElementById('hdr-avatar').textContent = AGENT.name.split(' ').map(w=>w[0]).slice(0,2).join('');
  const h = new Date().getHours();
  document.getElementById('hdr-greet').textContent = (h<12?'Bonjour':'Bonsoir') + ', ' + AGENT.name.split(' ')[0];
  document.getElementById('hdr-locname').textContent = `${AGENT.code} · ${AGENT.zone}`;
  const pill = document.getElementById('hdr-status-pill');
  pill.className = 'plan-pill ' + (STATE.active ? 'busy' : STATE.service==='available' ? 'on' : 'off');
  pill.textContent = STATE.active ? 'En intervention' : STATE.service==='available' ? 'En service' : 'Hors service';
  if (STATE.unread>0) document.getElementById('notif-dot').hidden = false;
}
document.getElementById('btn-theme').addEventListener('click', () => {
  const order = ['light','dark','system'];
  applyTheme(order[(order.indexOf(STATE.theme)+1) % order.length]);
});
document.querySelectorAll('.theme-opt').forEach(b => b.addEventListener('click', () => applyTheme(b.dataset.themeChoice)));
document.getElementById('btn-notif').addEventListener('click', () => {
  document.getElementById('notif-dot').hidden = true;
  toast('Notifications', 'Vous êtes à jour');
});

/* ============================================================
   TAB: ACCUEIL
   ============================================================ */
function renderHome(){
  renderHeader();
  const card = document.getElementById('status-card');
  const title = document.getElementById('status-title');
  const sub = document.getElementById('status-sub');
  card.className = 'status-card' + (STATE.active ? ' busy' : STATE.service!=='available' ? ' off' : '');
  const dot = STATE.active ? '' : STATE.service==='available' ? '<span class="live-dot" id="status-live-dot"></span>' : '';
  if (STATE.active){
    title.innerHTML = 'En intervention';
    sub.textContent = `${STATE.active.residence} · ${STATE.active.unit}`;
    card.querySelector('.ico use').setAttribute('href', '#i-siren');
  } else if (STATE.service==='available'){
    title.innerHTML = dot + 'Disponible';
    sub.textContent = 'En attente de dispatch…';
    card.querySelector('.ico use').setAttribute('href', '#i-shield-check');
  } else {
    title.innerHTML = 'Hors service';
    sub.textContent = 'Vous ne recevrez aucun dispatch';
    card.querySelector('.ico use').setAttribute('href', '#i-shield');
  }

  const serviceSwitch = document.getElementById('switch-service');
  serviceSwitch.classList.toggle('on', STATE.service==='available');
  serviceSwitch.disabled = !!STATE.active;
  document.getElementById('service-sub').textContent = STATE.active
    ? 'Le statut change automatiquement une fois l\'intervention terminée'
    : (STATE.service==='available' ? 'Vous pouvez recevoir des dispatchs' : 'Activez pour recommencer à recevoir des dispatchs');

  document.getElementById('stat-count').textContent = STATE.stats.count;
  document.getElementById('stat-avg').textContent = STATE.stats.count ? Math.round(STATE.stats.totalMin/STATE.stats.count) + ' min' : '—';
  document.getElementById('stat-dist').textContent = STATE.stats.distanceKm.toFixed(1) + ' km';

  const activityCard = document.getElementById('recent-activity-card');
  const recent = STATE.history.slice(0,4);
  activityCard.innerHTML = recent.length ? recent.map(activityRowHTML).join('') : `<div class="empty-note">Aucune intervention pour l'instant. Restez disponible pour recevoir un dispatch.</div>`;
  activityCard.querySelectorAll('[data-open-history]').forEach(r => r.addEventListener('click', () => openHistoryDetail(r.dataset.openHistory)));
}
function activityRowHTML(inc){
  const dotClass = SEV_PILL[inc.level]==='crit' ? 'crit' : SEV_PILL[inc.level]==='warn' ? 'warn' : 'assist';
  return `<div class="act-item" data-open-history="${inc.id}" style="cursor:pointer">
    <span class="act-dot ${dotClass}"></span>
    <span class="tx"><span class="t">${escapeHtml(inc.type)}${inc.duress?' · Contrainte':''}</span><span class="s">${escapeHtml(inc.residence)} · ${escapeHtml(inc.unit)} — ${escapeHtml(inc.outcome||'Résolue')}</span></span>
    <span class="when">${timeAgo(inc.closedAt||inc.createdAt)}</span>
  </div>`;
}
document.getElementById('link-see-history').addEventListener('click', () => switchTab('history'));
document.getElementById('switch-service').addEventListener('click', function(){
  if (STATE.active) return;
  STATE.service = STATE.service==='available' ? 'offline' : 'available';
  if (STATE.service==='available') nextDispatchAt = Date.now() + rand(3000, 8000);
  renderHome();
  toast(STATE.service==='available' ? 'Vous êtes en service' : 'Vous êtes hors service', STATE.service==='available' ? 'Vous pouvez recevoir des dispatchs' : 'Aucun dispatch ne vous sera envoyé', STATE.service==='available'?'good':null);
});
document.getElementById('btn-call-dispatch').addEventListener('click', () => { window.location.href = 'tel:' + DISPATCH_CENTER_PHONE.replace(/\s+/g,''); });
document.getElementById('btn-report-issue').addEventListener('click', openReportIssueSheet);
function openReportIssueSheet(){
  openSheet(`
    <div class="head"><h3>Signaler un problème</h3><button class="icon-btn" id="sheet-close"><svg><use href="#i-x"/></svg></button></div>
    <p style="font-size:12.5px;color:var(--text-muted);margin-bottom:14px">Équipement défectueux, incident sur le trajet, besoin de renfort — ce message part directement au centre de contrôle.</p>
    <div class="field"><label>Message</label><textarea rows="4" placeholder="Ex. Batterie du talkie faible, prévoir relève dans l'heure."></textarea></div>
    <button class="btn btn-primary" id="btn-send-issue">Envoyer au centre</button>
  `);
  document.getElementById('sheet-close').addEventListener('click', closeSheet);
  document.getElementById('btn-send-issue').addEventListener('click', () => {
    closeSheet();
    toast('Signalement envoyé', 'Le centre de contrôle a été notifié', 'good');
  });
}

/* ============================================================
   DISPATCH ENGINE (client-side simulation)
   ============================================================ */
function heartbeat(){
  const now = Date.now();
  if (STATE.authed && STATE.service==='available' && !STATE.sos && !STATE.pendingDispatch && now >= nextDispatchAt){
    if (STATE.active){
      if (STATE.queue.length < 2) spawnQueuedDispatch();
    } else if (STATE.queue.length){
      presentQueuedDispatch();
    } else {
      spawnDispatch();
    }
  }
  if (STATE.pendingDispatch){
    const d = STATE.pendingDispatch;
    d.countdown -= 1;
    updateDispatchCountdown(d);
    if (d.countdown <= 0) declineDispatch(d, 'timeout');
  }
  if (STATE.active && STATE.active.status === 'RESPONDING'){
    advanceActive();
  }
  if (STATE.active && STATE.active.status === 'ON_SITE' && !STATE.sos && STATE.active.checkinDeadline){
    if (now >= STATE.active.checkinDeadline){
      triggerAgentSOS('checkin');
    } else {
      updateCheckinCountdown(STATE.active);
    }
  }
  publishHeartbeatPosition();
}
setInterval(heartbeat, 1000);

function buildIncident(){
  const level = weighted([[1,40],[2,35],[3,25]]);
  const type = choice(TYPES[level]);
  const res = choice(RESIDENCES);
  const unit = choice(res.units);
  const resident = choice(RESIDENT_NAMES);
  const phone = `+221 7${randi(0,9)} ${randi(100,999)} ${randi(10,99)} ${randi(10,99)}`;
  const vm = VEHICLE_META[AGENT.vehicle];
  const distanceKm = +(AGENT.vehicle==='pied' ? rand(0.15,0.9) : rand(0.6,4.2)).toFixed(1);
  const etaMin = Math.max(2, Math.round(distanceKm / vm.kmh * 60));
  const duress = level===3 && Math.random() < 0.15; // mirrors control-center/resident-app's duress protocol
  return {
    id: uid('DSP'), level, type, resident, unit, residence:res.name, quartier:res.quartier, phone,
    message: firstMessage(level,type), duress,
    distanceKm, etaMin, etaSec: etaMin*60, totalEtaSec: etaMin*60,
    status:'DISPATCHED', createdAt: Date.now(), countdown: 18,
  };
}
function spawnDispatch(){
  const inc = buildIncident();
  STATE.pendingDispatch = inc;
  openDispatchScreen(inc);
}
function spawnQueuedDispatch(){
  const inc = buildIncident();
  STATE.queue.push(inc);
  nextDispatchAt = Date.now() + rand(15000, 30000);
  renderQueueBanner();
  toast('Nouveau dispatch en attente', `${inc.residence} — sera proposé après votre intervention en cours`);
}
function presentQueuedDispatch(){
  const inc = STATE.queue.shift();
  inc.countdown = 18;
  inc.createdAt = Date.now();
  renderQueueBanner();
  STATE.pendingDispatch = inc;
  openDispatchScreen(inc);
}
function renderQueueBanner(){
  const banner = document.getElementById('queue-banner');
  if (!banner) return;
  if (!STATE.queue.length){ banner.hidden = true; banner.innerHTML=''; return; }
  const next = STATE.queue[0];
  banner.hidden = false;
  banner.innerHTML = `<svg><use href="#i-clock"/></svg><span class="qb-tx">${STATE.queue.length} dispatch${STATE.queue.length>1?'s':''} en attente — prochain : ${escapeHtml(next.residence)} (${SEV_LABEL[next.level]})</span><button id="btn-view-queue">Voir</button>`;
  document.getElementById('btn-view-queue').addEventListener('click', openQueueSheet);
}
function openQueueSheet(){
  openSheet(`
    <div class="head"><h3>File d'attente</h3><button class="icon-btn" id="sheet-close"><svg><use href="#i-x"/></svg></button></div>
    <p style="font-size:12.5px;color:var(--text-muted);margin-bottom:14px">Ces dispatchs vous seront proposés automatiquement, dans l'ordre d'arrivée, dès la fin de votre intervention en cours.</p>
    ${STATE.queue.map((inc,i) => `
      <div class="list-row"><span class="ico"><svg><use href="#i-alert"/></svg></span>
        <span class="tx"><span class="t">${i+1}. ${escapeHtml(inc.residence)} · ${escapeHtml(inc.unit)}</span><span class="s">${escapeHtml(inc.type)} — ${SEV_LABEL[inc.level]}</span></span>
      </div>`).join('')}
  `);
  document.getElementById('sheet-close').addEventListener('click', closeSheet);
}
function openDispatchScreen(inc){
  const screen = document.getElementById('dispatch-screen');
  screen.className = 'trigger-screen ' + SEV_TRIGGER[inc.level];
  document.getElementById('dispatch-title').textContent = SEV_LABEL[inc.level];
  document.getElementById('dispatch-sub').textContent = 'Nouveau dispatch — sonnerie continue et vibration, comme un appel entrant';
  document.getElementById('dispatch-card').innerHTML = `
    <div class="dc-row"><span class="dc-label">Résidence</span><span class="dc-val">${escapeHtml(inc.residence)} · ${escapeHtml(inc.unit)}</span></div>
    <div class="dc-row"><span class="dc-label">Type</span><span class="dc-val">${escapeHtml(inc.type)}</span></div>
    <div class="dc-row"><span class="dc-label">Distance estimée</span><span class="dc-val">${inc.distanceKm} km · ${inc.etaMin} min</span></div>
    <div class="dc-msg">« ${escapeHtml(inc.message)} »</div>
  `;
  updateDispatchCountdown(inc);
  screen.hidden = false;
}
function updateDispatchCountdown(inc){
  document.getElementById('dispatch-countdown').textContent = Math.max(0, inc.countdown);
  const circumference = 2 * Math.PI * 68;
  const ring = document.getElementById('dispatch-ring-fg');
  const pct = Math.max(0, inc.countdown) / 18;
  ring.querySelector('circle').style.strokeDashoffset = String(circumference * (1 - pct));
}
function closeDispatchScreen(){
  document.getElementById('dispatch-screen').hidden = true;
}
document.getElementById('btn-accept-dispatch').addEventListener('click', () => {
  if (!STATE.pendingDispatch) return;
  acceptDispatch(STATE.pendingDispatch);
});
document.getElementById('btn-decline-dispatch').addEventListener('click', () => {
  if (!STATE.pendingDispatch) return;
  declineDispatch(STATE.pendingDispatch, 'manual');
});
function declineDispatch(inc, reason){
  STATE.pendingDispatch = null;
  closeDispatchScreen();
  nextDispatchAt = Date.now() + rand(4000, 9000);
  toast(reason==='timeout' ? 'Dispatch expiré' : 'Dispatch décliné', 'Proposé à un autre agent disponible', 'crit');
  if (STATE.tab==='home') renderHome();
}
function acceptDispatch(inc){
  STATE.pendingDispatch = null;
  closeDispatchScreen();
  inc.status = 'RESPONDING';
  inc.acceptedAt = Date.now();
  STATE.active = inc;
  renderHome();
  openAlertScreen(inc);
  ensureAlertMap(inc);
}

/* ============================================================
   ACTIVE INTERVENTION
   ============================================================ */
function advanceActive(){
  const inc = STATE.active;
  if (!inc || inc.status !== 'RESPONDING') return;
  inc.etaSec = Math.max(0, inc.etaSec - SIM_SPEED);
  updateAgentPosition(inc);
  updateEtaDisplay(inc);
  if (inc.etaSec <= 0){
    inc.status = 'ON_SITE';
    inc.onSiteAt = Date.now();
    inc.checkinDeadline = Date.now() + CHECKIN_WINDOW_MS;
    toast('Vous êtes arrivé', `${inc.residence} · ${inc.unit}`, 'good');
    renderAlertScreen(inc);
  }
}
let elapsedTimer = null;
function openAlertScreen(inc){
  document.getElementById('alert-screen').hidden = false;
  document.getElementById('alert-ref').textContent = inc.id;
  renderAlertScreen(inc);
  elapsedTimer = setInterval(()=>{
    if (!STATE.active) return;
    const s = Math.floor((Date.now()-STATE.active.acceptedAt)/1000);
    document.getElementById('alert-elapsed').textContent = fmtMMSS(s);
  }, 1000);
}
function closeAlertScreenUI(){
  document.getElementById('alert-screen').hidden = true;
  clearInterval(elapsedTimer);
  if (alertMap){ alertMap.remove(); }
  alertMap = null; agentMarkerObj = null; destMarkerObj = null; mapUnavailable = false;
}
document.getElementById('btn-minimize-alert').addEventListener('click', () => {
  document.getElementById('alert-screen').hidden = true;
});
document.getElementById('status-card').addEventListener('click', () => {
  if (STATE.active) document.getElementById('alert-screen').hidden = false;
});

const STEP_META = [
  { key:'ACKNOWLEDGED', label:'Acceptée' },
  { key:'RESPONDING',   label:'En route' },
  { key:'ON_SITE',      label:'Sur place' },
  { key:'RESOLVED',     label:'Résolue' },
];
function renderAlertScreen(inc){
  const dot = document.getElementById('alert-status-dot');
  const text = document.getElementById('alert-status-text');
  if (inc.status==='RESPONDING'){ dot.style.background='var(--warn)'; text.textContent='En route'; }
  else if (inc.status==='ON_SITE'){ dot.style.background='var(--good)'; text.textContent='Sur place'; }
  else { dot.style.background='var(--accent-500)'; text.textContent='Acceptée'; }

  const currentIdx = STEP_META.findIndex(s=>s.key===inc.status);
  document.getElementById('alert-stepper').innerHTML = STEP_META.map((s,i)=>{
    const state = i<currentIdx ? 'done' : i===currentIdx ? 'current' : '';
    return `<div class="step ${state}"><span class="sdot">${i<currentIdx?'<svg><use href="#i-check"/></svg>':''}</span><span class="slabel">${s.label}</span></div>`;
  }).join('');

  document.getElementById('alert-duress-zone').innerHTML = (inc.duress ? `
    <div class="duress-banner crit">
      <svg class="icon-sm" style="width:16px;height:16px"><use href="#i-lock"/></svg>
      <span><b>Protocole de contrainte détecté.</b> Ne déclenchez ni sirène ni gyrophare. Approche non annoncée. N'informez pas le domicile de votre présence avant d'avoir évalué la situation à distance.</span>
    </div>` : '') + checkinBannerHTML(inc);
  const confirmCheckinBtn = document.getElementById('btn-confirm-checkin');
  if (confirmCheckinBtn) confirmCheckinBtn.addEventListener('click', () => {
    inc.checkinDeadline = Date.now() + CHECKIN_WINDOW_MS;
    toast('Point de sécurité confirmé', 'Merci — prochaine confirmation dans 45 s', 'good');
    renderAlertScreen(inc);
  });

  const initials = inc.resident.split(' ').map(w=>w[0]).slice(0,2).join('');
  const etaBlock = inc.status==='RESPONDING'
    ? `<div class="eta"><div class="n mono" id="agent-eta-val">${fmtMMSS(inc.etaSec)}</div><div class="u">ETA</div></div>`
    : `<div class="eta"><div class="n" style="font-size:13px;color:var(--good)">Sur place</div></div>`;
  document.getElementById('alert-resident-zone').innerHTML = `
    <div class="agent-card-row">
      <div class="av">${escapeHtml(initials)}</div>
      <div class="tx">
        <span class="n">${escapeHtml(inc.resident)}</span>
        <span class="s"><svg><use href="#i-pin"/></svg>${escapeHtml(inc.residence)} · ${escapeHtml(inc.unit)}</span>
      </div>
      ${etaBlock}
    </div>
    <div style="display:flex;align-items:center;gap:8px;margin:2px 0 10px">
      <span class="pill ${SEV_PILL[inc.level]}">${SEV_LABEL[inc.level]}</span>
      <span style="font-size:12px;color:var(--text-muted)">${escapeHtml(inc.type)}</span>
    </div>
    <p style="font-size:12.5px;color:var(--text-muted);font-style:italic;margin-bottom:4px">« ${escapeHtml(inc.message)} »</p>
    <div class="agent-actions">
      <button class="btn btn-ghost" id="btn-call-resident"><svg><use href="#i-phone"/></svg>Appeler</button>
      ${inc.status==='RESPONDING'
        ? `<button class="btn btn-ghost" id="btn-navigate"><svg><use href="#i-navigation"/></svg>Itinéraire</button>`
        : `<button class="btn btn-primary" id="btn-finish-intervention"><svg><use href="#i-flag"/></svg>Terminer</button>`}
    </div>
  `;
  document.getElementById('btn-call-resident').addEventListener('click', () => { window.location.href = 'tel:' + inc.phone.replace(/\s+/g,''); });
  const navBtn = document.getElementById('btn-navigate');
  if (navBtn) navBtn.addEventListener('click', () => {
    const dest = inc.destPos || { lat:14.74, lng:-17.51 };
    window.open(`https://www.google.com/maps/dir/?api=1&destination=${dest.lat},${dest.lng}`, '_blank');
  });
  const finishBtn = document.getElementById('btn-finish-intervention');
  if (finishBtn) finishBtn.addEventListener('click', () => openClosingReportSheet(inc));
}
function checkinBannerHTML(inc){
  if (inc.status !== 'ON_SITE' || !inc.checkinDeadline) return '';
  const remain = Math.max(0, Math.round((inc.checkinDeadline - Date.now())/1000));
  return `<div class="duress-banner warn">
    <svg class="icon-sm" style="width:16px;height:16px"><use href="#i-shield-check"/></svg>
    <span class="cb-tx">Confirmez que vous êtes en sécurité avant <b id="checkin-remain">${fmtMMSS(remain)}</b>, sinon une alerte SOS se déclenche automatiquement.</span>
    <button class="cb-btn" id="btn-confirm-checkin">Je suis en sécurité</button>
  </div>`;
}
function updateCheckinCountdown(inc){
  const remainEl = document.getElementById('checkin-remain');
  if (!remainEl) return;
  const remain = Math.max(0, Math.round((inc.checkinDeadline - Date.now())/1000));
  remainEl.textContent = fmtMMSS(remain);
}
document.getElementById('btn-agent-sos-alert').addEventListener('click', () => triggerAgentSOS('manual'));

/* ============================================================
   AGENT SOS — hold-to-cancel safety alert (mirrors resident-app's
   hold-to-send mechanic, inverted: triggering is instant, canceling
   requires a deliberate hold so a coerced agent can't cancel with a tap)
   ============================================================ */
document.getElementById('btn-agent-sos').addEventListener('click', () => triggerAgentSOS('manual'));
const SOS_RING_CIRC = 2 * Math.PI * 68;
let sosHoldRAF = null, sosHoldStart = null, sosHoldActive = false, sosElapsedTimer = null;
function triggerAgentSOS(reason){
  if (STATE.sos && STATE.sos.active) return;
  STATE.sos = { active:true, startedAt: Date.now(), reason };
  if (STATE.prefs.vibrate && navigator.vibrate) navigator.vibrate([200,80,200,80,400]);
  if (window.WalluBus){
    const pos = STATE.active ? (STATE.active.status==='ON_SITE' ? STATE.active.destPos : interpolatedPos(STATE.active)) : AGENT_BASE;
    WalluBus.publish('agent.sos_triggered', { agentCode: AGENT.code, reason, lat: pos.lat, lng: pos.lng });
  }
  openSOSScreen(reason);
}
function openSOSScreen(reason){
  document.getElementById('sos-sub').textContent = reason==='checkin'
    ? "Aucune confirmation de sécurité reçue à temps. Le centre de contrôle et les agents à proximité ont été alertés de votre position."
    : "Le centre de contrôle et les agents à proximité ont été alertés de votre position.";
  resetSOSRing();
  document.getElementById('sos-cancel-label').textContent = 'MAINTENIR';
  document.getElementById('sos-screen').hidden = false;
  clearInterval(sosElapsedTimer);
  sosElapsedTimer = setInterval(() => {
    if (!STATE.sos) return;
    document.getElementById('sos-elapsed').textContent = fmtMMSS((Date.now()-STATE.sos.startedAt)/1000);
  }, 1000);
}
function cancelAgentSOS(){
  if (!STATE.sos) return;
  const wasCheckin = STATE.sos.reason === 'checkin';
  STATE.sos = null;
  document.getElementById('sos-screen').hidden = true;
  clearInterval(sosElapsedTimer);
  cancelSOSHold();
  if (window.WalluBus) WalluBus.publish('agent.sos_canceled', { agentCode: AGENT.code });
  toast('Alerte SOS annulée', 'Vous avez confirmé être en sécurité', 'good');
  if (STATE.active && STATE.active.status==='ON_SITE' && wasCheckin){
    STATE.active.checkinDeadline = Date.now() + CHECKIN_WINDOW_MS;
    if (!document.getElementById('alert-screen').hidden) renderAlertScreen(STATE.active);
  }
}
function resetSOSRing(){
  const ring = document.getElementById('sos-ring-fg').querySelector('circle');
  ring.style.strokeDasharray = SOS_RING_CIRC;
  ring.style.strokeDashoffset = SOS_RING_CIRC;
}
function cancelSOSHold(){
  sosHoldActive = false;
  if (sosHoldRAF) cancelAnimationFrame(sosHoldRAF);
  document.getElementById('sos-cancel-btn').classList.remove('pressed');
  resetSOSRing();
  document.getElementById('sos-cancel-label').textContent = 'MAINTENIR';
}
function sosHoldStep(ts){
  if (!sosHoldActive) return;
  if (!sosHoldStart) sosHoldStart = ts;
  const elapsed = ts - sosHoldStart;
  const pct = Math.min(1, elapsed / SOS_HOLD_MS);
  const ring = document.getElementById('sos-ring-fg').querySelector('circle');
  ring.style.strokeDashoffset = SOS_RING_CIRC * (1 - pct);
  if (pct >= 1){
    sosHoldActive = false;
    cancelAgentSOS();
    return;
  }
  sosHoldRAF = requestAnimationFrame(sosHoldStep);
}
function startSOSHold(e){
  e.preventDefault();
  sosHoldActive = true; sosHoldStart = null;
  document.getElementById('sos-cancel-btn').classList.add('pressed');
  document.getElementById('sos-cancel-label').textContent = 'CONTINUEZ…';
  sosHoldRAF = requestAnimationFrame(sosHoldStep);
}
function endSOSHold(){
  if (!sosHoldActive) return;
  cancelSOSHold();
}
const sosCancelBtn = document.getElementById('sos-cancel-btn');
sosCancelBtn.addEventListener('pointerdown', startSOSHold);
sosCancelBtn.addEventListener('pointerup', endSOSHold);
sosCancelBtn.addEventListener('pointerleave', endSOSHold);
sosCancelBtn.addEventListener('pointercancel', endSOSHold);

/* ---------------- MAP (Leaflet, with a resilient lightweight fallback) ---------------- */
let alertMap = null, agentMarkerObj = null, destMarkerObj = null, mapUnavailable = false;
// AGENT_BASE anchors this app's own map to control-center's shared city frame (via
// ../shared/wallu-geo.js) so "Résidence Almadies" is the same point on both maps —
// falls back to the same hardcoded point standalone, unchanged from before. See
// ../ARCHITECTURE-PROPOSAL.md, "Palier 1".
const AGENT_BASE = (window.WalluGeo && WalluGeo.RESIDENCE_GEO[AGENT.zone]) || { lat: 14.7447, lng: -17.5245 };
function residenceGeo(name){
  return (window.WalluGeo && WalluGeo.RESIDENCE_GEO[name]) || AGENT_BASE;
}

/* ---------------- LIVE LINK TO CONTROL-CENTER (../shared/wallu-bus.js) ----------------
   Publishes this agent's real position/activity so control-center can draw the actual
   trajectory on its city map instead of simulating its own — see ARCHITECTURE-PROPOSAL.md.
   Silently a no-op if the shared bus script isn't loaded (e.g. this app opened standalone). */
let lastIdlePositionPublishAt = 0;
function publishAgentPosition(activity, pos, incidentId, roundProgress){
  if (!window.WalluBus || !pos) return;
  WalluBus.publish('agent.position', {
    agentCode: AGENT.code, name: AGENT.name,
    lat: pos.lat, lng: pos.lng, activity, incidentId: incidentId || null,
    roundProgress: roundProgress || null,
  });
}
function publishHeartbeatPosition(){
  if (!STATE.authed || !window.WalluBus) return;
  const now = Date.now();
  if (STATE.active){
    const inc = STATE.active;
    const pos = inc.status === 'ON_SITE' ? inc.destPos : interpolatedPos(inc);
    publishAgentPosition(inc.status === 'ON_SITE' ? 'on_site' : 'responding', pos, inc.id);
    return; // every tick while active, for a smooth live trail
  }
  if (now - lastIdlePositionPublishAt < 8000) return; // idle presence pings less often
  lastIdlePositionPublishAt = now;
  if (STATE.round && STATE.round.checkpoints.some(c=>c.done) && !STATE.round.checkpoints.every(c=>c.done)){
    const done = STATE.round.checkpoints.filter(c=>c.done).length;
    publishAgentPosition('patrol', AGENT_BASE, null, `${done}/${STATE.round.checkpoints.length} points`);
  } else {
    publishAgentPosition('idle', AGENT_BASE, null, null);
  }
}
function ensureAlertMap(inc){
  if (!inc.startPos) inc.startPos = { lat: AGENT_BASE.lat + rand(-0.01,0.01), lng: AGENT_BASE.lng + rand(-0.01,0.01) };
  if (!inc.destPos){
    const base = residenceGeo(inc.residence); // the incident's actual résidence, not just the agent's own zone
    inc.destPos = { lat: base.lat + rand(-0.0008,0.0008), lng: base.lng + rand(-0.0008,0.0008) };
  }
  if (mapUnavailable || typeof L === 'undefined'){ mapUnavailable = true; buildLightweightTrack(inc); return; }
  try{
    if (alertMap){ fitAlertBounds(inc); return; }
    alertMap = L.map('alert-map', { zoomControl:false, attributionControl:true }).setView([inc.destPos.lat, inc.destPos.lng], 15);
    // Esri's free World Street Map basemap — no API key required, unlike the
    // raw OpenStreetMap tile server (which blocks embedded/app traffic beyond
    // very light use) or CARTO's raster basemaps (which now require an
    // account/key). Esri's tile URL is z/y/x, not the usual z/x/y — note the
    // swapped {y}/{x} below.
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', {
      attribution: 'Tiles &copy; Esri — Source: Esri, DeLorme, NAVTEQ',
      maxZoom: 19,
    }).addTo(alertMap);
    destMarkerObj = L.marker([inc.destPos.lat, inc.destPos.lng], {
      icon: L.divIcon({ className:'', html:'<div class="wallu-marker-resident"></div>', iconSize:[16,16] })
    }).addTo(alertMap);
    const vm = VEHICLE_META[AGENT.vehicle];
    agentMarkerObj = L.marker([inc.startPos.lat, inc.startPos.lng], {
      icon: L.divIcon({ className:'', html:`<div class="wallu-marker-agent"><svg><use href="#${vm.icon}"/></svg></div>`, iconSize:[34,34] })
    }).addTo(alertMap);
    fitAlertBounds(inc);
  }catch(e){ mapUnavailable = true; buildLightweightTrack(inc); console.warn('Wallu Agent: carte indisponible, poursuite sans carte.', e); }
}
function fitAlertBounds(inc){
  const bounds = L.latLngBounds([ [inc.destPos.lat, inc.destPos.lng], [inc.startPos.lat, inc.startPos.lng] ]);
  alertMap.fitBounds(bounds, { padding:[60,60] });
}
function interpolatedPos(inc){
  const pct = 1 - (inc.etaSec / inc.totalEtaSec);
  return {
    lat: inc.startPos.lat + (inc.destPos.lat - inc.startPos.lat) * pct,
    lng: inc.startPos.lng + (inc.destPos.lng - inc.startPos.lng) * pct,
  };
}
function updateAgentPosition(inc){
  if (isMapUnavailable()) { updateLightweightTrack(inc); return; }
  if (!agentMarkerObj) return;
  try{
    const p = interpolatedPos(inc);
    agentMarkerObj.setLatLng([p.lat, p.lng]);
  }catch(e){ /* ignore */ }
}
function isMapUnavailable(){ return mapUnavailable || typeof L === 'undefined'; }
function buildLightweightTrack(inc){
  const wrap = document.getElementById('alert-map');
  if (!wrap) return;
  const vm = VEHICLE_META[AGENT.vehicle];
  wrap.innerHTML = `
    <div class="lite-track">
      <div class="lt-row">
        <div class="lt-pt lt-agent" id="lt-agent-pt"><svg><use href="#${vm.icon}"/></svg></div>
        <div class="lt-bar"><div class="lt-fill" id="lt-fill"></div></div>
        <div class="lt-pt lt-dest"><svg><use href="#i-pin"/></svg></div>
      </div>
      <div class="lt-caption">Carte indisponible — position approximative</div>
    </div>`;
  updateLightweightTrack(inc);
}
function updateLightweightTrack(inc){
  const fill = document.getElementById('lt-fill');
  const pt = document.getElementById('lt-agent-pt');
  if (!fill || !pt || !inc.totalEtaSec) return;
  const pct = Math.max(0, Math.min(1, 1 - (inc.etaSec / inc.totalEtaSec)));
  fill.style.width = (pct*100) + '%';
  pt.style.left = 'calc(' + (pct*100) + '% - 15px)';
}
function updateEtaDisplay(inc){
  const etaEl = document.getElementById('agent-eta-val');
  if (etaEl) etaEl.textContent = fmtMMSS(inc.etaSec);
}

/* ---------------- CLOSING REPORT ---------------- */
const OUTCOMES = ['Résolue','Fausse alerte','Nécessite un suivi'];
function openClosingReportSheet(inc){
  openSheet(`
    <div class="head"><h3>Rapport de clôture</h3><button class="icon-btn" id="sheet-close"><svg><use href="#i-x"/></svg></button></div>
    <p style="font-size:12.5px;color:var(--text-muted);margin-bottom:14px">${escapeHtml(inc.residence)} · ${escapeHtml(inc.unit)} — ${escapeHtml(inc.type)}</p>
    <div class="field"><label>Issue de l'intervention</label>
      <div class="outcome-grid" id="outcome-grid">
        ${OUTCOMES.map((o,i)=>`<button class="outcome-opt${i===0?' active':''}" data-outcome="${escapeHtml(o)}">${escapeHtml(o)}</button>`).join('')}
      </div>
    </div>
    <div class="field"><label>Photo (optionnel)</label>
      <div id="report-photo-zone"><button type="button" class="photo-add-btn" id="btn-add-photo"><svg><use href="#i-camera"/></svg>Ajouter une photo</button></div>
      <input type="file" accept="image/*" capture="environment" id="report-photo-input" style="display:none">
    </div>
    <div class="field"><label>Confirmation du résident (optionnel)</label>
      <p class="hint" style="margin:-2px 0 6px">Faites signer le résident sur l'écran pour confirmer la clôture.</p>
      <div class="signature-pad-wrap"><canvas id="report-signature" width="600" height="240"></canvas></div>
      <div class="signature-foot">
        <span class="hint" id="signature-status">Aucune signature</span>
        <span class="sf-actions">
          <button type="button" class="btn-text" id="btn-expand-signature">Plein écran</button>
          <button type="button" class="btn-text" id="btn-clear-signature">Effacer</button>
        </span>
      </div>
    </div>
    <div class="field"><label>Notes (optionnel)</label><textarea id="report-notes" rows="3" placeholder="Ex. Fausse manipulation du bouton d'alerte, résident informé."></textarea></div>
    <button class="btn btn-primary" id="btn-submit-report"><svg><use href="#i-check"/></svg>Envoyer le rapport</button>
  `);
  let selectedOutcome = OUTCOMES[0];
  let photoDataUrl = null;
  document.getElementById('sheet-close').addEventListener('click', closeSheet);
  document.querySelectorAll('#outcome-grid .outcome-opt').forEach(btn => btn.addEventListener('click', () => {
    document.querySelectorAll('#outcome-grid .outcome-opt').forEach(b=>b.classList.remove('active'));
    btn.classList.add('active');
    selectedOutcome = btn.dataset.outcome;
  }));

  const photoInput = document.getElementById('report-photo-input');
  const photoZone = document.getElementById('report-photo-zone');
  function wireAddPhotoBtn(){
    const btn = document.getElementById('btn-add-photo');
    if (btn) btn.addEventListener('click', () => photoInput.click());
  }
  wireAddPhotoBtn();
  photoInput.addEventListener('change', () => {
    const file = photoInput.files && photoInput.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      photoDataUrl = reader.result;
      photoZone.innerHTML = `<div class="photo-preview-wrap"><img src="${photoDataUrl}" alt="Photo de clôture"><button type="button" class="photo-remove" id="btn-remove-photo"><svg><use href="#i-x"/></svg></button></div>`;
      document.getElementById('btn-remove-photo').addEventListener('click', () => {
        photoDataUrl = null;
        photoInput.value = '';
        photoZone.innerHTML = `<button type="button" class="photo-add-btn" id="btn-add-photo"><svg><use href="#i-camera"/></svg>Ajouter une photo</button>`;
        wireAddPhotoBtn();
      });
    };
    reader.readAsDataURL(file);
  });

  const sigCanvas = document.getElementById('report-signature');
  const sigCtx = sigCanvas.getContext('2d');
  let sigDrawing = false, sigHasInk = false, sigLastX = 0, sigLastY = 0;
  sigCtx.lineWidth = 2.4; sigCtx.lineCap = 'round'; sigCtx.strokeStyle = '#1a1a1a';
  function sigPos(e){
    const rect = sigCanvas.getBoundingClientRect();
    return { x: (e.clientX-rect.left) * (sigCanvas.width/rect.width), y: (e.clientY-rect.top) * (sigCanvas.height/rect.height) };
  }
  function sigStart(e){ e.preventDefault(); sigDrawing = true; const p = sigPos(e); sigLastX = p.x; sigLastY = p.y; }
  function sigMove(e){
    if (!sigDrawing) return;
    e.preventDefault();
    const p = sigPos(e);
    sigCtx.beginPath(); sigCtx.moveTo(sigLastX, sigLastY); sigCtx.lineTo(p.x, p.y); sigCtx.stroke();
    sigLastX = p.x; sigLastY = p.y;
    if (!sigHasInk){ sigHasInk = true; document.getElementById('signature-status').textContent = 'Signature enregistrée'; }
  }
  function sigEnd(){ sigDrawing = false; }
  sigCanvas.addEventListener('pointerdown', sigStart);
  sigCanvas.addEventListener('pointermove', sigMove);
  sigCanvas.addEventListener('pointerup', sigEnd);
  sigCanvas.addEventListener('pointerleave', sigEnd);
  document.getElementById('btn-clear-signature').addEventListener('click', () => {
    sigCtx.clearRect(0,0,sigCanvas.width,sigCanvas.height);
    sigHasInk = false;
    document.getElementById('signature-status').textContent = 'Aucune signature';
  });
  document.getElementById('btn-expand-signature').addEventListener('click', () => {
    openSignatureFullscreen((dataUrl) => {
      if (!dataUrl) return;
      const img = new Image();
      img.onload = () => {
        sigCtx.clearRect(0,0,sigCanvas.width,sigCanvas.height);
        sigCtx.drawImage(img, 0, 0, sigCanvas.width, sigCanvas.height);
        sigHasInk = true;
        document.getElementById('signature-status').textContent = 'Signature enregistrée';
      };
      img.src = dataUrl;
    });
  });

  document.getElementById('btn-submit-report').addEventListener('click', () => {
    const notes = document.getElementById('report-notes').value.trim();
    const signatureDataUrl = sigHasInk ? sigCanvas.toDataURL('image/png') : null;
    closeSheet();
    resolveIntervention(inc, selectedOutcome, notes, photoDataUrl, signatureDataUrl);
  });
}
/* ---------------- closing-report geolocation (real source of truth for the bus) ----------------
   Mirrors control-center's own anomaly-detection jitter (added earlier as a self-contained
   simulation there, before this link existed) but computed HERE, at the actual point where the
   photo/signature are captured — see ARCHITECTURE-PROPOSAL.md, "ce que cela change". */
const REPORT_INTEGRITY_THRESHOLD_M = 120;
function jitterGeo(base, meters){
  const angle = rand(0, Math.PI*2);
  const metersPerDegLat = 110540;
  const metersPerDegLng = 111320 * Math.cos(base.lat * Math.PI/180);
  return { lat: base.lat + (Math.cos(angle)*meters)/metersPerDegLat, lng: base.lng + (Math.sin(angle)*meters)/metersPerDegLng };
}
function metersBetweenGeo(a,b){
  if (window.WalluGeo) return WalluGeo.metersBetween(a,b);
  return Math.hypot((a.lat-b.lat)*110540, (a.lng-b.lng)*111320*Math.cos(a.lat*Math.PI/180));
}
function captureReportGeo(inc){
  const now = Date.now();
  const base = inc.destPos || AGENT_BASE;
  const anomalyChance = 0.16; // mirrors the low-probability demo paths used elsewhere (duress, etc.)
  const photoAt = now - randi(50,120)*1000;
  const photoGeo = jitterGeo(base, Math.random()<anomalyChance ? rand(160,420) : rand(4,35));
  const signatureAt = photoAt + randi(10,40)*1000;
  const signatureGeo = jitterGeo(base, Math.random()<anomalyChance ? rand(160,420) : rand(4,35));
  const distPhotoM = metersBetweenGeo(photoGeo, base);
  const distSigM = metersBetweenGeo(signatureGeo, base);
  const reasons = [];
  if (distPhotoM > REPORT_INTEGRITY_THRESHOLD_M) reasons.push(`Photo prise à ${Math.round(distPhotoM)} m de la résidence`);
  if (distSigM > REPORT_INTEGRITY_THRESHOLD_M) reasons.push(`Signature recueillie à ${Math.round(distSigM)} m de la résidence`);
  return { photoAt, photoGeo, signatureAt, signatureGeo, distPhotoM, distSigM, suspicious: reasons.length>0, reasons };
}
function resolveIntervention(inc, outcome, notes, photoDataUrl, signatureDataUrl){
  inc.status = 'CLOSED';
  inc.outcome = outcome;
  inc.notes = notes;
  inc.photo = photoDataUrl || null;
  inc.signature = signatureDataUrl || null;
  inc.closedAt = Date.now();
  const geo = captureReportGeo(inc);
  Object.assign(inc, { reportPhotoAt: geo.photoAt, reportPhotoGeo: geo.photoGeo, reportSignatureAt: geo.signatureAt, reportSignatureGeo: geo.signatureGeo, integrity: geo });
  STATE.stats.count += 1;
  STATE.stats.totalMin += inc.etaMin;
  STATE.stats.distanceKm += inc.distanceKm;
  STATE.history.unshift(inc);
  STATE.active = null;
  closeAlertScreenUI();
  document.getElementById('alert-screen').hidden = true;
  if (window.WalluBus){
    WalluBus.publish('agent.report_closed', {
      agentCode: AGENT.code, incidentId: inc.id, residence: inc.residence, unit: inc.unit,
      outcome, notes, photoAt: geo.photoAt, photoGeo: geo.photoGeo,
      signatureAt: geo.signatureAt, signatureGeo: geo.signatureGeo, closedAt: inc.closedAt,
      distPhotoM: geo.distPhotoM, distSigM: geo.distSigM, suspicious: geo.suspicious, reasons: geo.reasons,
    });
  }
  toast('Intervention clôturée', outcome, 'good');
  if (STATE.tab==='home') renderHome();
  if (STATE.queue.length){
    nextDispatchAt = Date.now() + 700; // let the closing toast register, then the queued dispatch is proposed automatically
  } else {
    nextDispatchAt = Date.now() + rand(9000, 18000);
  }
}

/* ============================================================
   FULLSCREEN SIGNATURE (comfort mode) — expands the small inline pad in the
   closing report to the whole screen so the resident can sign more
   comfortably. Wired once here, independent of openClosingReportSheet's own
   closure, since the overlay's DOM nodes are static and persist across every
   intervention closed in a session — callers hand it a callback instead.
   ============================================================ */
let sfCtx = null, sfDrawing = false, sfHasInk = false, sfLastX = 0, sfLastY = 0, sfOnDone = null;
function openSignatureFullscreen(onDone){
  sfOnDone = onDone;
  const canvas = document.getElementById('signature-fullscreen-canvas');
  const wrap = canvas.parentElement;
  document.getElementById('signature-fullscreen').hidden = false;
  requestAnimationFrame(() => {
    canvas.width = wrap.clientWidth;
    canvas.height = wrap.clientHeight;
    sfCtx = canvas.getContext('2d');
    sfCtx.lineWidth = 2.6; sfCtx.lineCap = 'round'; sfCtx.strokeStyle = '#1a1a1a';
    sfHasInk = false;
  });
}
function closeSignatureFullscreen(){
  document.getElementById('signature-fullscreen').hidden = true;
  sfOnDone = null;
}
function sfPos(e){
  const canvas = document.getElementById('signature-fullscreen-canvas');
  const rect = canvas.getBoundingClientRect();
  return { x: (e.clientX-rect.left) * (canvas.width/rect.width), y: (e.clientY-rect.top) * (canvas.height/rect.height) };
}
function sfStart(e){ if (!sfCtx) return; e.preventDefault(); sfDrawing = true; const p = sfPos(e); sfLastX = p.x; sfLastY = p.y; }
function sfMove(e){
  if (!sfDrawing || !sfCtx) return;
  e.preventDefault();
  const p = sfPos(e);
  sfCtx.beginPath(); sfCtx.moveTo(sfLastX, sfLastY); sfCtx.lineTo(p.x, p.y); sfCtx.stroke();
  sfLastX = p.x; sfLastY = p.y;
  sfHasInk = true;
}
function sfEnd(){ sfDrawing = false; }
const sfCanvasEl = document.getElementById('signature-fullscreen-canvas');
sfCanvasEl.addEventListener('pointerdown', sfStart);
sfCanvasEl.addEventListener('pointermove', sfMove);
sfCanvasEl.addEventListener('pointerup', sfEnd);
sfCanvasEl.addEventListener('pointerleave', sfEnd);
document.getElementById('btn-sf-clear').addEventListener('click', () => {
  if (!sfCtx) return;
  sfCtx.clearRect(0, 0, sfCanvasEl.width, sfCanvasEl.height);
  sfHasInk = false;
});
document.getElementById('btn-sf-close').addEventListener('click', () => closeSignatureFullscreen());
document.getElementById('btn-sf-done').addEventListener('click', () => {
  const dataUrl = sfHasInk ? sfCanvasEl.toDataURL('image/png') : null;
  const cb = sfOnDone;
  closeSignatureFullscreen();
  if (cb) cb(dataUrl);
});

/* ============================================================
   TAB: RONDE — patrol checkpoints, scanned via QR/NFC on-site
   ============================================================ */
function newRound(){
  // each checkpoint sits at a small, fixed offset around the agent's own zone résidence —
  // deterministic (not random) so the same round always maps to the same 5 points on
  // control-center's shared map, and so a checkpoint's geolocation is meaningful when
  // published over ../shared/wallu-bus.js (see ARCHITECTURE-PROPOSAL.md).
  const base = residenceGeo(AGENT.zone);
  return {
    startedAt: Date.now(),
    checkpoints: CHECKPOINT_NAMES.map((name,i) => {
      const angle = (i / CHECKPOINT_NAMES.length) * Math.PI * 2;
      const r = 0.00035; // ~40 m ring around the résidence
      return { id:'CP'+(i+1), name, done:false, scannedAt:null,
        lat: base.lat + Math.cos(angle)*r, lng: base.lng + Math.sin(angle)*r };
    }),
  };
}
function ensureRound(){
  if (!STATE.round) STATE.round = newRound();
  return STATE.round;
}
function renderRound(){
  const round = ensureRound();
  document.getElementById('round-zone').textContent = AGENT.zone;
  const total = round.checkpoints.length;
  const doneCount = round.checkpoints.filter(c=>c.done).length;
  document.getElementById('round-progress-label').textContent = `${doneCount} / ${total} points scannés`;
  document.getElementById('round-progress-sub').textContent = doneCount===0
    ? 'Commencez la ronde en scannant le premier point'
    : doneCount===total
    ? 'Ronde terminée — tous les points ont été contrôlés'
    : 'Continuez la ronde en scannant le point suivant';
  const nextIdx = round.checkpoints.findIndex(c=>!c.done);
  document.getElementById('round-checkpoints').innerHTML = round.checkpoints.map((cp,i) => `
    <div class="checkpoint-row${cp.done?' done':''}">
      <span class="cp-ico"><svg><use href="#${cp.done?'i-check':'i-qrcode'}"/></svg></span>
      <span class="tx"><span class="t">${escapeHtml(cp.name)}</span><span class="s${cp.done?' done':''}">${cp.done ? 'Scanné · '+fmtDate(new Date(cp.scannedAt)) : 'Non scanné'}</span></span>
      ${!cp.done ? `<button class="btn btn-sm ${i===nextIdx?'btn-primary':'btn-ghost'}" data-scan-cp="${cp.id}">Scanner</button>` : ''}
    </div>`).join('');
  document.getElementById('round-checkpoints').querySelectorAll('[data-scan-cp]').forEach(btn => {
    btn.addEventListener('click', () => openQRScanOverlay(btn.dataset.scanCp));
  });
}
function openQRScanOverlay(cpId){
  const overlay = el(`<div class="qr-scan-overlay" id="qr-scan-overlay">
    <div class="qr-scan-frame"></div>
    <div class="qr-scan-label">Scan du point de contrôle…</div>
  </div>`);
  document.body.appendChild(overlay);
  setTimeout(() => {
    overlay.remove();
    const round = ensureRound();
    const cp = round.checkpoints.find(c=>c.id===cpId);
    if (cp && !cp.done){
      cp.done = true;
      cp.scannedAt = Date.now();
      toast('Point contrôlé', cp.name, 'good');
      if (window.WalluBus){
        WalluBus.publish('agent.checkpoint_scanned', {
          agentCode: AGENT.code, roundId: round.startedAt, checkpointId: cp.id, name: cp.name,
          lat: cp.lat, lng: cp.lng, scannedAt: cp.scannedAt,
        });
        const done = round.checkpoints.filter(c=>c.done).length;
        publishAgentPosition('patrol', cp, null, `${done}/${round.checkpoints.length} points`);
      }
      renderRound();
      if (round.checkpoints.every(c=>c.done)) toast('Ronde terminée', 'Tous les points ont été contrôlés', 'good');
    }
  }, 1100);
}
document.getElementById('btn-round-reset').addEventListener('click', () => {
  STATE.round = newRound();
  renderRound();
  toast('Nouvelle ronde démarrée');
});

/* ============================================================
   TAB: HISTORIQUE
   ============================================================ */
function renderHistory(){
  const list = document.getElementById('history-list');
  if (!STATE.history.length){ list.innerHTML = `<div class="empty-note">Aucune intervention pour l'instant.</div>`; return; }
  list.innerHTML = STATE.history.map(activityRowHTML).join('');
  list.querySelectorAll('[data-open-history]').forEach(r => r.addEventListener('click', () => openHistoryDetail(r.dataset.openHistory)));
}
function openHistoryDetail(id){
  const inc = STATE.history.find(i=>i.id===id);
  if (!inc) return;
  openSheet(`
    <div class="head"><h3>${escapeHtml(inc.type)}</h3><button class="icon-btn" id="sheet-close"><svg><use href="#i-x"/></svg></button></div>
    <div style="display:flex;align-items:center;gap:8px;margin-bottom:12px">
      <span class="pill ${SEV_PILL[inc.level]}">${SEV_LABEL[inc.level]}</span>
      ${inc.duress?'<span class="pill neutral"><svg style="width:10px;height:10px"><use href="#i-lock"/></svg>Contrainte</span>':''}
    </div>
    <div class="list-row"><span class="ico"><svg><use href="#i-pin"/></svg></span><span class="tx"><span class="t">${escapeHtml(inc.residence)} · ${escapeHtml(inc.unit)}</span><span class="s">${escapeHtml(inc.resident)} — ${escapeHtml(inc.phone)}</span></span></div>
    <div class="list-row"><span class="ico"><svg><use href="#i-clock"/></svg></span><span class="tx"><span class="t">${fmtDate(new Date(inc.createdAt))}</span><span class="s">Intervention de ${inc.etaMin} min · ${inc.distanceKm} km</span></span></div>
    <div class="list-row"><span class="ico"><svg><use href="#i-flag"/></svg></span><span class="tx"><span class="t">${escapeHtml(inc.outcome||'—')}</span><span class="s">${inc.notes?escapeHtml(inc.notes):'Aucune note'}</span></span></div>
    ${inc.photo?`<div class="field"><label>Photo</label><img src="${inc.photo}" alt="Photo de clôture" style="width:100%;border-radius:var(--radius-md);display:block"></div>`:''}
    ${inc.signature?`<div class="field"><label>Signature du résident</label><img src="${inc.signature}" alt="Signature du résident" style="width:100%;background:#fff;border:1px solid var(--border);border-radius:var(--radius-md);display:block"></div>`:''}
    <p class="hint" style="margin-top:10px">Réf. <span class="mono">${escapeHtml(inc.id)}</span></p>
  `);
  document.getElementById('sheet-close').addEventListener('click', closeSheet);
}

/* ============================================================
   TAB: PROFIL
   ============================================================ */
function renderProfile(){
  document.getElementById('prof-name').textContent = AGENT.name;
  document.getElementById('prof-code').textContent = `${AGENT.code}${AGENT.role ? ' · ' + AGENT.role : ''} · Sentinel Sécurité SN`;
  document.getElementById('prof-phone').textContent = AGENT.phone;
  document.getElementById('prof-zone').textContent = AGENT.zone;
  const vm = VEHICLE_META[AGENT.vehicle];
  document.getElementById('prof-vehicle').textContent = vm.label;
  document.getElementById('prof-vehicle-ico').querySelector('use').setAttribute('href', '#'+vm.icon);
  document.getElementById('prof-skills').innerHTML = AGENT.skills.map(s=>`<span class="chip"><svg><use href="#i-check"/></svg>${escapeHtml(s)}</span>`).join('');
}
document.querySelectorAll('[data-pref]').forEach(btn => btn.addEventListener('click', function(){
  const key = this.dataset.pref;
  STATE.prefs[key] = !STATE.prefs[key];
  this.classList.toggle('on', STATE.prefs[key]);
}));
document.getElementById('btn-faq').addEventListener('click', () => {
  openSheet(`
    <div class="head"><h3>Questions fréquentes</h3><button class="icon-btn" id="sheet-close"><svg><use href="#i-x"/></svg></button></div>
    <div class="sec-title" style="margin-top:0">Protocole de contrainte</div>
    <p style="font-size:12.5px;color:var(--text-muted);margin-bottom:12px">Un incident marqué « Contrainte » signifie que le résident a peut-être annulé son alerte sous la pression d'une tierce personne. Intervenez sans sirène ni gyrophare, sans annoncer votre venue, et évaluez la situation avant tout contact visible.</p>
    <div class="sec-title">Dispatch non répondu</div>
    <p style="font-size:12.5px;color:var(--text-muted);margin-bottom:12px">Si vous ne répondez pas dans les 18 secondes, le dispatch est automatiquement proposé à l'agent disponible suivant — comme pour une course non acceptée sur une app de VTC.</p>
    <div class="sec-title">Hors service</div>
    <p style="font-size:12.5px;color:var(--text-muted)">Passez « Hors service » dès que vous n'êtes plus en mesure d'intervenir (pause, fin de vacation) : aucun dispatch ne vous sera envoyé tant que vous ne repassez pas « Disponible ».</p>
  `);
  document.getElementById('sheet-close').addEventListener('click', closeSheet);
});
document.getElementById('btn-logout').addEventListener('click', () => {
  STATE.authed = false;
  STATE.service = 'available';
  showScreen('screen-phone');
  toast('Déconnecté');
});

/* ============================================================
   INIT
   ============================================================ */
initTheme();
showScreen('screen-phone');
if ('serviceWorker' in navigator){
  window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(()=>{}); });
}
