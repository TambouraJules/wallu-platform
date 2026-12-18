"use strict";
/* =========================================================================
   WALLU — Incident & Alert Engine · demo command center
   Self-contained data model + simulation. No network calls, no backend.
   ========================================================================= */

/* ---------------- utils ---------------- */
const rand = (a,b) => Math.random()*(b-a)+a;
const randi = (a,b) => Math.floor(rand(a,b+1));
const choice = (arr) => arr[randi(0,arr.length-1)];
const weighted = (pairs) => { // [[value,weight],...]
  const total = pairs.reduce((s,p)=>s+p[1],0);
  let r = rand(0,total);
  for (const [v,w] of pairs){ if (r<w) return v; r -= w; }
  return pairs[0][0];
};
const pad = (n) => String(n).padStart(2,'0');
const fmtClock = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const fmtHM = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const fmtElapsed = (ms) => {
  const s = Math.floor(ms/1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s/60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m/60);
  return `${h} h ${m%60} min`;
};
const fmtMMSS = (ms) => { const s=Math.max(0,Math.round(ms/1000)); return `${pad(Math.floor(s/60))}:${pad(s%60)}`; };
const uid = (p) => `${p}-${Math.floor(10000+Math.random()*89999)}`;
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function highlightMatch(text, term){
  const safe = escapeHtml(text);
  if (!term) return safe;
  const safeTerm = escapeHtml(term).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  return safe.replace(new RegExp(`(${safeTerm})`,'ig'), '<mark>$1</mark>');
}
const el = (html) => { const t=document.createElement('template'); t.innerHTML=html.trim(); return t.content.firstElementChild; };
const METERS_PER_UNIT = 2.35; // svg units -> meters, arbitrary but consistent
// This app owns the visual city (streets, résidence polygons) in x/y svg units, and
// converts to/from real lat/lng through ../shared/wallu-geo.js when present — the same
// module agent-app loads — so a position published by an agent lands in the right spot
// on this map. Falls back to the exact same constants/formulas standalone (see
// ARCHITECTURE-PROPOSAL.md), so nothing here changes when that shared module is absent.
const BASE_LAT = (window.WalluGeo && WalluGeo.BASE_LAT) || 14.7460;
const BASE_LNG = (window.WalluGeo && WalluGeo.BASE_LNG) || -17.5100;
function gpsFromXY(x,y){
  const g = window.WalluGeo ? WalluGeo.gpsFromXY(x,y) : { lat: BASE_LAT + (300-y)*0.000021, lng: BASE_LNG + (x-500)*0.000024 };
  return `${g.lat.toFixed(5)}, ${g.lng.toFixed(5)}`;
}
function xyFromGps(lat,lng){
  return window.WalluGeo ? WalluGeo.xyFromGps(lat,lng) : { x: 500 + (lng-BASE_LNG)/0.000024, y: 300 - (lat-BASE_LAT)/0.000021 };
}
// Same conversion as gpsFromXY() above, but returns the raw {lat,lng} object instead of a
// formatted string — used by the real-street Leaflet map to place markers/polygons, since
// every x/y point in this file (incidents, agents, résidence polygons) still lives in the
// original svg-unit grid; only how it's drawn changes.
function gpsFromXYRaw(x,y){
  return window.WalluGeo ? WalluGeo.gpsFromXY(x,y) : { lat: BASE_LAT + (300-y)*0.000021, lng: BASE_LNG + (x-500)*0.000024 };
}
function cssVar(name){ return getComputedStyle(document.body).getPropertyValue(name).trim(); }
function dist(a,b){ return Math.hypot(a.x-b.x, a.y-b.y) * METERS_PER_UNIT; }
function fmtMeters(m){ return m<1000 ? `${Math.round(m/10)*10} m` : `${(m/1000).toFixed(1)} km`; }

/* ---- closing-report integrity check ----
   When an agent closes an incident on the ground (agent-app's own closing-report
   screen — photo + resident signature), each capture carries a timestamp and a
   geolocation. This simulates that capture here (control-center has no live data
   link to agent-app — see project README) and compares it against the résidence's
   known coordinates, exactly what an admin platform of this kind would do to catch
   a report filed from somewhere other than the actual incident site. */
const INTEGRITY_THRESHOLD_M = 120; // beyond this, a capture point is flagged as inconsistent
function jitterPoint(base, meters){
  const angle = rand(0, Math.PI*2);
  const r = meters / METERS_PER_UNIT;
  return { x: base.x + Math.cos(angle)*r, y: base.y + Math.sin(angle)*r };
}
function captureClosingReport(inc){
  const now = Date.now();
  const anomalyChance = 0.16; // mirrors the low-probability demo paths used for the duress protocol elsewhere
  inc.reportPhotoAt = now + randi(2,9)*1000;
  inc.reportPhotoPos = jitterPoint(inc, Math.random()<anomalyChance ? rand(160,420) : rand(4,35));
  inc.reportSignatureAt = inc.reportPhotoAt + randi(15,60)*1000;
  inc.reportSignaturePos = jitterPoint(inc, Math.random()<anomalyChance ? rand(160,420) : rand(4,35));
  inc.reportClosedAt = inc.reportSignatureAt + randi(3,10)*1000;

  const distPhotoM = dist(inc.reportPhotoPos, inc);
  const distSigM = dist(inc.reportSignaturePos, inc);
  const reasons = [];
  if (distPhotoM > INTEGRITY_THRESHOLD_M) reasons.push(`Photo de clôture prise à ${fmtMeters(distPhotoM)} de la résidence`);
  if (distSigM > INTEGRITY_THRESHOLD_M) reasons.push(`Signature du résident recueillie à ${fmtMeters(distSigM)} de la résidence`);
  inc.integrity = { distPhotoM, distSigM, suspicious: reasons.length > 0, reasons };
  return inc.integrity;
}

/* ---------------- static world data ---------------- */
const RESIDENCES = [
  { id:'RES-ALM', name:'Résidence Almadies', quartier:'Almadies',
    poly:[[110,95],[365,70],[400,270],[300,320],[140,300]], cx:250, cy:210,
    buildings:[
      { id:'A', apts:[
        {unit:'A-101', resident:'Moussa Ndiaye', phone:'+221 77 512 34 09'},
        {unit:'A-203', resident:'Amadou Fall', phone:'+221 76 402 88 17'},
        {unit:'A-305', resident:'Fatou Sarr', phone:'+221 78 219 60 44'} ]},
      { id:'B', apts:[
        {unit:'B-102', resident:'Khadija Ba', phone:'+221 70 331 92 55'},
        {unit:'B-204', resident:'Ibrahima Diallo', phone:'+221 77 908 14 22'},
        {unit:'B-401', resident:'Aminata Cissé', phone:'+221 76 640 77 03'} ]},
    ] },
  { id:'RES-NGO', name:'Résidence Ngor', quartier:'Ngor',
    poly:[[560,60],[830,50],[860,220],[700,270],[580,210]], cx:715, cy:150,
    buildings:[
      { id:'A', apts:[
        {unit:'A-05', resident:'Ousmane Sy', phone:'+221 78 044 61 90'},
        {unit:'A-12', resident:'Bineta Faye', phone:'+221 77 226 39 81'},
        {unit:'A-18', resident:'Cheikh Guèye', phone:'+221 70 512 08 44'} ]},
      { id:'C', apts:[
        {unit:'C-07', resident:'Mariama Touré', phone:'+221 76 815 22 60'},
        {unit:'C-14', resident:'Lamine Sow', phone:'+221 77 390 45 12'},
        {unit:'C-22', resident:'Ndeye Coumba Diagne', phone:'+221 78 601 93 37'} ]},
    ] },
  { id:'RES-MER', name:'Résidence Mermoz', quartier:'Mermoz',
    poly:[[95,380],[330,350],[380,560],[210,610],[80,540]], cx:220, cy:470,
    buildings:[
      { id:'A', apts:[
        {unit:'A-3', resident:'Modou Diouf', phone:'+221 77 715 60 28'},
        {unit:'A-9', resident:'Rokhaya Mbaye', phone:'+221 76 208 91 47'},
        {unit:'A-15', resident:'Serigne Fall', phone:'+221 70 449 22 18'} ]},
      { id:'D', apts:[
        {unit:'D-2', resident:'Awa Kane', phone:'+221 78 133 76 05'},
        {unit:'D-11', resident:'Babacar Ndour', phone:'+221 77 664 09 91'},
        {unit:'D-19', resident:'Sokhna Lo', phone:'+221 76 927 14 63'} ]},
    ] },
  { id:'RES-FAN', name:'Résidence Fann', quartier:'Fann',
    poly:[[560,330],[830,310],[880,530],[660,590],[540,480]], cx:705, cy:440,
    buildings:[
      { id:'A', apts:[
        {unit:'A-101', resident:'Pape Abdoulaye Seck', phone:'+221 77 502 33 84'},
        {unit:'A-207', resident:'Astou Diakhaté', phone:'+221 76 371 55 20'},
        {unit:'A-312', resident:'Elhadji Niang', phone:'+221 78 088 47 91'} ]},
      { id:'B', apts:[
        {unit:'B-101', resident:'Marème Sagna', phone:'+221 70 216 60 39'},
        {unit:'B-208', resident:'Yankhoba Camara', phone:'+221 77 843 12 55'},
        {unit:'B-315', resident:'Adja Bousso', phone:'+221 76 590 24 71'} ]},
    ] },
];
function allApartments(){
  const out = [];
  for (const r of RESIDENCES) for (const b of r.buildings) for (const a of b.apts)
    out.push({ ...a, residence:r, buildingId:b.id });
  return out;
}
const APARTMENTS = allApartments();

// The tenant id this control-center instance operates as ("real" tenant in
// seedTenants() is TEN-1000 / Sentinel Sécurité SN) — used as the key under
// which the field-agent phone roster is published to shared/wallu-directory.js.
// agent-app carries the exact same literal so its login can look the roster
// up; there is no shared module for the constant itself, same loose-coupling
// as the rest of this cross-app link (see ARCHITECTURE-PROPOSAL.md).
const WALLU_TENANT_ID = 'sentinel-securite-sn';
const AGENT_ROLE_OPTIONS = ['Agent de sécurité','Chef d’équipe','Superviseur de secteur'];
const AGENT_SKILL_OPTIONS = ['Premiers secours','Intervention rapide','Médiation','K9'];
const AGENT_SEED = [
  ['SEC-001','Moustapha Diagne','moto',['Premiers secours','Intervention rapide'],'+221 77 512 34 08','Chef d’équipe'],
  ['SEC-002','Ndèye Fatou Diop','voiture',['Médiation','K9'],'+221 78 233 91 47','Agent de sécurité'],
  ['SEC-003','Abdou Karim Sène','pied',['Premiers secours'],'+221 76 044 61 90','Agent de sécurité'],
  ['SEC-004','Fatoumata Bâ','moto',['Intervention rapide','Médiation'],'+221 70 918 27 33','Agent de sécurité'],
  ['SEC-005','Malick Thiam','voiture',['K9','Intervention rapide'],'+221 77 305 88 12','Chef d’équipe'],
  ['SEC-006','Aissatou Dème','pied',['Premiers secours','Médiation'],'+221 78 662 40 59','Agent de sécurité'],
  ['SEC-007','Cheikh Tidiane Fall','moto',['Intervention rapide'],'+221 76 819 53 21','Agent de sécurité'],
  ['SEC-008','Coumba Ndoye','voiture',['Premiers secours','K9'],'+221 70 447 96 84','Superviseur de secteur'],
  ['SEC-009','Youssou Mbengue','pied',['Médiation'],'+221 77 258 70 16','Agent de sécurité'],
  ['SEC-010','Aida Sow','moto',['Intervention rapide','Premiers secours'],'+221 78 594 12 37','Agent de sécurité'],
  ['SEC-011','Ibrahima Ngom','voiture',['K9'],'+221 76 371 84 60','Agent de sécurité'],
  ['SEC-012','Sokhna Astou Diop','pied',['Premiers secours','Intervention rapide'],'+221 70 826 59 42','Agent de sécurité'],
];
const AGENTS = AGENT_SEED.map(([code,name,vehicle,skills,phone,role],i) => {
  const home = RESIDENCES[i % RESIDENCES.length];
  return {
    id: code, name, vehicle, skills, phone, role,
    x: home.cx + rand(-70,70), y: home.cy + rand(-60,60),
    homeZone: home.id,
    status: i===2 ? 'offline' : 'available', // agents start free; "busy" only ever comes from a real dispatch
    activeIncident: null,
    updatedAt: Date.now(),
  };
});
// Publishes the current fleet's {id,name,phone,role,vehicle,skills,homeZone}
// to shared/wallu-directory.js so agent-app's login can check a phone number
// against it — called once at load (below) and again after every add/edit/
// remove in the "Agents de sécurité" page, so the two apps never drift.
function syncAgentDirectory(){
  if (!window.WalluDirectory) return;
  WalluDirectory.setRoster(WALLU_TENANT_ID, AGENTS.map(a => ({
    id:a.id, name:a.name, phone:a.phone, role:a.role, vehicle:a.vehicle, skills:a.skills, homeZone:a.homeZone,
  })));
}
syncAgentDirectory();

/* ============================================================
   LIVE AGENT LINK — real positions/events received from agent-app over
   ../shared/wallu-bus.js (see ARCHITECTURE-PROPOSAL.md, "Palier 1"). This is
   deliberately kept separate from the AGENTS fleet simulated above: AGENTS
   is control-center's own independent incident/dispatch simulation (needed
   so this app still tells a full story with no other app open at all), while
   LIVE_AGENTS holds whatever real, external position an agent-app instance
   is actually reporting right now — drawn as its own distinctly styled
   marker + trail on the same map, never merged into the simulated fleet's
   own state, so neither engine fights the other for the same pixels.
   ============================================================ */
const LIVE_AGENTS = new Map(); // agentCode -> { name, x, y, activity, incidentId, updatedAt, trail:[{x,y}], round }
const LIVE_AGENT_TRAIL_MAX = 400;
const LIVE_EVENTS = []; // recent agent.* events for the "Agents en direct" feed, newest first
const LIVE_EVENTS_MAX = 30;
function pushLiveEvent(kind, text, meta){
  LIVE_EVENTS.unshift({ kind, text, meta: meta||{}, at: Date.now() });
  if (LIVE_EVENTS.length > LIVE_EVENTS_MAX) LIVE_EVENTS.length = LIVE_EVENTS_MAX;
  if (typeof renderLiveAgentsFeed === 'function') renderLiveAgentsFeed();
}
if (window.WalluBus){
  WalluBus.subscribe('agent.position', (p) => {
    const isNew = !LIVE_AGENTS.has(p.agentCode);
    const xy = xyFromGps(p.lat, p.lng);
    const entry = LIVE_AGENTS.get(p.agentCode) || { trail: [] };
    entry.name = p.name; entry.x = xy.x; entry.y = xy.y; entry.activity = p.activity;
    entry.incidentId = p.incidentId || null; entry.roundProgress = p.roundProgress || null;
    entry.updatedAt = Date.now();
    entry.trail.push({ x: xy.x, y: xy.y });
    if (entry.trail.length > LIVE_AGENT_TRAIL_MAX) entry.trail.shift();
    LIVE_AGENTS.set(p.agentCode, entry);
    if (isNew) pushLiveEvent('good', `${p.agentCode} (${p.name}) — connecté en direct depuis agent-app`);
    if (STATE.view === 'control:live') refreshLiveish();
  });
  WalluBus.subscribe('agent.checkpoint_scanned', (p) => {
    pushLiveEvent('info', `${p.agentCode} — point de contrôle scanné : ${p.name}`);
    logAudit(p.agentCode, 'a scanné le point de contrôle', p.name, 'i-check');
  });
  WalluBus.subscribe('agent.sos_triggered', (p) => {
    pushLiveEvent('crit', `${p.agentCode} — ALERTE SOS AGENT déclenchée`);
    logAudit(p.agentCode, 'a déclenché une alerte SOS agent', p.reason==='checkin' ? '(point de sécurité manqué)' : '(déclenchement manuel)', 'i-alert');
    toast('crit', 'SOS agent — ' + p.agentCode, p.reason==='checkin' ? 'Point de sécurité manqué sur le terrain' : 'Déclenchement manuel sur le terrain');
  });
  WalluBus.subscribe('agent.sos_canceled', (p) => {
    pushLiveEvent('good', `${p.agentCode} — alerte SOS agent annulée, agent en sécurité`);
    logAudit(p.agentCode, 'a annulé son alerte SOS', 'agent confirmé en sécurité', 'i-check');
  });
  WalluBus.subscribe('agent.report_closed', (p) => {
    pushLiveEvent(p.suspicious ? 'crit' : 'good',
      `${p.agentCode} — rapport de clôture reçu (${p.residence}) ${p.suspicious ? '— incohérence détectée' : '— cohérent'}`);
    logAudit(p.agentCode, 'a transmis un rapport de clôture pour', `${p.residence} · ${p.unit}`, 'i-clipboard');
    if (p.suspicious){
      logAudit('CONTRÔLE INTÉGRITÉ', 'a détecté une anomalie sur le rapport reçu de', p.agentCode, 'i-alert');
      toast('warn', 'Anomalie de clôture (agent-app)', `${p.agentCode} · ${p.residence} — vérification recommandée`);
    }
  });
}

const TYPES = {
  1: ['Problème médical léger','Personne bloquée à l’extérieur','Panne technique (portail/ascenseur)','Véhicule en panne','Demande d’accompagnement'],
  2: ['Intrusion suspectée','Personne suspecte signalée','Conflit de voisinage','Tentative d’effraction','Danger à proximité de la résidence'],
  3: ['Agression en cours','Départ de feu','Urgence médicale critique','Danger majeur / arme signalée'],
};
const SEV_LABEL = {1:'Assistance', 2:'Alerte sécurité', 3:'Urgence critique'};
const STATUS_LABEL = {
  CREATED:'Créé', DISPATCHED:'Envoyé', ACKNOWLEDGED:'Accepté', RESPONDING:'En route',
  ON_SITE:'Sur place', RESOLVED:'Résolu', CLOSED:'Clôturé', FALSE_ALARM:'Fausse alerte'
};
const STATUS_ORDER = ['CREATED','DISPATCHED','ACKNOWLEDGED','RESPONDING','ON_SITE','RESOLVED','CLOSED'];

/* ---------------- Platform Admin full-tenant-control seed data ----------------
   The Sentinel tenant (TEN-1000) is the one Control Center is scoped to, so its zones/
   team/settings are the SAME objects (not copies) as STATE.settings below — editing a
   member from Platform Admin's tenant page and from Control Center's own Paramètres page
   are the same action, always in sync, exactly like they would be against one real backend.
   Every other tenant gets its own independently generated (but structurally identical)
   sites/team/settings so a Platform Admin has full, real CRUD over any tenant on the
   platform — not just a read-only summary — matching how Stripe/Auth0/Salesforce-style
   admin consoles let platform staff fully manage a customer org from one screen. */
const FIRST_NAMES = ['Awa','Modou','Fatou','Ibrahima','Aminata','Cheikh','Mariama','Ousmane','Khadija','Babacar','Rokhaya','Serigne','Ndeye','Lamine','Astou','Elhadji','Marème','Yankhoba','Adja','Sokhna','Aissatou','Malick','Coumba','Youssou','Bineta','Mamadou','Aida','Pape','Ndèye','Alioune'];
const LAST_NAMES = ['Diop','Ndiaye','Fall','Sarr','Ba','Diallo','Cissé','Sy','Faye','Guèye','Touré','Sow','Diagne','Sène','Bâ','Thiam','Dème','Ngom','Mbengue','Diouf','Mbaye','Kane','Ndour','Lo','Camara','Bousso','Seck','Diakhaté','Niang','Sagna'];
function randomName(){ return `${choice(FIRST_NAMES)} ${choice(LAST_NAMES)}`; }
function randomPhone(){ return `+221 7${randi(0,8)} ${randi(100,999)} ${randi(10,99)} ${randi(10,99)}`; }
function slugify(s){ return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[^a-z0-9\s-]/g,'').trim().replace(/\s+/g,'-'); }
const SITE_NAME_WORDS = ['Baobab','Teranga','Sahel','Corniche','Diamniadio','Lac Rose','Fleuve','Étoile','Palmier','Horizon','Oasis','Jardins','Cocotiers','Filaos'];
const QUARTIERS = ['Plateau','Yoff','Ouakam','Sacré-Cœur','Point E','Liberté 6','Mermoz','Ngor','Fann','Almadies','Grand Yoff','HLM','Sicap Baobab','Parcelles Assainies'];
function genSite(){
  const buildingIds = ['A','B','C','D'];
  const buildingCount = randi(1,2);
  return {
    id: uid('SITE'), name: `Résidence ${choice(SITE_NAME_WORDS)}`, quartier: choice(QUARTIERS),
    radius: choice([250,300,350,400,500]), notify: choice(['security_residents','security_residents','security_only']),
    buildings: Array.from({length:buildingCount}, (_,bi) => ({
      id: buildingIds[bi],
      apts: Array.from({length:randi(2,4)}, () => { const resident=randomName(); return { unit:`${buildingIds[bi]}-${randi(1,4)}0${randi(1,9)}`, resident, phone:randomPhone() }; }),
    })),
  };
}
function genTeam(domain){
  return ['Tenant Owner','Security Manager','Dispatcher'].map(role => { const name = randomName(); return { name, role, email: `${slugify(name).replace(/-/g,'.')}@${domain}` }; });
}
function logTenantActivity(t, action, target, icon){
  t.activityLog.unshift({ ts: Date.now(), actor:'PLATFORM ADMIN', action, target, icon: icon||'i-list' });
  if (t.activityLog.length > 200) t.activityLog.length = 200;
}
function tenantResidentCount(t){ return t.siteRecords.reduce((s,site)=>s + site.buildings.reduce((s2,b)=>s2+b.apts.length,0), 0); }

const SENTINEL_TEAM = [
  { name:'Aïcha Diop', role:'Dispatcher', email:'aicha.diop@sentinel-securite.sn' },
  { name:'Moussa Diallo', role:'Security Manager', email:'moussa.diallo@sentinel-securite.sn' },
  { name:'Fatou Ndiaye', role:'Tenant Owner', email:'fatou.ndiaye@sentinel-securite.sn' },
];
const SENTINEL_ZONES = RESIDENCES.map((r,i) => ({ id:r.id, name:r.name, quartier:r.quartier, radius:[300,500,400,600][i], notify: i===0?'security_residents':i===3?'security_only':'security_residents', custom:false, buildings:r.buildings }));
const SENTINEL_SETTINGS = {
  orgName: 'Sentinel Sécurité SN',
  contactEmail: 'contact@sentinel-securite.sn',
  contactPhone: '+221 33 820 45 10',
  zones: SENTINEL_ZONES,
  channels: { push:true, sms:true, smsThreshold:8, voice:true },
  publicSafetyGateway: false,
  retainLocationAfterClose: false,
  team: SENTINEL_TEAM,
};

function seedTenants(){
  const names = [
    ['Sentinel Sécurité SN','BUSINESS','active',7,820,42],
    ['Teranga Protection','STARTER','active',1,74,4],
    ['Baobab Gardiennage','BUSINESS','active',9,740,38],
    ['Lion Sécurité Group','ENTERPRISE','active',34,28650,410],
    ['Dakar Safe Watch','STARTER','trial',1,58,2],
    ['Sahel Surveillance','ENTERPRISE','active',21,15200,260],
    ['Corniche Sécurité','BUSINESS','suspended',5,640,30],
  ];
  return names.map(([name,plan,status,sitesNominal,users,agents],i)=>{
    const id = `TEN-${1000+i}`;
    const real = i===0; // the tenant Control Center itself is currently operating as
    const siteRecords = real ? SENTINEL_ZONES : Array.from({length:Math.min(sitesNominal,8)}, genSite);
    return {
      id, name, plan, status, users, agents,
      get sites(){ return this.siteRecords.length; }, // always derived — never desyncs even when siteRecords is a shared reference (Sentinel) mutated from either surface
      siteRecords,
      team: real ? SENTINEL_TEAM : genTeam(`${slugify(name)}.sn`),
      settings: real ? SENTINEL_SETTINGS : {
        orgName: name, contactEmail: `contact@${slugify(name)}.sn`, contactPhone: randomPhone(),
        channels: { push:true, sms: Math.random()<0.7, smsThreshold:8, voice: Math.random()<0.5 },
        publicSafetyGateway: false, retainLocationAfterClose: false,
      },
      real,
      activityLog: [],
      createdAt: Date.now() - randi(30,900)*86400000,
    };
  });
}

/* ---------------- global state ---------------- */
const STATE = {
  workspace: 'control',
  view: 'control:live',
  incidents: [],        // active + resolved history, newest first
  zoneAlerts: [],        // mass broadcasts — see ALERTE DE ZONE below — {id, ts, scopeLabel, type, message, recipientCount}
  auditLog: [],         // {ts, actor, action, target, icon}
  notifications: [],    // notification-center feed — {id, kind, title, msg, at, read} — see toast()
  batteryTick: 0,
  responseTimes: [],    // ms, for avg-response KPI
  falseAlarms: 0,
  resolvedToday: 0,
  searchTerm: '',
  stormUntil: 0,         // Date.now() timestamp until which a "storm" burst is active — see triggerStorm()
  tenants: seedTenants(),
  activeTenantId: null,  // which tenant Platform Admin is currently drilled into — see renderTenantDetail()
  settings: SENTINEL_SETTINGS,
};

function logAudit(actor, action, target, icon){
  STATE.auditLog.unshift({ ts: Date.now(), actor, action, target, icon: icon||'i-list' });
  if (STATE.auditLog.length > 300) STATE.auditLog.length = 300;
  const el = document.getElementById('nav-count-incidents');
  if (el) el.textContent = STATE.incidents.filter(i=>!['CLOSED','RESOLVED','FALSE_ALARM'].includes(i.status)).length;
}

/* ---------------- incident + dispatch engine ---------------- */
const BASE_MAX_ACTIVE = 10;   // steady-state cap on simultaneous active incidents
const STORM_MAX_ACTIVE = 28;  // cap while a "storm" burst is running — this is how the demo
                               // reaches "des dizaines d'incidents au même moment" so the
                               // high-volume UI (individual map markers, list grouping/bulk
                               // actions) is actually exercised — see triggerStorm() near the
                               // heartbeat.
function currentMaxActive(){ return Date.now() < STATE.stormUntil ? STORM_MAX_ACTIVE : BASE_MAX_ACTIVE; }
const SURGE_THRESHOLD = 10; // above this many active incidents, the Incidents view surfaces a "pic d'activité" banner
function activeIncidents(){ return STATE.incidents.filter(i => !['CLOSED','FALSE_ALARM'].includes(i.status)); }

function spawnIncident(){
  if (activeIncidents().length >= currentMaxActive()) return;
  const level = weighted([[1,50],[2,35],[3,15]]);
  const type = choice(TYPES[level]);
  const apt = choice(APARTMENTS);
  const jitter = 26;
  const x = Math.min(Math.max(apt.residence.cx + rand(-jitter,jitter), 40), 960);
  const y = Math.min(Math.max(apt.residence.cy + rand(-jitter,jitter), 40), 600);
  const now = Date.now();
  const inc = {
    id: uid('INC-' + new Date().toISOString().slice(0,10).replace(/-/g,'')),
    level, type, status:'CREATED',
    residence: apt.residence.name, quartier: apt.residence.quartier, buildingId: apt.buildingId,
    unit: apt.unit, resident: apt.resident, phone: apt.phone,
    x, y, battery: randi(14,97),
    createdAt: now, updatedAt: now, nextAt: now + rand(600,1400),
    agentId: null, eta: null,
    timeline: [ { t: now, who:'resident', name: apt.resident, text: firstMessage(level,type) } ],
    // Mirrors the resident app's "code de détresse" protocol: a resident who is coerced can
    // cancel an alert with a decoy code that looks identical to a real cancellation but keeps
    // the incident live here, flagged for a discreet response — no siren, no gyrophare, no
    // announced approach, so as not to tip off whoever is standing over them.
    duress: level===3 && Math.random()<0.15,
    // Mirrors the resident app's low-connectivity fallback: without a data connection, an
    // alert arrives here as a plain SMS instead of the normal live-tracked channel — no
    // continuous GPS, no in-app acknowledgment loop, just the position known at send time.
    channel: Math.random()<0.12 ? 'sms' : 'app',
  };
  STATE.incidents.unshift(inc);
  logAudit(`USER-${apt.unit}`, `a créé l'incident`, inc.id, 'i-alert');
  // Only an Urgence critique is worth interrupting the operator for — Alerte
  // sécurité / Assistance still land in the notification center (bell badge),
  // just without popping a toast over whatever the operator is looking at.
  toast(inc.level===3?'crit':inc.level===2?'warn':'good',
    `${SEV_LABEL[level]} · ${inc.residence}`,
    `${inc.type} — ${inc.unit}`,
    { silent: inc.level !== 3 });
  refreshLiveish();
}
function firstMessage(level,type){
  if (level===3) return "Besoin d'aide immédiate, s'il vous plaît envoyez quelqu'un !";
  if (level===2) return `${type} — merci de vérifier rapidement.`;
  return `Bonjour, j'aurais besoin d'assistance : ${type.toLowerCase()}.`;
}

/* ============================================================
   ALERTE DE ZONE — diffusion façon Cell Broadcast / Wireless Emergency Alerts
   ============================================================
   Inspirée des systèmes d'alerte publique (Cell Broadcast / WEA, utilisés
   pour les alertes catastrophe naturelle en Europe et aux États-Unis) plutôt
   que du canal SMS/push individuel déjà utilisé pour le suivi d'incident :
   un message court est diffusé en une seule fois à toute une zone (une
   résidence ou l'ensemble du parc), sans liste d'abonnés ni file d'envoi
   par destinataire — exactement ce qui rend Cell Broadcast insensible à la
   congestion réseau lors d'un évènement de masse, contrairement à un SMS
   individuel. Volontairement minimal côté données : pas de suivi de
   livraison par destinataire (comme pour un vrai Cell Broadcast), un seul
   enregistrement par diffusion plutôt qu'un par résident touché. */
const ZONE_ALERT_TYPES = [
  { key:'info',  label:'Information',              kind:'good' },
  { key:'safety',label:'Consigne de sécurité',      kind:'warn' },
  { key:'hazard',label:'Alerte météo / catastrophe',kind:'crit' },
  { key:'evac',  label:'Évacuation',                kind:'crit' },
];
const ZONE_ALERT_MAX_LEN = 160; // longueur type d'un message Cell Broadcast / SMS

function zoneRecipientCount(scopeId){
  if (scopeId === 'ALL') return APARTMENTS.length;
  const res = RESIDENCES.find(r => r.id === scopeId);
  return res ? res.buildings.reduce((n,b)=>n+b.apts.length,0) : 0;
}

function openZoneAlertModal(){
  const typeOptions = ZONE_ALERT_TYPES.map(t=>`<option value="${t.key}">${escapeHtml(t.label)}</option>`).join('');
  const zoneOptions = `<option value="ALL">Toutes les résidences</option>` +
    RESIDENCES.map(r=>`<option value="${r.id}">${escapeHtml(r.name)} — ${escapeHtml(r.quartier)}</option>`).join('');
  openModal(`
    <div class="modal-head"><div><h3>Alerte de zone</h3><p>Diffusion instantanée à tous les résidents d'une zone — sans suivi individuel, comme une alerte publique (Cell Broadcast)</p></div>
      <button class="icon-btn" onclick="closeModal()"><svg class="icon"><use href="#i-x"/></svg></button></div>
    <div class="modal-body">
      <div class="field-row">
        <div class="field-group"><label class="label-sm">Zone</label>
          <select class="input" id="za-scope">${zoneOptions}</select>
        </div>
        <div class="field-group"><label class="label-sm">Type</label>
          <select class="input" id="za-type">${typeOptions}</select>
        </div>
      </div>
      <div class="field-group">
        <label class="label-sm">Message</label>
        <textarea class="input" id="za-message" rows="3" maxlength="${ZONE_ALERT_MAX_LEN}" placeholder="Ex. Fortes pluies annoncées ce soir — évitez les sous-sols et déplacements non essentiels."></textarea>
        <div class="hint" style="margin-top:4px;display:flex;justify-content:space-between"><span id="za-recipients"></span><span id="za-count">0/${ZONE_ALERT_MAX_LEN}</span></div>
      </div>
      <div class="duress-banner"><svg class="icon icon-sm"><use href="#i-broadcast"/></svg><span>Diffusion en une seule fois à toute la zone, sans file d'envoi individuelle ni accusé de réception par résident — à l'image d'un vrai Cell Broadcast, mais transmise ici par notification push (en priorité) puis par SMS de secours, voir le détail du parcours dans l'aperçu après diffusion.</span></div>
    </div>
    <div class="modal-foot"><button class="btn" onclick="closeModal()">Annuler</button><button class="btn btn-primary" id="za-submit"><svg class="icon icon-sm"><use href="#i-broadcast"/></svg>Diffuser</button></div>
  `);
  const scopeSel = document.getElementById('za-scope');
  const msgEl = document.getElementById('za-message');
  const updateRecipients = () => {
    document.getElementById('za-recipients').textContent = `${zoneRecipientCount(scopeSel.value)} destinataire(s) estimé(s)`;
  };
  const updateCount = () => {
    document.getElementById('za-count').textContent = `${msgEl.value.length}/${ZONE_ALERT_MAX_LEN}`;
  };
  scopeSel.addEventListener('change', updateRecipients);
  msgEl.addEventListener('input', updateCount);
  updateRecipients(); updateCount();
  document.getElementById('za-submit').addEventListener('click', () => {
    const scopeId = scopeSel.value;
    const typeKey = document.getElementById('za-type').value;
    const message = msgEl.value.trim();
    if (!message){ toast('warn','Message requis','Merci de rédiger le message à diffuser.'); return; }
    const type = ZONE_ALERT_TYPES.find(t=>t.key===typeKey);
    const scopeLabel = scopeId==='ALL' ? 'Toutes les résidences' : (RESIDENCES.find(r=>r.id===scopeId)||{}).name || scopeId;
    const alert = {
      id: uid('ZA'), ts: Date.now(), scopeId, scopeLabel, type: typeKey, typeLabel: type.label,
      message, recipientCount: zoneRecipientCount(scopeId), sentBy: 'Aïcha Diop',
    };
    STATE.zoneAlerts = STATE.zoneAlerts || [];
    STATE.zoneAlerts.unshift(alert);
    logAudit('Aïcha Diop', `a diffusé une alerte de zone (${type.label})`, scopeLabel, 'i-broadcast');
    closeModal();
    toast(type.kind, `Alerte de zone diffusée · ${scopeLabel}`, `${alert.recipientCount} résident(s) — ${message}`);
    openZoneAlertPreview(alert);
  });
}

function openZoneAlertPreview(alert){
  const type = ZONE_ALERT_TYPES.find(t=>t.key===alert.type) || ZONE_ALERT_TYPES[0];
  const bannerColor = type.kind==='crit' ? 'var(--crit)' : type.kind==='warn' ? 'var(--warn)' : 'var(--accent-500)';
  const critical = type.kind === 'crit';
  openModal(`
    <div class="modal-head"><div><h3>Aperçu — écran résident</h3><p>Ce que chaque résident de la zone verrait apparaître, et par quel chemin</p></div>
      <button class="icon-btn" onclick="closeModal()"><svg class="icon"><use href="#i-x"/></svg></button></div>
    <div class="modal-body">
      <div style="max-width:280px;margin:0 auto;background:#0B0D10;border-radius:22px;padding:10px;box-shadow:0 12px 30px rgba(0,0,0,.35)">
        <div style="background:${bannerColor};color:#fff;border-radius:14px;padding:14px;font-family:var(--font-body)">
          <div style="display:flex;align-items:center;gap:6px;font-size:11px;font-weight:700;opacity:.9;margin-bottom:6px"><svg class="icon icon-sm" style="width:14px;height:14px"><use href="#i-broadcast"/></svg>ALERTE — ${escapeHtml(alert.typeLabel.toUpperCase())}</div>
          <div style="font-size:13.5px;line-height:1.4">${escapeHtml(alert.message)}</div>
          <div style="font-size:10.5px;opacity:.8;margin-top:8px">Diffusé par Sentinel Sécurité SN · ${escapeHtml(alert.scopeLabel)}</div>
        </div>
      </div>

      <div style="margin-top:22px;padding-left:4px">
        <div style="display:flex;gap:12px">
          <div style="display:flex;flex-direction:column;align-items:center;flex:none">
            <div style="width:26px;height:26px;border-radius:50%;background:var(--accent-500);color:var(--accent-ink, #fff);display:flex;align-items:center;justify-content:center"><svg class="icon icon-sm"><use href="#i-bell"/></svg></div>
            <div style="width:1.5px;flex:1;background:var(--border);margin:3px 0"></div>
          </div>
          <div style="padding-bottom:18px">
            <div style="font-size:12.5px;font-weight:800">1 · Notification push ${critical ? '— son fort, plein écran' : ''}</div>
            <div class="hint" style="margin-top:2px">Immédiate, par Wi-Fi ou données mobiles — ne consomme et ne nécessite aucun crédit SMS.${critical ? ' Alerte « critique/évacuation » : bypass du mode silencieux (Critical Alerts iOS) et écran plein format (Android), pour ne pas pouvoir être ratée.' : ''}</div>
          </div>
        </div>
        <div style="display:flex;gap:12px">
          <div style="display:flex;flex-direction:column;align-items:center;flex:none">
            <div style="width:26px;height:26px;border-radius:50%;background:var(--bg-inset);color:var(--text-muted);display:flex;align-items:center;justify-content:center"><svg class="icon icon-sm"><use href="#i-message"/></svg></div>
          </div>
          <div>
            <div style="font-size:12.5px;font-weight:800">2 · SMS de secours</div>
            <div class="hint" style="margin-top:2px">Envoyé quelques secondes après, pour les résidents sans l'application ou sans Wi-Fi/données à ce moment précis — avec un délai et un coût que le push n'a pas.</div>
          </div>
        </div>
      </div>
      <p class="hint" style="margin-top:14px;padding-top:12px;border-top:1px solid var(--border)">Le push passe en premier délibérément : beaucoup de résidents au Sénégal sont connectés au Wi-Fi de leur domicile sans crédit SMS actif — le push les atteint malgré tout, le SMS seul les manquerait. Utile en particulier quand l'alerte part d'un incident chez un voisin (zone réglée sur « Sécurité + résidents proches ») : la vitesse de réception compte autant que la diffusion elle-même.</p>
    </div>
    <div class="modal-foot"><button class="btn btn-primary" onclick="closeModal()">Fermer</button></div>
  `);
}

function nearestAvailableAgent(inc){
  const candidates = AGENTS.filter(a => a.status === 'available');
  if (!candidates.length) return null;
  candidates.sort((a,b) => dist(a,inc) - dist(b,inc));
  return candidates[0];
}

function advanceIncident(inc){
  const now = Date.now();
  switch(inc.status){
    case 'CREATED': {
      const agent = nearestAvailableAgent(inc);
      if (!agent){ inc.nextAt = now + 2500; return; } // wait for an agent to free up
      inc.agentId = agent.id;
      agent.status = 'busy'; agent.activeIncident = inc.id; agent.updatedAt = now;
      inc.status = 'DISPATCHED'; inc.updatedAt = now;
      inc.eta = Math.round(dist(agent, inc) / 55); // seconds, arbitrary speed
      inc.nextAt = now + rand(2000,4500);
      logAudit('ALERT ENGINE', `a envoyé l'incident à`, `${agent.id} (${agent.name})`, 'i-radar');
      break;
    }
    case 'DISPATCHED': {
      const agent = AGENTS.find(a=>a.id===inc.agentId);
      if (!agent){ inc.status='CREATED'; inc.nextAt = now+500; return; }
      inc.status = 'ACKNOWLEDGED'; inc.updatedAt = now;
      inc.timeline.push({t:now, who:'agent', name:agent.name, text:"Bien reçu, je m'en occupe."});
      logAudit(agent.id, 'a accepté l’incident', inc.id, 'i-check');
      toast('good', `${agent.id} a accepté`, `ETA ${fmtMMSS(inc.eta*1000)} · ${inc.id}`, { silent:true });
      inc.nextAt = now + rand(900,1800);
      break;
    }
    case 'ACKNOWLEDGED': {
      inc.status = 'RESPONDING'; inc.updatedAt = now;
      inc.nextAt = now + Math.max(2500, inc.eta*1000);
      break;
    }
    case 'RESPONDING': {
      const agent = AGENTS.find(a=>a.id===inc.agentId);
      inc.status = 'ON_SITE'; inc.updatedAt = now;
      if (agent){ agent.x = inc.x; agent.y = inc.y; agent.updatedAt = now;
        inc.timeline.push({t:now, who:'agent', name:agent.name, text:'Arrivé sur place.'});
        logAudit(agent.id, 'est arrivé sur site pour', inc.id, 'i-pin');
      }
      STATE.responseTimes.push(now - inc.createdAt);
      inc.nextAt = now + rand(3000,6000);
      break;
    }
    case 'ON_SITE': {
      inc.status = 'RESOLVED'; inc.updatedAt = now;
      inc.timeline.push({t:now, who:'agent', name: AGENTS.find(a=>a.id===inc.agentId)?.name || 'Agent', text:'Situation sous contrôle, incident résolu.'});
      logAudit(inc.agentId||'AGENT', 'a résolu l’incident', inc.id, 'i-check');
      STATE.resolvedToday++;
      const integrity = captureClosingReport(inc);
      toast('good', 'Incident résolu', `${inc.id} · ${inc.residence}`, { silent:true });
      if (integrity.suspicious){
        logAudit('CONTRÔLE INTÉGRITÉ', 'a détecté une anomalie de clôture sur', inc.id, 'i-alert');
        toast('warn', 'Anomalie de clôture détectée', `${inc.id} · ${inc.residence} — vérification recommandée`);
      }
      inc.nextAt = now + rand(4000,7000);
      break;
    }
    case 'RESOLVED': {
      inc.status = 'CLOSED'; inc.updatedAt = now;
      const agent = AGENTS.find(a=>a.id===inc.agentId);
      if (agent){ agent.status='available'; agent.activeIncident=null; agent.updatedAt = now; }
      logAudit('SUPERVISOR', 'a clôturé l’incident', inc.id, 'i-lock');
      break;
    }
  }
}

/* ============================================================
   NOTIFICATION CENTER — replaces "a toast for every event"
   ============================================================
   Every call to toast() is cheap: it pushes a small plain object onto
   STATE.notifications (capped) and updates the bell badge — no DOM node,
   no animation, no reflow. A transient popup is only mounted for the
   rare events that actually deserve to interrupt the operator (a new
   Urgence critique, or direct feedback on something the user just
   clicked); pass {silent:true} to log an event into the notification
   feed without popping anything up. This mirrors how PagerDuty/Opsgenie
   route P1s to an immediate page while everything else lands quietly in
   a feed, and how GitHub/Linear keep a bell inbox instead of a wall of
   toasts. The dropdown itself is only ever rendered when opened; while
   open, a new event is appended with a single insertAdjacentHTML rather
   than a full innerHTML rebuild. */
const NOTIF_CAP = 60;
const NOTIF_ICON = {crit:'i-alert', warn:'i-alert', good:'i-check'};
function toast(kind, title, msg, opts){
  opts = opts || {};
  const n = { id: uid('NTF'), kind, title, msg, at: Date.now(), read:false };
  STATE.notifications.unshift(n);
  if (STATE.notifications.length > NOTIF_CAP) STATE.notifications.length = NOTIF_CAP;
  bumpBellBadge();
  const panel = document.getElementById('notif-panel');
  if (panel && panel.classList.contains('open')) prependNotifRow(n);
  else pulseBell();
  if (!opts.silent) showToastPopup(kind, title, msg);
  return n;
}
function showToastPopup(kind, title, msg){
  const stack = document.getElementById('toast-stack');
  const t = el(`<div class="toast ${kind}">
    <svg class="icon"><use href="#${NOTIF_ICON[kind]}"/></svg>
    <div><div class="ttl">${escapeHtml(title)}</div><div class="msg">${escapeHtml(msg)}</div></div>
  </div>`);
  stack.appendChild(t);
  setTimeout(()=>{ t.classList.add('leaving'); setTimeout(()=>t.remove(), 220); }, 5200);
  while (stack.children.length > 4) stack.removeChild(stack.firstChild);
}
function bumpBellBadge(){
  const count = STATE.notifications.filter(n=>!n.read).length;
  const b = document.getElementById('bell-count');
  b.style.display = count ? 'flex' : 'none';
  b.textContent = count > 9 ? '9+' : count;
}
function pulseBell(){
  const btn = document.getElementById('bell-btn');
  btn.classList.remove('pulse'); void btn.offsetWidth; btn.classList.add('pulse');
}
function timeAgoShort(ts){
  const s = Math.max(0, Math.round((Date.now()-ts)/1000));
  if (s < 45) return 'à l’instant';
  if (s < 3600) return `il y a ${Math.floor(s/60)} min`;
  if (s < 86400) return `il y a ${Math.floor(s/3600)} h`;
  return `il y a ${Math.floor(s/86400)} j`;
}
function notifRowHTML(n){
  return `<div class="notif-row ${n.kind} ${n.read?'':'unread'}" data-notif="${n.id}">
    <span class="ic"><svg><use href="#${NOTIF_ICON[n.kind]||'i-bell'}"/></svg></span>
    <div class="body">
      <div class="ttl">${escapeHtml(n.title)}</div>
      <div class="msg">${escapeHtml(n.msg)}</div>
      <div class="time">${timeAgoShort(n.at)}</div>
    </div>
  </div>`;
}
function renderNotifPanel(){
  const list = document.getElementById('notif-list');
  list.innerHTML = STATE.notifications.length
    ? STATE.notifications.map(notifRowHTML).join('')
    : `<div class="notif-empty">Aucune notification pour le moment.</div>`;
}
function prependNotifRow(n){
  const list = document.getElementById('notif-list');
  const empty = list.querySelector('.notif-empty');
  if (empty) empty.remove();
  list.insertAdjacentHTML('afterbegin', notifRowHTML(n));
  while (list.children.length > NOTIF_CAP) list.removeChild(list.lastChild);
}

function tickAgentsMovement(){
  const now = Date.now();
  for (const inc of activeIncidents()){
    if (inc.status === 'RESPONDING' && inc.agentId){
      const agent = AGENTS.find(a=>a.id===inc.agentId);
      if (agent){
        const total = Math.max(1, inc.nextAt - inc.updatedAt);
        const prog = Math.min(1, (now - inc.updatedAt) / total);
        // stored start position on first tick of RESPONDING
        if (agent._respStartX === undefined || agent._respIncId !== inc.id){
          agent._respStartX = agent.x; agent._respStartY = agent.y; agent._respIncId = inc.id;
        }
        agent.x = agent._respStartX + (inc.x - agent._respStartX) * prog;
        agent.y = agent._respStartY + (inc.y - agent._respStartY) * prog;
      }
    }
  }
}

/* ============================================================
   MAP RENDERING (custom stylized SVG — no external tiles)
   ============================================================ */
function mapStreets(){
  return `
    <path class="street" d="M0 340 C 260 330, 420 300, 500 320 S 780 340, 1000 300"/>
    <path class="street" d="M470 0 C 460 150, 500 260, 500 320 S 540 480, 560 640"/>
    <path class="street minor" d="M0 500 C 150 470, 250 480, 380 520"/>
    <path class="street minor" d="M620 40 C 700 90, 760 150, 800 220"/>
    <path class="street minor" d="M600 480 C 700 500, 800 490, 900 460"/>
  `;
}
function mapGrid(){
  let s = '';
  for (let x=0;x<=1000;x+=50) s += `<line class="grid-line" x1="${x}" y1="0" x2="${x}" y2="640"/>`;
  for (let y=0;y<=640;y+=50) s += `<line class="grid-line" x1="0" y1="${y}" x2="1000" y2="${y}"/>`;
  return s;
}
function mapZones(){
  return RESIDENCES.map(r => `
    <polygon class="zone-poly" points="${r.poly.map(p=>p.join(',')).join(' ')}"/>
    <text class="zone-label" x="${r.cx}" y="${r.poly[0][1]-8}" text-anchor="middle">${escapeHtml(r.name)}</text>
  `).join('');
}
function agentMarker(a){
  const busy = a.status==='busy' || a.status==='emergency';
  const cls = a.status==='offline' ? 'offline' : (busy ? 'busy':'');
  return `<g class="marker-agent ${cls}" style="transform:translate(${a.x}px,${a.y}px)" data-agent="${a.id}">
    <circle class="ring" r="13"/>
    <circle class="body" r="6.5"/>
    <text x="0" y="-16" text-anchor="middle" class="zone-label" style="fill:var(--text-muted)">${a.id}</text>
  </g>`;
}
function liveAgentTrail(entry){
  if (entry.trail.length < 2) return '';
  const pts = entry.trail.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  return `<polyline class="live-agent-trail" points="${pts}"/>`;
}
function liveAgentMarker(code, entry){
  const stale = Date.now() - entry.updatedAt > 20000; // no ping in 20s — likely closed agent-app
  return `<g class="marker-live-agent ${stale?'stale':''}" style="transform:translate(${entry.x}px,${entry.y}px)" data-live-agent="${code}">
    <circle class="pulse" r="14"/>
    <circle class="ring" r="9"/>
    <circle class="body" r="5"/>
    <text x="0" y="-18" text-anchor="middle" class="zone-label live-agent-label">${escapeHtml(entry.name||code)} · en direct</text>
  </g>`;
}
function incidentMarker(inc, tracked, trackIndex){
  const flashing = flashTarget === inc.id && Date.now() < flashExpiresAt;
  return `<g class="marker-incident s${inc.level} ${tracked?'selected':''} ${flashing?'flash':''} ${inc.duress?'duress':''}" style="transform:translate(${inc.x}px,${inc.y}px)" data-incident="${inc.id}">
    <circle class="ping" r="9"/>
    <circle class="core" r="9"/>
    ${inc.duress ? `<circle class="marker-duress-dot" cx="-9" cy="9" r="3.5"/>` : ''}
    ${tracked ? `<circle class="marker-badge-bg" cx="11" cy="-11" r="7"/><text class="marker-badge" x="11" y="-8" text-anchor="middle">${trackIndex}</text>` : ''}
  </g>`;
}

/* ---------------- incident ↔ nearest/assigned agent live link ----------------
   Every incident is monitored individually on the map — no grouping/clustering: each
   resident/client that triggers an alert gets its own permanent, visible marker, however
   many are active at once (a busy "storm" burst included). To make the nearest-agent
   relationship visible in real time (not just implied by the dispatch engine), a thin dashed
   line connects each active incident to the agent that matters to it right now: once
   dispatched, that's the assigned agent (inc.agentId, moving live as they respond); before
   dispatch, it's whichever available agent is currently closest, so the operator can see who
   is about to be sent before the dispatch engine actually assigns them. */
function relevantAgentFor(inc){
  if (inc.agentId) return AGENTS.find(a => a.id === inc.agentId) || null;
  return nearestAvailableAgent(inc);
}
function agentLinkLine(inc){
  const agent = relevantAgentFor(inc);
  if (!agent) return '';
  return `<line class="agent-link s${inc.level} ${inc.agentId?'':'pending'}" x1="${inc.x}" y1="${inc.y}" x2="${agent.x}" y2="${agent.y}"/>`;
}
function renderMapSVG(containerId, opts){
  opts = opts || {};
  const context = opts.context || 'card'; // 'card' (inline dashboard) | 'popup' (agrandie)
  const wrap = document.getElementById(containerId);
  if (!wrap) return;
  const incs = activeIncidents();
  const isFs = document.fullscreenElement === wrap;
  wrap.innerHTML = `
    <svg class="map-svg" viewBox="0 0 1000 640" preserveAspectRatio="xMidYMid meet">
      <g>${mapGrid()}</g>
      <g>${mapStreets()}</g>
      <g>${mapZones()}</g>
      <g>${incs.map(agentLinkLine).join('')}</g>
      <g>${[...LIVE_AGENTS.values()].map(liveAgentTrail).join('')}</g>
      <g>${AGENTS.filter(a=>a.status!=='offline'||opts.showOffline).map(agentMarker).join('')}</g>
      <g>${incs.map(i => incidentMarker(i, isPanelOpen(i.id), panelIndex(i.id))).join('')}</g>
      <g>${[...LIVE_AGENTS.entries()].map(([code,entry]) => liveAgentMarker(code,entry)).join('')}</g>
    </svg>
    <div class="map-badge">
      <span class="status-pill"><span class="status-dot on"></span>${incs.length} incident${incs.length>1?'s':''} actif${incs.length>1?'s':''}</span>
    </div>
    <div class="map-toolbar">
      <button title="Recentrer" data-map-action="recenter"><svg class="icon icon-sm"><use href="#i-refresh"/></svg></button>
      ${context==='card' ? `<button title="Agrandir" data-map-action="expand"><svg class="icon icon-sm"><use href="#i-expand"/></svg></button>` : ''}
      <button title="${isFs ? 'Quitter le plein écran' : 'Plein écran'}" data-map-action="fullscreen"><svg class="icon icon-sm"><use href="#${isFs?'i-minimize':'i-maximize'}"/></svg></button>
    </div>
    <div class="map-legend">
      <div class="row"><span class="sw" style="background:var(--crit)"></span>Urgence critique</div>
      <div class="row"><span class="sw" style="background:var(--warn)"></span>Alerte sécurité</div>
      <div class="row"><span class="sw" style="background:var(--assist)"></span>Assistance</div>
      <div class="row"><span class="sw" style="background:var(--accent-500)"></span>Agent disponible</div>
      ${LIVE_AGENTS.size ? `<div class="row"><span class="sw" style="background:var(--live-agent, #2E7DD6)"></span>Agent en direct (agent-app)</div>` : ''}
    </div>
  `;
  wrap.querySelectorAll('[data-incident]').forEach(node => {
    node.addEventListener('click', () => openIncidentPanel(node.dataset.incident));
  });
  wrap.querySelector('[data-map-action="recenter"]').addEventListener('click', () => { renderMapSVG(containerId, opts); toast('good','Carte recentrée','Vue synchronisée sur les résidences actives'); });
  const expandBtn = wrap.querySelector('[data-map-action="expand"]');
  if (expandBtn) expandBtn.addEventListener('click', openMapPopup);
  wrap.querySelector('[data-map-action="fullscreen"]').addEventListener('click', () => toggleMapFullscreen(wrap));
}

/* ============================================================
   MAP RENDERING — real streets (Leaflet/OpenStreetMap)
   ------------------------------------------------------------
   The map above (renderMapSVG) was a fully custom, hand-drawn schematic
   city — no real streets, just résidence shapes on a grid. Now that
   agent-app plots agents on real OpenStreetMap tiles, and both apps agree
   on the same GPS frame (../shared/wallu-geo.js), the live map here does
   the same: real streets and place names, with familiar pan/zoom, which
   reads far more intuitively than an abstract shape-based map.
   Nothing about the underlying simulation changes — incidents/agents still
   live in x/y svg units exactly as before (dispatch logic, distances,
   geofencing polygons, all untouched). Only the drawing layer is new:
   every x/y point is converted to lat/lng via gpsFromXYRaw() before being
   handed to Leaflet. renderMap() is the single entry point every caller
   uses; it prefers this real map and falls back automatically to the
   schematic renderMapSVG() above if Leaflet or its tiles can't load
   (offline, blocked network, very old browser) — the same graceful-
   degradation pattern used throughout this project (see agent-app's own
   map, or how both apps behave with ../shared/ unavailable). */
let mapLibUnavailable = false; // sticky — once Leaflet fails once, stop retrying it this session
const mapInstances = {}; // containerId -> { wrap, map, layers, zoneBounds }

function destroyMapInstance(containerId){
  const inst = mapInstances[containerId];
  if (inst){ try{ inst.map.remove(); }catch(e){} delete mapInstances[containerId]; }
}
function renderMap(containerId, opts){
  opts = opts || {};
  if (!mapLibUnavailable && typeof L !== 'undefined'){
    try{ renderMapLeaflet(containerId, opts); return; }
    catch(e){
      console.warn('Wallu Control Center: carte en direct indisponible, repli sur la carte schématique.', e);
      mapLibUnavailable = true;
      destroyMapInstance(containerId);
    }
  }
  renderMapSVG(containerId, opts);
}
function mapToolbarHTML(wrap, opts){
  const isFs = document.fullscreenElement === wrap;
  return `
    <button title="Recentrer" data-map-action="recenter"><svg class="icon icon-sm"><use href="#i-refresh"/></svg></button>
    ${opts.context==='card' ? `<button title="Agrandir" data-map-action="expand"><svg class="icon icon-sm"><use href="#i-expand"/></svg></button>` : ''}
    <button title="${isFs ? 'Quitter le plein écran' : 'Plein écran'}" data-map-action="fullscreen"><svg class="icon icon-sm"><use href="#${isFs?'i-minimize':'i-maximize'}"/></svg></button>
  `;
}
function mapLegendHTML(){
  return `
    <div class="row"><span class="sw" style="background:var(--crit)"></span>Urgence critique</div>
    <div class="row"><span class="sw" style="background:var(--warn)"></span>Alerte sécurité</div>
    <div class="row"><span class="sw" style="background:var(--assist)"></span>Assistance</div>
    <div class="row"><span class="sw" style="background:var(--accent-500)"></span>Agent disponible</div>
    ${LIVE_AGENTS.size ? `<div class="row"><span class="sw" style="background:var(--live-agent, #2E7DD6)"></span>Agent en direct (agent-app)</div>` : ''}
  `;
}
function ensureLeafletMap(containerId, opts){
  const wrap = document.getElementById(containerId);
  if (!wrap) return null;
  let inst = mapInstances[containerId];
  if (inst && inst.wrap === wrap) return inst; // same DOM node as last time — reuse (keeps zoom/pan)
  if (inst) destroyMapInstance(containerId); // stale node (view was re-rendered) — rebuild

  wrap.innerHTML = `
    <div class="leaflet-map-el"></div>
    <div class="map-badge"><span class="status-pill"><span class="status-dot on"></span><span data-badge-count></span></span></div>
    <div class="map-toolbar" data-map-toolbar>${mapToolbarHTML(wrap, opts)}</div>
    <div class="map-legend" data-map-legend>${mapLegendHTML()}</div>
  `;
  const mapEl = wrap.querySelector('.leaflet-map-el');
  const map = L.map(mapEl, { zoomControl:false, attributionControl:true }).setView([BASE_LAT, BASE_LNG], 14);
  L.control.zoom({ position:'bottomright' }).addTo(map);
  // Esri's free World Street Map basemap — no API key required, unlike the
  // raw OpenStreetMap tile server (which blocks embedded/app traffic beyond
  // very light use — it did, mid-project) or CARTO's raster basemaps (which
  // now require an account/key). Esri's tile URL is z/y/x, not the usual
  // z/x/y — note the swapped {y}/{x} below.
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}', {
    attribution: 'Tiles &copy; Esri — Source: Esri, DeLorme, NAVTEQ',
    maxZoom: 19,
  }).addTo(map);

  const layers = {
    zones: L.layerGroup().addTo(map),
    links: L.layerGroup().addTo(map),
    trails: L.layerGroup().addTo(map),
    agents: L.layerGroup().addTo(map),
    incidents: L.layerGroup().addTo(map),
    live: L.layerGroup().addTo(map),
  };

  // Résidence polygons/labels are static (never move) — drawn once at build time.
  const zoneBounds = [];
  RESIDENCES.forEach(r => {
    const latlngs = r.poly.map(([x,y]) => { const g = gpsFromXYRaw(x,y); zoneBounds.push([g.lat,g.lng]); return [g.lat,g.lng]; });
    L.polygon(latlngs, {
      interactive:false,
      color: cssVar('--map-zone-line') || '#8fae9c', weight:1.4, dashArray:'3 3',
      fillColor: cssVar('--map-zone-fill') || '#c8ddce', fillOpacity:1,
    }).addTo(layers.zones);
    const c = gpsFromXYRaw(r.cx, r.cy);
    L.marker([c.lat, c.lng], {
      icon: L.divIcon({ className:'', html:`<div class="lc-zone-label">${escapeHtml(r.name)}</div>`, iconSize:[0,0] }),
      interactive:false, keyboard:false,
    }).addTo(layers.zones);
  });
  if (zoneBounds.length) map.fitBounds(zoneBounds, { padding:[24,24] });

  inst = { wrap, map, layers, zoneBounds, agentMarkers: new Map(), incidentMarkers: new Map(), liveMarkers: new Map() };
  mapInstances[containerId] = inst;

  wrap.querySelector('[data-map-action="recenter"]').addEventListener('click', () => {
    if (zoneBounds.length) map.fitBounds(zoneBounds, { padding:[24,24] });
    toast('good','Carte recentrée','Vue synchronisée sur les résidences actives');
  });
  const expandBtn = wrap.querySelector('[data-map-action="expand"]');
  if (expandBtn) expandBtn.addEventListener('click', openMapPopup);
  wrap.querySelector('[data-map-action="fullscreen"]').addEventListener('click', () => toggleMapFullscreen(wrap));

  return inst;
}
function leafletIncidentIcon(inc, tracked, trackIndex){
  const flashing = flashTarget === inc.id && Date.now() < flashExpiresAt;
  return L.divIcon({
    className:'',
    html:`<div class="lc-marker s${inc.level} ${tracked?'selected':''} ${flashing?'flash':''} ${inc.duress?'duress':''}" data-incident="${inc.id}">
      <div class="ping"></div><div class="core"></div>
      ${inc.duress ? `<div class="duress-dot"></div>` : ''}
      ${tracked ? `<div class="badge">${trackIndex}</div>` : ''}
    </div>`,
    iconSize:[9,9], iconAnchor:[4.5,4.5],
  });
}
function leafletAgentIcon(a){
  const busy = a.status==='busy' || a.status==='emergency';
  const cls = a.status==='offline' ? 'offline' : (busy ? 'busy':'');
  return L.divIcon({
    className:'',
    html:`<div class="lc-agent ${cls}" data-agent="${a.id}"><div class="ring"></div><div class="body"></div><div class="label">${escapeHtml(a.id)}</div></div>`,
    iconSize:[13,13], iconAnchor:[6.5,6.5],
  });
}
function leafletLiveAgentIcon(code, entry){
  const stale = Date.now() - entry.updatedAt > 20000;
  return L.divIcon({
    className:'',
    html:`<div class="lc-live ${stale?'stale':''}" data-live-agent="${code}"><div class="pulse"></div><div class="ring"></div><div class="body"></div><div class="label">${escapeHtml(entry.name||code)} · en direct</div></div>`,
    iconSize:[10,10], iconAnchor:[5,5],
  });
}
// Tooltip content is passed to Leaflet as a FUNCTION rather than a fixed
// string, so it's only evaluated the moment the tooltip actually opens
// (mouseover) — reading live values (elapsed time, last-updated) straight
// off the still-mutating inc/agent/entry object instead of freezing them
// at marker-creation time.
function tooltipHtmlIncident(inc){
  return `<div class="lc-tip">
    <div class="tip-head"><span class="sev sev-${inc.level}">${escapeHtml(SEV_LABEL[inc.level])}</span><span class="status-pill"><span class="status-dot ${statusDotClass(inc.status)}"></span>${escapeHtml(STATUS_LABEL[inc.status])}</span></div>
    <div class="tip-title">${escapeHtml(inc.type)}</div>
    <div class="tip-row">${escapeHtml(inc.residence)} · ${escapeHtml(inc.unit)}</div>
    <div class="tip-row muted">${inc.id} · il y a ${fmtElapsed(Date.now()-inc.createdAt)}</div>
  </div>`;
}
function tooltipHtmlAgent(a){
  return `<div class="lc-tip">
    <div class="tip-title">${escapeHtml(a.name)}</div>
    <div class="tip-row muted">${a.id}${a.role ? ' · ' + escapeHtml(a.role) : ''}${a.vehicle ? ' · ' + escapeHtml(a.vehicle) : ''}</div>
    ${a.phone ? `<div class="tip-row mono">${escapeHtml(a.phone)}</div>` : ''}
    <div class="tip-row"><span class="status-pill"><span class="status-dot ${STATUS_DOT[a.status]}"></span>${escapeHtml(STATUS_TEXT[a.status])}</span></div>
  </div>`;
}
function tooltipHtmlLiveAgent(code, entry){
  const stale = Date.now() - entry.updatedAt > 20000;
  const activityLabel = { idle:'Disponible', patrol:'En ronde', responding:'En intervention', on_site:'Sur place' }[entry.activity] || entry.activity;
  return `<div class="lc-tip">
    <div class="tip-title">${escapeHtml(entry.name||code)} <span class="mono">${escapeHtml(code)}</span></div>
    <div class="tip-row">${escapeHtml(activityLabel)}${entry.roundProgress ? ' · ' + escapeHtml(entry.roundProgress) : ''}</div>
    <div class="tip-row muted">${stale ? 'Hors ligne — aucune position récente' : 'Mis à jour ' + fmtElapsed(Date.now()-entry.updatedAt) + ' plus tôt'} · agent-app en direct</div>
  </div>`;
}
// Adds/updates/removes the markers of one keyed layer without ever touching
// the DOM node of an item whose visual state hasn't changed: setLatLng()
// repositions an existing marker in place (no element recreation, so any
// CSS animation on it keeps running undisturbed), and setIcon() only runs
// when `sig` actually differs from last time. Without this, every tick
// would clear+recreate every marker from scratch — restarting pulse
// animations each second and, worse, occasionally pulling a marker out
// from under a click in progress.
function syncMarkerLayer(store, layer, items, keyOf, posOf, sigOf, iconOf, onCreate, interactive){
  const seen = new Set();
  items.forEach(item => {
    const key = keyOf(item);
    seen.add(key);
    const pos = posOf(item);
    const sig = sigOf(item);
    let m = store.get(key);
    if (!m){
      m = L.marker([pos.lat, pos.lng], { icon: iconOf(item), interactive: !!interactive }).addTo(layer);
      m._sig = sig;
      if (onCreate) onCreate(m, item);
      store.set(key, m);
    } else {
      m.setLatLng([pos.lat, pos.lng]);
      if (m._sig !== sig){ m.setIcon(iconOf(item)); m._sig = sig; }
    }
  });
  for (const [key, m] of store){
    if (!seen.has(key)){ layer.removeLayer(m); store.delete(key); }
  }
}
function renderMapLeaflet(containerId, opts){
  const inst = ensureLeafletMap(containerId, opts);
  if (!inst) return;
  const { layers, wrap } = inst;
  const incs = activeIncidents();

  // chrome: cheap, targeted DOM updates that never touch the map element itself
  const badgeCount = wrap.querySelector('[data-badge-count]');
  if (badgeCount) badgeCount.textContent = `${incs.length} incident${incs.length>1?'s':''} actif${incs.length>1?'s':''}`;
  const legend = wrap.querySelector('[data-map-legend]');
  if (legend) legend.innerHTML = mapLegendHTML();
  const fsBtn = wrap.querySelector('[data-map-action="fullscreen"]');
  if (fsBtn){
    const isFs = document.fullscreenElement === wrap;
    fsBtn.title = isFs ? 'Quitter le plein écran' : 'Plein écran';
    fsBtn.innerHTML = `<svg class="icon icon-sm"><use href="#${isFs?'i-minimize':'i-maximize'}"/></svg>`;
  }

  // data layers: cleared and rebuilt every call — at most a few dozen markers, cheap
  layers.links.clearLayers();
  incs.forEach(inc => {
    const agent = relevantAgentFor(inc);
    if (!agent) return;
    const a = gpsFromXYRaw(inc.x, inc.y), b = gpsFromXYRaw(agent.x, agent.y);
    L.polyline([[a.lat,a.lng],[b.lat,b.lng]], {
      interactive:false,
      color: cssVar(`--${inc.level===3?'crit':inc.level===2?'warn':'assist'}`),
      weight:1.4, dashArray: inc.agentId ? '3 4' : '1.5 5', opacity: inc.agentId ? .5 : .32,
    }).addTo(layers.links);
  });

  layers.trails.clearLayers();
  for (const entry of LIVE_AGENTS.values()){
    if (entry.trail.length < 2) continue;
    L.polyline(entry.trail.map(p => { const g = gpsFromXYRaw(p.x,p.y); return [g.lat,g.lng]; }), {
      interactive:false,
      color: cssVar('--live-agent') || '#2E7DD6', weight:2.2, opacity:.55, lineCap:'round', lineJoin:'round',
    }).addTo(layers.trails);
  }

  syncMarkerLayer(
    inst.agentMarkers, layers.agents,
    AGENTS.filter(a=>a.status!=='offline'||opts.showOffline),
    a => a.id, a => gpsFromXYRaw(a.x,a.y), a => a.status,
    a => leafletAgentIcon(a),
    // interactive:true (below) so hovering fires mouseover for the tooltip —
    // the marker still isn't clickable (no click handler bound) and CSS
    // keeps its cursor at "default" so it never *looks* clickable either.
    (m, a) => m.bindTooltip(() => tooltipHtmlAgent(a), { direction:'top', offset:[0,-8], opacity:0.97, className:'lc-tooltip' }),
    true,
  );

  syncMarkerLayer(
    inst.incidentMarkers, layers.incidents, incs,
    inc => inc.id, inc => gpsFromXYRaw(inc.x,inc.y),
    inc => {
      const flashing = flashTarget === inc.id && Date.now() < flashExpiresAt;
      return `${inc.level}|${isPanelOpen(inc.id)}|${panelIndex(inc.id)}|${flashing}|${inc.duress}`;
    },
    inc => leafletIncidentIcon(inc, isPanelOpen(inc.id), panelIndex(inc.id)),
    (m, inc) => {
      m.on('click', () => openIncidentPanel(inc.id));
      m.bindTooltip(() => tooltipHtmlIncident(inc), { direction:'top', offset:[0,-6], opacity:0.97, className:'lc-tooltip' });
    },
    true,
  );

  syncMarkerLayer(
    inst.liveMarkers, layers.live, [...LIVE_AGENTS.entries()],
    ([code]) => code, ([,entry]) => gpsFromXYRaw(entry.x,entry.y),
    ([,entry]) => `${entry.name}|${entry.activity}|${Date.now()-entry.updatedAt>20000}`,
    ([code,entry]) => leafletLiveAgentIcon(code,entry),
    (m, [code,entry]) => m.bindTooltip(() => tooltipHtmlLiveAgent(code, entry), { direction:'top', offset:[0,-8], opacity:0.97, className:'lc-tooltip' }),
    true,
  );
}

/* ---------------- map popup (agrandir) + true fullscreen ---------------- */
function openMapPopup(){
  document.getElementById('map-popup').classList.add('open');
  document.getElementById('map-popup-scrim').classList.add('open');
  renderMap('live-map-popup', { context:'popup' });
  // the popup starts at opacity:0 (not display:none) so it already has real
  // dimensions, but nudge Leaflet once the "open" transition/layout settles.
  requestAnimationFrame(() => { try{ mapInstances['live-map-popup']?.map.invalidateSize(); }catch(e){} });
}
function closeMapPopup(){
  if (document.fullscreenElement) document.exitFullscreen();
  document.getElementById('map-popup').classList.remove('open');
  document.getElementById('map-popup-scrim').classList.remove('open');
}
function toggleMapFullscreen(wrap){
  if (document.fullscreenElement){
    document.exitFullscreen();
  } else if (wrap.requestFullscreen){
    wrap.requestFullscreen().catch(() => toast('warn','Plein écran indisponible','Votre navigateur a bloqué cette action.'));
  }
}
document.addEventListener('fullscreenchange', () => {
  // Re-render whichever map container(s) currently exist so the toolbar
  // icon (plein écran ⇄ quitter) reflects the real fullscreen state.
  if (document.getElementById('live-map')) renderMap('live-map', { context:'card' });
  if (document.getElementById('map-popup')?.classList.contains('open')) renderMap('live-map-popup', { context:'popup' });
  // Leaflet doesn't detect its container resizing on its own when entering/
  // exiting true fullscreen — nudge every live instance once the browser has
  // applied the new layout, otherwise the tiles stay sized for the old box.
  requestAnimationFrame(() => { Object.values(mapInstances).forEach(inst => { try{ inst.map.invalidateSize(); }catch(e){} }); });
});
document.getElementById('map-popup-scrim').addEventListener('click', closeMapPopup);
document.getElementById('map-popup-close').addEventListener('click', closeMapPopup);

/* ============================================================
   VIEW: control:live
   ============================================================ */
function kpiRow(){
  const active = activeIncidents();
  const crit = active.filter(i=>i.level===3).length;
  const avail = AGENTS.filter(a=>a.status==='available').length;
  const avgResp = STATE.responseTimes.length ? STATE.responseTimes.reduce((a,b)=>a+b,0)/STATE.responseTimes.length : 0;
  return `
  <div class="stat-row">
    <div class="stat-tile accent-crit"><div class="label"><svg class="icon icon-sm"><use href="#i-alert"/></svg>Critiques</div><div class="value tnum">${crit}</div><div class="delta">en direct</div></div>
    <div class="stat-tile accent-warn"><div class="label"><svg class="icon icon-sm"><use href="#i-radar"/></svg>Actifs</div><div class="value tnum">${active.length}</div><div class="delta">tous niveaux</div></div>
    <div class="stat-tile accent-good"><div class="label"><svg class="icon icon-sm"><use href="#i-check"/></svg>Résolus (24h)</div><div class="value tnum">${STATE.resolvedToday}</div><div class="delta up">flux continu</div></div>
    <div class="stat-tile accent-brand"><div class="label"><svg class="icon icon-sm"><use href="#i-agent"/></svg>Agents dispo.</div><div class="value tnum">${avail}<span style="font-size:14px;color:var(--text-faint)">/${AGENTS.length}</span></div><div class="delta">terrain</div></div>
    <div class="stat-tile"><div class="label"><svg class="icon icon-sm"><use href="#i-clock"/></svg>Temps de réponse moy.</div><div class="value tnum">${avgResp?fmtMMSS(avgResp):'—'}</div><div class="delta">création → arrivée</div></div>
  </div>`;
}

// Above STREAM_GROUP_THRESHOLD active incidents, the flat card list turns into a wall of
// noise — grouped by severity is how a dispatcher actually scans a busy board (worst first,
// each bucket collapsible). streamGroupOpen is persisted at module scope and applied via each
// <details>'s native 'toggle' event, wired in both renderLive() and refreshLiveish() (which
// rebuilds #live-stream's innerHTML every second while this view is active) — the same
// "persist outside the template, read it back in" fix used for the Sites tree.
const STREAM_GROUP_THRESHOLD = 6;
let streamGroupOpen = { 3:true, 2:false, 1:false };
function incCardHTML(inc){
  return `
    <div class="inc-card ${isPanelOpen(inc.id)?'selected':''}" data-incident="${inc.id}">
      <div class="top">
        <span class="sev sev-${inc.level} ${inc.level===3?'pulse':''}">${SEV_LABEL[inc.level]}</span>
        ${inc.duress ? `<span class="sev sev-duress" title="Protocole de contrainte actif"><svg class="icon icon-sm"><use href="#i-lock"/></svg>Discret</span>` : ''}
        ${inc.channel==='sms' ? `<span class="sev sev-channel" title="Reçu par SMS, sans connexion data"><svg class="icon icon-sm"><use href="#i-message"/></svg>SMS</span>` : ''}
        <span class="status-pill"><span class="status-dot ${statusDotClass(inc.status)}"></span>${STATUS_LABEL[inc.status]}</span>
      </div>
      <div class="type">${escapeHtml(inc.type)}</div>
      <div class="loc"><svg class="icon icon-sm"><use href="#i-pin"/></svg>${escapeHtml(inc.residence)} · ${escapeHtml(inc.unit)}</div>
      <div class="meta"><span>${inc.id}</span><span>${fmtElapsed(Date.now()-inc.createdAt)}</span></div>
    </div>`;
}
function incidentStreamHTML(){
  const list = activeIncidents();
  if (!list.length) return `<div class="empty-note">Aucun incident actif — le centre surveille en continu.</div>`;
  if (list.length <= STREAM_GROUP_THRESHOLD) return list.map(incCardHTML).join('');
  return [3,2,1].map(lvl => list.filter(i=>i.level===lvl)).filter(items=>items.length).map((items,idx,arr) => {
    const lvl = items[0].level;
    return `<details class="stream-group" data-level="${lvl}" ${streamGroupOpen[lvl]!==false?'open':''}>
      <summary>
        <svg class="icon icon-sm chev"><use href="#i-chevron"/></svg>
        <span class="sev sev-${lvl}">${SEV_LABEL[lvl]}</span>
        <span class="count">${items.length}</span>
      </summary>
      <div class="stream-group-body">${items.map(incCardHTML).join('')}</div>
    </details>`;
  }).join('');
}
function wireStream(stream){
  stream.querySelectorAll('[data-incident]').forEach(n => n.addEventListener('click', () => openIncidentPanel(n.dataset.incident)));
  stream.querySelectorAll('.stream-group').forEach(d => d.addEventListener('toggle', () => { streamGroupOpen[d.dataset.level] = d.open; }));
}
function statusDotClass(status){
  if (['RESOLVED','CLOSED'].includes(status)) return 'on';
  if (['DISPATCHED','ACKNOWLEDGED','RESPONDING'].includes(status)) return 'busy';
  if (status==='CREATED') return 'emerg';
  return 'off';
}

function renderLive(){
  document.getElementById('main').innerHTML = `
    <div class="view-head">
      <div><h1>Centre de contrôle — en direct</h1><p>Résidence Almadies · Sentinel Sécurité SN · surveillance temps réel</p></div>
      <div class="view-actions"><span class="status-pill"><span class="status-dot on"></span>Moteur d'alerte actif</span></div>
    </div>
    ${kpiRow()}
    <div class="split">
      <div class="card map-card"><div id="live-map" class="map-wrap"></div></div>
      <div class="card">
        <div class="card-head"><h3>Flux d'incidents</h3><span class="sub">${activeIncidents().length} actif(s)</span></div>
        <div class="stream-list scroll-thin" id="live-stream"></div>
      </div>
    </div>
    <div class="card" id="live-agents-card" style="margin-top:16px">
      <div class="card-head"><h3>Agents en direct (agent-app)</h3><span class="sub" id="live-agents-sub"></span></div>
      <div id="live-agents-feed"></div>
    </div>`;
  renderMap('live-map');
  const stream = document.getElementById('live-stream');
  stream.innerHTML = incidentStreamHTML();
  wireStream(stream);
  renderLiveAgentsFeed();
}
function liveAgentStatusHTML(code, entry){
  const stale = Date.now() - entry.updatedAt > 20000;
  const activityLabel = { idle:'Disponible', patrol:'En ronde', responding:'En intervention', on_site:'Sur place' }[entry.activity] || entry.activity;
  const roundTx = entry.roundProgress ? ` · ${entry.roundProgress}` : '';
  return `<div class="list-row">
    <span class="ico"><svg class="icon icon-sm"><use href="#i-agent"/></svg></span>
    <span class="tx"><span class="t">${escapeHtml(entry.name||code)} <span class="mono" style="color:var(--text-faint);font-weight:400">${code}</span></span>
    <span class="s">${escapeHtml(activityLabel)}${roundTx} — ${stale?'dernière position il y a plus de 20 s':'mis à jour ' + fmtElapsed(Date.now()-entry.updatedAt) + ' plus tôt' }</span></span>
    <span class="status-pill"><span class="status-dot ${stale?'off':'on'}"></span>${stale?'Hors ligne':'En direct'}</span>
  </div>`;
}
function liveEventRowHTML(e){
  const dotClass = e.kind==='crit' ? 'emerg' : e.kind==='good' ? 'on' : 'busy';
  return `<div class="list-row"><span class="ico"><span class="status-dot ${dotClass}"></span></span><span class="tx"><span class="t">${escapeHtml(e.text)}</span><span class="s">${fmtHM(new Date(e.at))}</span></span></div>`;
}
function renderLiveAgentsFeed(){
  const feed = document.getElementById('live-agents-feed');
  if (!feed) return; // view not currently on screen
  const sub = document.getElementById('live-agents-sub');
  if (sub) sub.textContent = LIVE_AGENTS.size ? `${LIVE_AGENTS.size} connecté(s)` : 'aucun agent-app connecté';
  if (!LIVE_AGENTS.size && !LIVE_EVENTS.length){
    feed.innerHTML = `<div class="empty-note">Aucune donnée reçue pour l'instant — ouvrez <code>agent-app/</code> sous la même origine pour voir sa position, ses rondes et ses rapports apparaître ici en direct (voir ARCHITECTURE-PROPOSAL.md).</div>`;
    return;
  }
  feed.innerHTML = `
    ${[...LIVE_AGENTS.entries()].map(([code,entry]) => liveAgentStatusHTML(code,entry)).join('')}
    ${LIVE_EVENTS.length ? `<div class="sec-title" style="margin-top:10px">Activité récente</div>${LIVE_EVENTS.slice(0,10).map(liveEventRowHTML).join('')}` : ''}
  `;
}

/* ============================================================
   VIEW: control:incidents
   ------------------------------------------------------------
   When a storm hits, this view can be showing 20-30 rows at once. The
   controls below are the same levers the big incident-management SaaS
   (PagerDuty, Opsgenie, Datadog) reach for at that scale: a default
   sort that surfaces the worst thing first, an optional group-by so a
   flood from one residence reads as one cluster instead of N rows,
   bulk selection so an operator can clear a batch of resolved/false
   alarms in one action instead of one drawer at a time, and a density
   toggle so more rows fit on screen when things are busy. All of the
   toggles below are persisted module-level state — never re-derived
   inside the render — so they survive the periodic re-render exactly
   like the Sites-tree fix.
   ============================================================ */
let incidentFilter = 'ALL';
let incidentGroupBy = false;               // group rows by residence
let incidentDensity = 'comfortable';       // 'comfortable' | 'compact'
let incidentSelection = new Set();         // bulk-action checkboxes, by incident id
let incidentGroupOpen = {};                // residence name -> open/closed (default open)

function visibleIncidents(){
  const all = STATE.incidents.slice(0,200);
  return all.filter(i => {
    if (incidentFilter==='ACTIVE' && ['CLOSED','FALSE_ALARM'].includes(i.status)) return false;
    if (['1','2','3'].includes(incidentFilter) && String(i.level)!==incidentFilter) return false;
    if (STATE.searchTerm){
      const t = STATE.searchTerm.toLowerCase();
      if (![i.id,i.type,i.residence,i.unit,i.resident].join(' ').toLowerCase().includes(t)) return false;
    }
    return true;
  }).sort((a,b) => b.level - a.level || b.createdAt - a.createdAt); // worst / newest first
}
function incidentRowHTML(i){
  const selectable = !['CLOSED','FALSE_ALARM'].includes(i.status);
  return `
    <tr data-incident="${i.id}">
      <td class="cell-check" onclick="event.stopPropagation()">
        ${selectable ? `<input type="checkbox" class="row-check" data-select="${i.id}" ${incidentSelection.has(i.id)?'checked':''}>` : ''}
      </td>
      <td class="mono cell-muted">${i.id}</td>
      <td><span class="sev sev-${i.level}">${SEV_LABEL[i.level]}</span>${i.duress ? ` <svg class="icon icon-sm" title="Protocole de contrainte actif" style="color:var(--text-muted);vertical-align:-3px"><use href="#i-lock"/></svg>` : ''}${i.channel==='sms' ? ` <svg class="icon icon-sm" title="Reçu par SMS" style="color:var(--text-muted);vertical-align:-3px"><use href="#i-message"/></svg>` : ''}</td>
      <td class="cell-strong">${escapeHtml(i.type)}</td>
      <td>${escapeHtml(i.residence)} <span class="cell-muted">· ${escapeHtml(i.unit)}</span></td>
      <td><span class="status-pill"><span class="status-dot ${statusDotClass(i.status)}"></span>${STATUS_LABEL[i.status]}</span>${i.integrity && i.integrity.suspicious ? ` <svg class="icon icon-sm" title="Anomalie de clôture détectée" style="color:var(--crit);vertical-align:-3px"><use href="#i-alert"/></svg>` : ''}</td>
      <td class="mono cell-muted">${i.agentId||'—'}</td>
      <td class="mono cell-muted tnum">${fmtHM(new Date(i.createdAt))}</td>
    </tr>`;
}
function incidentTableHTML(rows){
  const anySelectable = rows.some(i=>!['CLOSED','FALSE_ALARM'].includes(i.status));
  const allSelected = anySelectable && rows.filter(i=>!['CLOSED','FALSE_ALARM'].includes(i.status)).every(i=>incidentSelection.has(i.id));
  return `<div class="table-wrap"><table>
    <thead><tr>
      <th class="cell-check">${anySelectable ? `<input type="checkbox" class="inc-select-all" ${allSelected?'checked':''}>` : ''}</th>
      <th>ID</th><th>Sévérité</th><th>Type</th><th>Résidence / Unité</th><th>Statut</th><th>Agent</th><th>Créé</th>
    </tr></thead>
    <tbody>${rows.map(incidentRowHTML).join('') || `<tr><td colspan="8"><div class="empty-note">Aucun incident ne correspond aux filtres.</div></td></tr>`}</tbody>
  </table></div>`;
}
function groupedIncidentsHTML(rows){
  if (!rows.length) return `<div class="empty-note">Aucun incident ne correspond aux filtres.</div>`;
  const byResidence = new Map();
  rows.forEach(i => { if (!byResidence.has(i.residence)) byResidence.set(i.residence, []); byResidence.get(i.residence).push(i); });
  return [...byResidence.entries()].map(([residence, list]) => {
    const crit = list.filter(i=>i.level===3).length;
    const isOpen = incidentGroupOpen[residence] !== false;
    return `<details class="inc-group" data-group="${escapeHtml(residence)}" ${isOpen?'open':''}>
      <summary>
        <svg class="icon icon-sm chev"><use href="#i-chevron"/></svg>
        <span class="cell-strong">${escapeHtml(residence)}</span>
        <span class="count">${list.length} incident${list.length>1?'s':''}${crit?` · ${crit} critique${crit>1?'s':''}`:''}</span>
      </summary>
      ${incidentTableHTML(list)}
    </details>`;
  }).join('');
}
function renderIncidents(){
  const filtered = visibleIncidents();
  const activeCount = activeIncidents().length;
  document.getElementById('main').innerHTML = `
    <div class="view-head">
      <div><h1>Incidents</h1><p>Historique complet et suivi du cycle de vie</p></div>
      <div class="view-actions"><button class="btn" id="inc-export"><svg class="icon icon-sm"><use href="#i-receipt"/></svg>Exporter</button></div>
    </div>
    <div class="chip-row" style="margin-bottom:14px" id="inc-filters">
      ${['ALL','ACTIVE','1','2','3'].map(f=>`<button class="chip ${incidentFilter===f?'active':''}" data-f="${f}">${
        f==='ALL'?'Tous':f==='ACTIVE'?'Actifs':SEV_LABEL[f]
      }</button>`).join('')}
    </div>
    ${activeCount > SURGE_THRESHOLD ? `
      <div class="surge-banner">
        <svg class="icon icon-sm"><use href="#i-alert"/></svg>
        <span><strong>Pic d'activité</strong> — ${activeCount} incidents actifs en ce moment. Le regroupement par résidence et la sélection multiple ci-dessous aident à traiter le volume plus vite.</span>
      </div>` : ''}
    <div class="inc-toolbar">
      <div class="chip-row">
        <button class="chip ${incidentGroupBy?'active':''}" id="inc-groupby"><svg class="icon icon-sm" style="width:12px;height:12px;display:inline;vertical-align:-2px"><use href="#i-layers"/></svg> Regrouper par résidence</button>
      </div>
      <div class="density-toggle" id="inc-density">
        <button class="${incidentDensity==='comfortable'?'active':''}" data-d="comfortable">Confortable</button>
        <button class="${incidentDensity==='compact'?'active':''}" data-d="compact">Compact</button>
      </div>
    </div>
    ${incidentSelection.size ? `
      <div class="bulk-bar">
        <span>${incidentSelection.size} sélectionné${incidentSelection.size>1?'s':''}</span>
        <div class="sp"></div>
        <button class="btn btn-sm" id="bulk-resolve"><svg class="icon icon-sm"><use href="#i-check"/></svg>Marquer résolus</button>
        <button class="btn btn-sm btn-danger" id="bulk-false"><svg class="icon icon-sm"><use href="#i-x"/></svg>Fausses alertes</button>
        <button class="btn btn-sm btn-ghost" id="bulk-clear">Désélectionner</button>
      </div>` : ''}
    <div class="card inc-density-${incidentDensity}">
      ${incidentGroupBy ? groupedIncidentsHTML(filtered) : incidentTableHTML(filtered)}
    </div>`;

  document.getElementById('inc-filters').querySelectorAll('.chip').forEach(c=>c.addEventListener('click',()=>{incidentFilter=c.dataset.f; renderIncidents();}));
  document.getElementById('inc-groupby').addEventListener('click', () => { incidentGroupBy = !incidentGroupBy; renderIncidents(); });
  document.getElementById('inc-density').querySelectorAll('button').forEach(b => b.addEventListener('click', () => { incidentDensity = b.dataset.d; renderIncidents(); }));
  document.querySelectorAll('#main [data-group]').forEach(d => d.addEventListener('toggle', () => { incidentGroupOpen[d.dataset.group] = d.open; }));
  document.querySelectorAll('#main tbody [data-incident]').forEach(r=>r.addEventListener('click',()=>openIncidentPanel(r.dataset.incident)));
  document.querySelectorAll('#main .row-check').forEach(cb => cb.addEventListener('change', () => {
    if (cb.checked) incidentSelection.add(cb.dataset.select); else incidentSelection.delete(cb.dataset.select);
    renderIncidents();
  }));
  document.querySelectorAll('#main .inc-select-all').forEach(cb => cb.addEventListener('change', () => {
    // Scoped to this checkbox's own table, so "select all" inside one residence
    // group (when grouped) never touches rows in a different group's table.
    cb.closest('table').querySelectorAll('.row-check').forEach(rc => {
      if (cb.checked) incidentSelection.add(rc.dataset.select); else incidentSelection.delete(rc.dataset.select);
    });
    renderIncidents();
  }));
  const bulkResolve = document.getElementById('bulk-resolve');
  if (bulkResolve) bulkResolve.addEventListener('click', () => {
    const ids = [...incidentSelection];
    let n = 0;
    ids.forEach(id => { const inc = STATE.incidents.find(x=>x.id===id); if (inc && !['CLOSED','FALSE_ALARM'].includes(inc.status)){ const agent = AGENTS.find(a=>a.id===inc.agentId); inc.status='CLOSED'; inc.updatedAt=Date.now(); if (agent){ agent.status='available'; agent.activeIncident=null; } STATE.resolvedToday++; n++; } });
    logAudit('SUPERVISOR', `a résolu ${n} incident(s) en masse`, ids.join(', '), 'i-check');
    toast('good', `${n} incident(s) résolu(s)`, 'Action groupée effectuée');
    incidentSelection.clear();
    refreshLiveish(); renderIncidents();
  });
  const bulkFalse = document.getElementById('bulk-false');
  if (bulkFalse) bulkFalse.addEventListener('click', () => {
    const ids = [...incidentSelection];
    let n = 0;
    ids.forEach(id => { const inc = STATE.incidents.find(x=>x.id===id); if (inc && !['CLOSED','FALSE_ALARM'].includes(inc.status)){ const agent = AGENTS.find(a=>a.id===inc.agentId); inc.status='FALSE_ALARM'; inc.updatedAt=Date.now(); if (agent){ agent.status='available'; agent.activeIncident=null; } STATE.falseAlarms++; n++; } });
    logAudit('SUPERVISOR', `a marqué ${n} incident(s) comme fausse alerte en masse`, ids.join(', '), 'i-x');
    toast('warn', `${n} incident(s) marqué(s) fausse alerte`, 'Action groupée effectuée');
    incidentSelection.clear();
    refreshLiveish(); renderIncidents();
  });
  const bulkClear = document.getElementById('bulk-clear');
  if (bulkClear) bulkClear.addEventListener('click', () => { incidentSelection.clear(); renderIncidents(); });

  document.getElementById('inc-export').addEventListener('click', () => {
    printReport(
      'Rapport d’incidents — Sentinel Sécurité SN',
      `${filtered.length} incident(s) · filtre : ${incidentFilter==='ALL'?'Tous':incidentFilter==='ACTIVE'?'Actifs':SEV_LABEL[incidentFilter]}`,
      ['ID','Sévérité','Type','Résidence','Unité','Statut','Agent','Créé','Contrainte','Canal'],
      filtered.map(i => [i.id, SEV_LABEL[i.level], i.type, i.residence, i.unit, STATUS_LABEL[i.status], i.agentId||'—', fmtClock(new Date(i.createdAt)), i.duress?'Oui':'Non', i.channel==='sms'?'SMS':'Application'])
    );
  });
}

/* ============================================================
   VIEW: control:agents
   ============================================================ */
const STATUS_TEXT = {available:'Disponible', busy:'En intervention', emergency:'Urgence', offline:'Hors ligne'};
const STATUS_DOT = {available:'on', busy:'busy', emergency:'emerg', offline:'off'};
let agentFilter = 'ALL';
function renderAgents(){
  let agents = AGENTS.slice().sort((a,b)=> (a.status==='available'?0:1) - (b.status==='available'?0:1));
  if (agentFilter !== 'ALL') agents = agents.filter(a => a.status === agentFilter);
  if (STATE.searchTerm){
    const t = STATE.searchTerm.toLowerCase();
    agents = agents.filter(a => [a.id,a.name,a.vehicle].join(' ').toLowerCase().includes(t));
  }
  const counts = {available:0,busy:0,offline:0};
  AGENTS.forEach(a=>counts[a.status]=(counts[a.status]||0)+1);
  document.getElementById('main').innerHTML = `
    <div class="view-head">
      <div><h1>Agents de sécurité</h1><p>${counts.available} disponibles · ${counts.busy||0} en intervention · ${counts.offline||0} hors ligne</p></div>
      <button class="btn btn-primary" id="add-agent-btn"><svg class="icon icon-sm"><use href="#i-plus"/></svg>Ajouter un agent</button>
    </div>
    <div class="chip-row" style="margin-bottom:14px" id="agent-filters">
      ${[['ALL','Tous',AGENTS.length],['available','Disponible',counts.available||0],['busy','En intervention',counts.busy||0],['offline','Hors ligne',counts.offline||0]].map(([f,label,n])=>
        `<button class="chip ${agentFilter===f?'active':''}" data-f="${f}">${label} <span class="mono" style="opacity:.65">${n}</span></button>`
      ).join('')}
    </div>
    <div class="agent-grid">
      ${!agents.length ? `<div class="empty-note">Aucun agent ne correspond à ce filtre.</div>` : ''}
      ${agents.map(a=>`
        <div class="card agent-card" data-agent-id="${a.id}" title="Cliquer pour modifier le numéro, le rôle ou le véhicule">
          <div class="top">
            <div class="avatar">${a.name.split(' ').map(w=>w[0]).slice(0,2).join('')}</div>
            <div><div class="name">${escapeHtml(a.name)}</div><div class="code mono">${a.id}</div></div>
            <span class="status-pill" style="margin-left:auto"><span class="status-dot ${STATUS_DOT[a.status]}"></span>${STATUS_TEXT[a.status]}</span>
          </div>
          <div class="mono" style="font-size:11px;color:var(--text-muted)"><svg class="icon icon-sm" style="width:11px;height:11px;display:inline;vertical-align:-1px"><use href="#i-phone"/></svg> ${escapeHtml(a.phone||'—')}</div>
          <div class="tag-row">
            <span class="tag role-tag">${escapeHtml(a.role||'Agent de sécurité')}</span>
            <span class="tag"><svg class="icon icon-sm" style="width:11px;height:11px;display:inline;vertical-align:-1px"><use href="#i-car"/></svg> ${a.vehicle}</span>
            ${a.skills.map(s=>`<span class="tag">${s}</span>`).join('')}
          </div>
          <div class="foot">
            <span>${RESIDENCES.find(r=>r.id===a.homeZone)?.name.replace('Résidence ','')||''}</span>
            <span class="mono">${a.activeIncident ? a.activeIncident : 'libre'}</span>
          </div>
        </div>`).join('')}
    </div>`;
  document.getElementById('agent-filters').querySelectorAll('.chip').forEach(c=>c.addEventListener('click',()=>{agentFilter=c.dataset.f; renderAgents();}));
  document.getElementById('add-agent-btn').addEventListener('click', () => openAddAgentModal());
  document.querySelectorAll('.agent-card').forEach(card => card.addEventListener('click', () => {
    const a = AGENTS.find(x=>x.id===card.dataset.agentId);
    if (a) openEditAgentModal(a);
  }));
}
function openAddAgentModal(){
  openModal(`
    <div class="modal-head"><div><h3>Ajouter un agent</h3><p>Accès à agent-app réservé aux numéros enregistrés ici</p></div>
      <button class="icon-btn" onclick="closeModal()"><svg class="icon"><use href="#i-x"/></svg></button></div>
    <div class="modal-body">
      <div class="field-group"><label class="label-sm">Nom complet</label><input class="input" id="ma-name" placeholder="Ex. Cheikh Ba"></div>
      <div class="field-row">
        <div class="field-group"><label class="label-sm">Téléphone</label><input class="input" id="ma-phone" type="tel" placeholder="+221 7X XXX XX XX"></div>
        <div class="field-group"><label class="label-sm">Rôle</label>
          <select class="input" id="ma-role">${AGENT_ROLE_OPTIONS.map(r=>`<option value="${r}">${r}</option>`).join('')}</select>
        </div>
      </div>
      <div class="field-group"><label class="label-sm">Véhicule</label>
        <select class="input" id="ma-vehicle"><option value="moto">Moto</option><option value="voiture">Voiture</option><option value="pied">À pied</option></select>
      </div>
      <div class="field-group"><label class="label-sm">Compétences</label>
        <div class="chip-row">${AGENT_SKILL_OPTIONS.map(s=>`<label class="chip"><input type="checkbox" class="ma-skill" value="${s}" style="margin-right:5px">${s}</label>`).join('')}</div>
      </div>
      <div class="hint" style="margin-top:2px">Le numéro saisi ici est le seul qui pourra se connecter à agent-app pour cet agent (voir « Sécurité — accès agent-app » dans Paramètres).</div>
    </div>
    <div class="modal-foot"><button class="btn" onclick="closeModal()">Annuler</button><button class="btn btn-primary" id="ma-submit">Ajouter</button></div>
  `);
  document.getElementById('ma-submit').addEventListener('click', () => {
    const name = document.getElementById('ma-name').value.trim();
    const phone = document.getElementById('ma-phone').value.trim();
    if (!name || !phone){ toast('warn','Champs requis','Nom et téléphone sont nécessaires.'); return; }
    const dupe = AGENTS.find(a => window.WalluDirectory ? WalluDirectory.normalizePhone(a.phone)===WalluDirectory.normalizePhone(phone) : a.phone===phone);
    if (dupe){ toast('warn','Numéro déjà enregistré', `Ce numéro est déjà celui de ${dupe.name} (${dupe.id}).`); return; }
    const role = document.getElementById('ma-role').value;
    const vehicle = document.getElementById('ma-vehicle').value;
    const skills = [...document.querySelectorAll('.ma-skill:checked')].map(c=>c.value);
    const home = RESIDENCES[AGENTS.length % RESIDENCES.length];
    const id = 'SEC-' + String(AGENTS.length+1).padStart(3,'0');
    AGENTS.push({
      id, name, phone, role, vehicle, skills,
      x: home.cx + rand(-70,70), y: home.cy + rand(-60,60),
      homeZone: home.id, status:'available', activeIncident:null, updatedAt: Date.now(),
    });
    syncAgentDirectory();
    logAudit('SECURITY MANAGER', 'a ajouté', `${name} (${id}) — ${role}`, 'i-agent');
    closeModal();
    toast('good','Agent ajouté', `${name} peut désormais se connecter à agent-app avec ${phone}.`);
    renderAgents();
  });
}
function openEditAgentModal(a){
  openModal(`
    <div class="modal-head"><div><h3>${escapeHtml(a.name)}</h3><p class="mono">${a.id}</p></div>
      <button class="icon-btn" onclick="closeModal()"><svg class="icon"><use href="#i-x"/></svg></button></div>
    <div class="modal-body">
      <div class="field-group"><label class="label-sm">Nom complet</label><input class="input" id="ea-name" value="${escapeHtml(a.name)}"></div>
      <div class="field-row">
        <div class="field-group"><label class="label-sm">Téléphone</label><input class="input" id="ea-phone" type="tel" value="${escapeHtml(a.phone||'')}"></div>
        <div class="field-group"><label class="label-sm">Rôle</label>
          <select class="input" id="ea-role">${AGENT_ROLE_OPTIONS.map(r=>`<option value="${r}" ${r===a.role?'selected':''}>${r}</option>`).join('')}</select>
        </div>
      </div>
      <div class="field-group"><label class="label-sm">Véhicule</label>
        <select class="input" id="ea-vehicle">
          <option value="moto" ${a.vehicle==='moto'?'selected':''}>Moto</option>
          <option value="voiture" ${a.vehicle==='voiture'?'selected':''}>Voiture</option>
          <option value="pied" ${a.vehicle==='pied'?'selected':''}>À pied</option>
        </select>
      </div>
      <div class="field-group"><label class="label-sm">Compétences</label>
        <div class="chip-row">${AGENT_SKILL_OPTIONS.map(s=>`<label class="chip"><input type="checkbox" class="ea-skill" value="${s}" ${a.skills.includes(s)?'checked':''} style="margin-right:5px">${s}</label>`).join('')}</div>
      </div>
      <div class="hint" style="margin-top:2px">Seul ce numéro donne accès à agent-app pour ${escapeHtml(a.name.split(' ')[0])} — le modifier révoque l'ancien numéro immédiatement.</div>
    </div>
    <div class="modal-foot" style="justify-content:space-between">
      <button class="btn" id="ea-remove" style="border-color:var(--crit);color:var(--crit-ink);background:var(--surface)">Retirer cet agent</button>
      <div style="display:flex;gap:8px"><button class="btn" onclick="closeModal()">Annuler</button><button class="btn btn-primary" id="ea-submit">Enregistrer</button></div>
    </div>
  `);
  document.getElementById('ea-submit').addEventListener('click', () => {
    const name = document.getElementById('ea-name').value.trim();
    const phone = document.getElementById('ea-phone').value.trim();
    if (!name || !phone){ toast('warn','Champs requis','Nom et téléphone sont nécessaires.'); return; }
    const dupe = AGENTS.find(x => x.id!==a.id && (window.WalluDirectory ? WalluDirectory.normalizePhone(x.phone)===WalluDirectory.normalizePhone(phone) : x.phone===phone));
    if (dupe){ toast('warn','Numéro déjà enregistré', `Ce numéro est déjà celui de ${dupe.name} (${dupe.id}).`); return; }
    a.name = name; a.phone = phone;
    a.role = document.getElementById('ea-role').value;
    a.vehicle = document.getElementById('ea-vehicle').value;
    a.skills = [...document.querySelectorAll('.ea-skill:checked')].map(c=>c.value);
    syncAgentDirectory();
    logAudit('SECURITY MANAGER', 'a mis à jour', `${a.name} (${a.id})`, 'i-agent');
    closeModal();
    toast('good','Agent mis à jour', a.name);
    renderAgents();
  });
  document.getElementById('ea-remove').addEventListener('click', () => {
    if (a.status==='busy' || a.status==='emergency'){ toast('warn','Agent en intervention', 'Réaffectez son incident avant de le retirer.'); return; }
    const i = AGENTS.findIndex(x=>x.id===a.id);
    if (i>=0) AGENTS.splice(i,1);
    syncAgentDirectory();
    logAudit('SECURITY MANAGER', 'a retiré', `${a.name} (${a.id})`, 'i-x');
    closeModal();
    toast('good','Agent retiré', `${a.name} n'a plus accès à agent-app.`);
    renderAgents();
  });
}

/* ============================================================
   VIEW: control:sites  (org hierarchy + residents)
   ============================================================ */
function renderSites(){
  const term = (STATE.searchTerm||'').trim().toLowerCase();

  // Build the (possibly filtered) residence → building → apartment tree.
  // When a search term is active, branches are pre-opened so matches are
  // visible immediately, and matching text is highlighted.
  let matchCount = 0;
  const residenceRows = RESIDENCES.map(r => {
    const residenceHit = !!term && (r.name.toLowerCase().includes(term) || r.quartier.toLowerCase().includes(term));
    let buildings = r.buildings;
    if (term && !residenceHit){
      buildings = r.buildings
        .map(b => ({ ...b, apts: b.apts.filter(a => [a.unit, a.resident, a.phone].join(' ').toLowerCase().includes(term)) }))
        .filter(b => b.apts.length);
      if (!buildings.length) return null; // no match anywhere in this residence — omit it while filtering
    }
    buildings.forEach(b => { matchCount += term ? b.apts.length : 0; });
    const openAttr = term ? 'open' : '';
    return `
      <details ${openAttr}>
        <summary><svg class="icon icon-sm chev"><use href="#i-chevron"/></svg><svg class="icon"><use href="#i-building"/></svg>${highlightMatch(r.name, term)} <span class="count">${r.quartier}</span></summary>
        <div class="indent">
          ${buildings.map(b=>`
            <details ${openAttr}>
              <summary><svg class="icon icon-sm chev"><use href="#i-chevron"/></svg>Building ${b.id} <span class="count">${b.apts.length} appts</span></summary>
              <div class="indent">
                ${b.apts.map(a=>`<div class="leaf" data-apt="${a.unit}"><span>${highlightMatch(a.unit, term)} — ${highlightMatch(a.resident, term)}</span><span class="count">voir</span></div>`).join('')}
              </div>
            </details>`).join('')}
        </div>
      </details>`;
  }).filter(Boolean);

  document.getElementById('main').innerHTML = `
    <div class="view-head"><div><h1>Résidents &amp; sites</h1><p>Sentinel Sécurité SN → Résidences → Buildings → Appartements → Résidents</p></div></div>
    <div class="split" style="grid-template-columns:1fr 1fr">
      <div class="card card-pad">
        ${term ? `
          <div class="site-search-hint">
            <span>${matchCount ? `${matchCount} résultat${matchCount>1?'s':''} pour « ${escapeHtml(STATE.searchTerm.trim())} »` : `Aucun résultat pour « ${escapeHtml(STATE.searchTerm.trim())} »`}</span>
            <button id="site-search-clear">Effacer</button>
          </div>` : ''}
        <div class="tree" id="site-tree">
          ${term ? (residenceRows.length ? residenceRows.join('') : `<div class="empty-note">Aucune résidence, bâtiment ou résident ne correspond à cette recherche.</div>`) : `
          <details open>
            <summary><svg class="icon icon-sm chev"><use href="#i-chevron"/></svg><svg class="icon"><use href="#i-layers"/></svg>Sentinel Sécurité SN <span class="count">${RESIDENCES.length} résidences · ${APARTMENTS.length} unités</span></summary>
            <div class="indent">${residenceRows.join('')}</div>
          </details>`}
        </div>
      </div>
      <div class="card card-pad" id="resident-panel">
        <div class="empty-note">Sélectionnez un appartement pour voir la fiche résident.</div>
      </div>
    </div>`;
  const clearBtn = document.getElementById('site-search-clear');
  if (clearBtn) clearBtn.addEventListener('click', () => {
    STATE.searchTerm = '';
    document.getElementById('global-search').value = '';
    renderSites();
  });
  document.querySelectorAll('#site-tree [data-apt]').forEach(node => node.addEventListener('click', () => {
    const apt = APARTMENTS.find(a=>a.unit===node.dataset.apt);
    if (!apt) return;
    const history = STATE.incidents.filter(i=>i.unit===apt.unit).slice(0,5);
    document.getElementById('resident-panel').innerHTML = `
      <div style="display:flex;gap:12px;align-items:center;margin-bottom:14px">
        <div class="avatar" style="width:44px;height:44px;font-size:14px">${apt.resident.split(' ').map(w=>w[0]).slice(0,2).join('')}</div>
        <div><h3 style="font-size:15px">${escapeHtml(apt.resident)}</h3><div class="sub" style="color:var(--text-faint);font-size:11.5px">${apt.residence.name} · ${apt.unit}</div></div>
      </div>
      <dl class="kv" style="margin-bottom:16px">
        <dt>Téléphone</dt><dd class="mono">${apt.phone}</dd>
        <dt>Résidence</dt><dd>${escapeHtml(apt.residence.name)}</dd>
        <dt>Bâtiment</dt><dd>${apt.buildingId}</dd>
        <dt>Statut compte</dt><dd><span class="status-pill"><span class="status-dot on"></span>Vérifié OTP</span></dd>
      </dl>
      <h3 style="font-size:12.5px;margin-bottom:8px">Historique récent</h3>
      ${history.length ? history.map(i=>`<div class="leaf" style="cursor:pointer" data-h="${i.id}"><span>${escapeHtml(i.type)}</span><span class="count">${fmtHM(new Date(i.createdAt))}</span></div>`).join('')
        : '<div class="empty-note">Aucun incident enregistré.</div>'}
    `;
    document.querySelectorAll('#resident-panel [data-h]').forEach(n=>n.addEventListener('click',()=>openIncidentPanel(n.dataset.h)));
  }));
}

/* ============================================================
   VIEW: control:analytics
   ============================================================ */
let charts = {};
function destroyCharts(){ Object.values(charts).forEach(c=>c && c.destroy()); charts = {}; }
function mkChart(ctx, config){ if (typeof Chart === 'undefined' || !ctx) return null; return new Chart(ctx, config); }
function renderAnalytics(){
  const closed = STATE.incidents.filter(i=>['CLOSED'].includes(i.status));
  const typeCounts = {};
  STATE.incidents.forEach(i => typeCounts[i.type]=(typeCounts[i.type]||0)+1);
  const topTypes = Object.entries(typeCounts).sort((a,b)=>b[1]-a[1]).slice(0,6);
  const hourly = new Array(24).fill(0);
  STATE.incidents.forEach(i => hourly[new Date(i.createdAt).getHours()]++);
  const agentLoad = {};
  STATE.incidents.forEach(i => { if(i.agentId) agentLoad[i.agentId]=(agentLoad[i.agentId]||0)+1; });
  const topAgents = Object.entries(agentLoad).sort((a,b)=>b[1]-a[1]).slice(0,6);
  const falseRate = STATE.incidents.length ? Math.round((STATE.falseAlarms/STATE.incidents.length)*100) : 0;

  document.getElementById('main').innerHTML = `
    <div class="view-head"><div><h1>Analytics</h1><p>Indicateurs opérationnels — session en cours</p></div></div>
    <div class="stat-row">
      <div class="stat-tile"><div class="label">Incidents totaux</div><div class="value tnum">${STATE.incidents.length}</div></div>
      <div class="stat-tile accent-good"><div class="label">Clôturés</div><div class="value tnum">${closed.length}</div></div>
      <div class="stat-tile"><div class="label">Taux de fausse alerte</div><div class="value tnum">${falseRate}%</div></div>
      <div class="stat-tile accent-brand"><div class="label">Agents actifs</div><div class="value tnum">${AGENTS.filter(a=>a.status!=='offline').length}</div></div>
    </div>
    <div class="grid-2" style="margin-bottom:16px">
      <div class="card"><div class="card-head"><h3>Incidents par type</h3></div><div class="card-pad chart-box"><canvas id="c-types"></canvas></div></div>
      <div class="card"><div class="card-head"><h3>Incidents par heure</h3></div><div class="card-pad chart-box"><canvas id="c-hourly"></canvas></div></div>
    </div>
    <div class="grid-2">
      <div class="card"><div class="card-head"><h3>Agents les plus sollicités</h3></div><div class="card-pad chart-box"><canvas id="c-agents"></canvas></div></div>
      <div class="card">
        <div class="card-head"><h3>Activité par quartier</h3><span class="sub">densité relative</span></div>
        <div class="card-pad">
          <div class="heat-grid" id="heat-grid"></div>
        </div>
      </div>
    </div>`;

  destroyCharts();
  const styles = getComputedStyle(document.body);
  const cAccent = styles.getPropertyValue('--accent-500').trim();
  const cCrit = styles.getPropertyValue('--crit').trim();
  const cWarn = styles.getPropertyValue('--warn').trim();
  const cText = styles.getPropertyValue('--text-muted').trim();
  const cGrid = styles.getPropertyValue('--border').trim();
  if (typeof Chart !== 'undefined'){ Chart.defaults.font.family = "Manrope, sans-serif"; Chart.defaults.color = cText; }

  charts.types = mkChart(document.getElementById('c-types'), {
    type:'bar',
    data:{ labels: topTypes.map(t=>t[0].length>18?t[0].slice(0,18)+'…':t[0]), datasets:[{data:topTypes.map(t=>t[1]), backgroundColor:cAccent, borderRadius:5, maxBarThickness:26}]},
    options:{ plugins:{legend:{display:false}}, scales:{x:{grid:{display:false}}, y:{grid:{color:cGrid}, beginAtZero:true, ticks:{precision:0}}} }
  });
  charts.hourly = mkChart(document.getElementById('c-hourly'), {
    type:'line',
    data:{ labels: hourly.map((_,h)=>h+'h'), datasets:[{data:hourly, borderColor:cWarn, backgroundColor:hexAlpha(cWarn,0.15), fill:true, tension:.35, pointRadius:0, borderWidth:2}]},
    options:{ plugins:{legend:{display:false}}, scales:{x:{grid:{display:false}, ticks:{maxTicksLimit:8}}, y:{grid:{color:cGrid}, beginAtZero:true, ticks:{precision:0}}} }
  });
  charts.agents = mkChart(document.getElementById('c-agents'), {
    type:'bar',
    data:{ labels: topAgents.map(a=>a[0]), datasets:[{data:topAgents.map(a=>a[1]), backgroundColor:cCrit, borderRadius:5, maxBarThickness:20}]},
    options:{ indexAxis:'y', plugins:{legend:{display:false}}, scales:{x:{grid:{color:cGrid}, beginAtZero:true, ticks:{precision:0}}, y:{grid:{display:false}}} }
  });
  const heat = document.getElementById('heat-grid');
  const quartiers = RESIDENCES.map(r=>({name:r.quartier, n: STATE.incidents.filter(i=>i.quartier===r.quartier).length}));
  const maxN = Math.max(1, ...quartiers.map(q=>q.n));
  heat.innerHTML = new Array(28).fill(0).map((_,idx)=>{
    const q = quartiers[idx % quartiers.length];
    const intensity = q.n / maxN;
    const alpha = 0.12 + intensity*0.7;
    return `<div class="heat-cell" style="background:${hexAlpha(cCrit, Math.min(0.85, alpha*Math.random()*0.6+alpha*0.4))}"></div>`;
  }).join('');
}
function hexAlpha(hex, a){
  hex = hex.trim();
  if (hex.startsWith('#')){
    const n = hex.length===4 ? hex.slice(1).split('').map(c=>c+c).join('') : hex.slice(1);
    const r=parseInt(n.slice(0,2),16), g=parseInt(n.slice(2,4),16), b=parseInt(n.slice(4,6),16);
    return `rgba(${r},${g},${b},${a})`;
  }
  return hex;
}

/* ============================================================
   VIEW: control:audit
   ============================================================ */
function renderAudit(){
  document.getElementById('main').innerHTML = `
    <div class="view-head"><div><h1>Journal d'audit</h1><p>Trace immuable de toutes les actions critiques</p></div></div>
    <div class="card card-pad">
      <div class="audit-list" id="audit-list"></div>
    </div>`;
  fillAuditList('audit-list', STATE.auditLog);
}
function fillAuditList(id, list){
  const target = document.getElementById(id);
  if (!target) return;
  target.innerHTML = list.slice(0,80).map(a => `
    <div class="audit-row">
      <div class="t tnum">${fmtClock(new Date(a.ts))}</div>
      <div class="ic"><svg class="icon icon-sm"><use href="#${a.icon}"/></svg></div>
      <div><span class="actor">${escapeHtml(a.actor)}</span> <span class="action">${escapeHtml(a.action)}</span> <span class="mono cell-muted">${escapeHtml(a.target)}</span></div>
    </div>`).join('') || `<div class="empty-note">Aucune entrée.</div>`;
}

/* ============================================================
   VIEW: control:settings
   ============================================================ */
const TEAM_ROLE_OPTIONS = ['Tenant Owner','Security Manager','Dispatcher','Site Manager'];
const ZONE_NOTIFY_LABEL = { security_only:'Sécurité seule', security_residents:'Sécurité + résidents proches' };
function renderSettings(){
  const s = STATE.settings;
  document.getElementById('main').innerHTML = `
    <div class="view-head"><div><h1>Paramètres</h1><p>Configuration de l'organisation, des zones et des règles d'alerte</p></div></div>

    <div class="setting-section">
      <div class="card card-pad">
        <h3>Organisation</h3>
        <div class="hint">Visible par vos résidents et sur les rapports d'incident.</div>
        <div class="field-row" style="margin-bottom:12px">
          <div class="field-group"><label class="label-sm">Nom de l'organisation</label><input class="input" id="set-org-name" value="${escapeHtml(s.orgName)}"></div>
          <div class="field-group"><label class="label-sm">Plan</label><input class="input" value="Business" disabled style="opacity:.65"></div>
        </div>
        <div class="field-row" style="margin-bottom:14px">
          <div class="field-group"><label class="label-sm">Email de contact</label><input class="input" id="set-org-email" value="${escapeHtml(s.contactEmail)}"></div>
          <div class="field-group"><label class="label-sm">Téléphone de contact</label><input class="input" id="set-org-phone" value="${escapeHtml(s.contactPhone)}"></div>
        </div>
        <button class="btn btn-primary" id="save-org-btn"><svg class="icon icon-sm"><use href="#i-check"/></svg>Enregistrer</button>
      </div>
    </div>

    <div class="grid-2" style="align-items:start">
      <div class="setting-section">
        <div class="card card-pad">
          <h3>Geofencing</h3>
          <div class="hint">Rayon de notification par résidence. Polygones personnalisés visibles sur la carte en direct.</div>
          <div id="zone-list">${zoneListHTML()}</div>
          <button class="btn btn-sm" id="add-zone-btn" style="margin-top:10px"><svg class="icon icon-sm"><use href="#i-plus"/></svg>Ajouter une zone personnalisée</button>
        </div>
      </div>

      <div class="setting-section">
        <div class="card card-pad">
          <h3>Canaux de notification</h3>
          <div class="hint">Escalade automatique en cas d'échec du canal précédent.</div>
          <div class="setting-row">
            <div class="meta"><div class="t">Push (FCM / APNS)</div><div class="d">Canal principal, tous niveaux</div></div>
            <label class="switch"><input type="checkbox" id="chan-push" ${s.channels.push?'checked':''}><span class="track"><span class="thumb"></span></span></label>
          </div>
          <div class="setting-row">
            <div class="meta"><div class="t">SMS de secours</div><div class="d">Si le push échoue plus de <b class="mono">${s.channels.smsThreshold}s</b></div></div>
            <label class="switch"><input type="checkbox" id="chan-sms" ${s.channels.sms?'checked':''}><span class="track"><span class="thumb"></span></span></label>
          </div>
          <div class="setting-row">
            <div class="meta"><div class="t">Appel vocal</div><div class="d">Dernier recours, urgence critique uniquement</div></div>
            <label class="switch"><input type="checkbox" id="chan-voice" ${s.channels.voice?'checked':''}><span class="track"><span class="thumb"></span></span></label>
          </div>
        </div>
      </div>
    </div>

    <div class="setting-section">
      <div class="card card-pad">
        <h3>Équipe &amp; rôles</h3>
        <div class="hint">Membres avec un accès à ce tenant (hors agents terrain, gérés dans "Agents").</div>
        <div id="team-list">${teamListHTML()}</div>
        <button class="btn btn-sm" id="add-member-btn" style="margin-top:10px"><svg class="icon icon-sm"><use href="#i-plus"/></svg>Ajouter un membre</button>
      </div>
    </div>

    <div class="setting-section">
      <div class="card card-pad">
        <h3><svg class="icon icon-sm" style="vertical-align:-2px"><use href="#i-lock"/></svg> Sécurité — accès agent-app</h3>
        <div class="hint">Un numéro non enregistré ci-dessous n'atteint jamais l'écran de code — aucune tentative de connexion n'est même possible pour lui.</div>
        <ul style="margin:0 0 4px 0;padding-left:18px;font-size:12.5px;color:var(--text-muted);display:flex;flex-direction:column;gap:6px">
          <li>Seul le numéro de téléphone d'un agent enregistré dans <b>Agents</b> peut ouvrir agent-app pour ce tenant — un numéro absent de la liste est rejeté avant même l'envoi du code de vérification.</li>
          <li>Chaque numéro n'est associé qu'à un seul agent à la fois ; le réenregistrer sous un autre nom révoque instantanément l'accès de l'ancien titulaire.</li>
          <li>Retirer un agent (page <b>Agents</b>) coupe son accès immédiatement, comme la révocation d'un badge.</li>
        </ul>
        <div class="hint" style="margin-top:2px">${(AGENTS||[]).length} agent${AGENTS.length>1?'s':''} actuellement autorisé${AGENTS.length>1?'s':''} à se connecter à agent-app.</div>
      </div>
    </div>

    <div class="grid-2" style="align-items:start">
      <div class="setting-section">
        <div class="card card-pad">
          <h3>Escalade vers services publics</h3>
          <div class="hint">Nécessite un accord officiel ou une API homologuée avant activation.</div>
          <div class="setting-row">
            <div class="meta"><div class="t"><svg class="icon icon-sm"><use href="#i-globe"/></svg>Public Safety Gateway</div><div class="d">${s.publicSafetyGateway?'Connecté — transmission active':'Non connecté'}</div></div>
            <label class="switch"><input type="checkbox" id="chan-gateway" ${s.publicSafetyGateway?'checked':''}><span class="track"><span class="thumb"></span></span></label>
          </div>
        </div>
      </div>
      <div class="setting-section">
        <div class="card card-pad">
          <h3>Confidentialité <span style="font-weight:500;color:var(--text-faint);font-size:11px">(Loi n°2008-12, CDP)</span></h3>
          <div class="hint">Position GPS précise partagée uniquement pendant un incident actif ; le suivi s'arrête à la clôture.</div>
          <div class="setting-row">
            <div class="meta"><div class="t"><svg class="icon icon-sm"><use href="#i-lock"/></svg>Conserver la position après clôture</div><div class="d">Verrouillé par la politique de confidentialité</div></div>
            <label class="switch"><input type="checkbox" disabled title="Verrouillé"><span class="track"><span class="thumb"></span></span></label>
          </div>
        </div>
      </div>
    </div>

    <div class="setting-section">
      <div class="danger-card">
        <h3>Zone de danger</h3>
        <p>Ces actions affectent l'ensemble du tenant Sentinel Sécurité SN et ses résidences.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn" id="suspend-tenant-btn" style="border-color:var(--crit);color:var(--crit-ink);background:var(--surface)">Suspendre ce tenant</button>
          <button class="btn" id="export-delete-btn" style="border-color:var(--crit);color:var(--crit-ink);background:var(--surface)">Exporter puis supprimer les données</button>
        </div>
      </div>
    </div>`;

  document.getElementById('save-org-btn').addEventListener('click', () => {
    s.orgName = document.getElementById('set-org-name').value.trim() || s.orgName;
    s.contactEmail = document.getElementById('set-org-email').value.trim();
    s.contactPhone = document.getElementById('set-org-phone').value.trim();
    document.querySelector('#org-card .name').textContent = s.orgName;
    logAudit('TENANT OWNER', 'a mis à jour le profil de', s.orgName, 'i-gear');
    toast('good', 'Organisation mise à jour', s.orgName);
  });
  document.getElementById('add-zone-btn').addEventListener('click', () => openAddZoneModal());
  document.getElementById('add-member-btn').addEventListener('click', () => openAddMemberModal());
  document.getElementById('suspend-tenant-btn').addEventListener('click', () => toast('warn','Action désactivée dans la démo','Contactez le support Wallu pour suspendre un tenant.'));
  document.getElementById('export-delete-btn').addEventListener('click', () => toast('warn','Action désactivée dans la démo','Un export complet serait généré avant toute suppression.'));

  const chanMap = { 'chan-push':'push', 'chan-sms':'sms', 'chan-voice':'voice' };
  Object.entries(chanMap).forEach(([id,key]) => {
    document.getElementById(id).addEventListener('change', (e) => {
      s.channels[key] = e.target.checked;
      toast(e.target.checked?'good':'warn', e.target.checked?'Canal activé':'Canal désactivé', {push:'Push',sms:'SMS de secours',voice:'Appel vocal'}[key]);
    });
  });
  document.getElementById('chan-gateway').addEventListener('change', (e) => {
    s.publicSafetyGateway = e.target.checked;
    logAudit('TENANT OWNER', e.target.checked?'a activé':'a désactivé', 'Public Safety Gateway', 'i-globe');
    if (e.target.checked) toast('warn','Gateway activée',"Vérifiez qu'un accord officiel est bien en place avant tout envoi réel.");
    else toast('good','Gateway désactivée','Aucune transmission ne sera envoyée aux autorités.');
    renderSettings();
  });
  wireZoneRows();
  wireTeamRows();
}
function zoneListHTML(){
  return STATE.settings.zones.map((z,i) => `
    <div class="zone-row">
      <div class="zn">${escapeHtml(z.name)}<span class="q">${escapeHtml(z.quartier)}${z.custom?' · personnalisée':''}</span></div>
      <div class="field-group" style="width:110px"><label class="label-sm">Rayon (m)</label><input class="input zone-radius" data-i="${i}" type="number" min="50" step="50" value="${z.radius}"></div>
      <div class="field-group" style="width:200px"><label class="label-sm">Notifie</label>
        <select class="input zone-notify" data-i="${i}">
          <option value="security_residents" ${z.notify==='security_residents'?'selected':''}>Sécurité + résidents proches</option>
          <option value="security_only" ${z.notify==='security_only'?'selected':''}>Sécurité seule</option>
        </select>
      </div>
      <button class="icon-btn zone-remove" data-i="${i}" title="Retirer" style="margin-top:16px"><svg class="icon icon-sm"><use href="#i-x"/></svg></button>
    </div>`).join('');
}
function wireZoneRows(){
  document.querySelectorAll('.zone-radius').forEach(inp => inp.addEventListener('change', (e) => {
    STATE.settings.zones[+e.target.dataset.i].radius = Math.max(50, +e.target.value || 300);
    toast('good','Zone mise à jour', STATE.settings.zones[+e.target.dataset.i].name);
  }));
  document.querySelectorAll('.zone-notify').forEach(sel => sel.addEventListener('change', (e) => {
    STATE.settings.zones[+e.target.dataset.i].notify = e.target.value;
  }));
  document.querySelectorAll('.zone-remove').forEach(btn => btn.addEventListener('click', (e) => {
    const i = +e.currentTarget.dataset.i;
    const z = STATE.settings.zones[i];
    if (!z.custom){ toast('warn','Zone protégée','Les zones de résidence ne peuvent pas être supprimées, seulement ajustées.'); return; }
    STATE.settings.zones.splice(i,1);
    document.getElementById('zone-list').innerHTML = zoneListHTML();
    wireZoneRows();
    toast('good','Zone retirée', z.name);
  }));
}
function teamListHTML(){
  if (!STATE.settings.team.length) return `<div class="empty-note">Aucun membre pour l'instant.</div>`;
  return STATE.settings.team.map((m,i) => `
    <div class="team-row">
      <div class="avatar">${m.name.split(' ').map(w=>w[0]).slice(0,2).join('')}</div>
      <div class="who"><div class="n">${escapeHtml(m.name)}</div><div class="e">${escapeHtml(m.email)}</div></div>
      <span class="tag">${m.role}</span>
      <button class="icon-btn team-remove" data-i="${i}" title="Retirer"><svg class="icon icon-sm"><use href="#i-x"/></svg></button>
    </div>`).join('');
}
function wireTeamRows(){
  document.querySelectorAll('.team-remove').forEach(btn => btn.addEventListener('click', (e) => {
    const i = +e.currentTarget.dataset.i;
    const m = STATE.settings.team[i];
    STATE.settings.team.splice(i,1);
    document.getElementById('team-list').innerHTML = teamListHTML();
    wireTeamRows();
    logAudit('TENANT OWNER', 'a retiré', `${m.name} (${m.role})`, 'i-user');
    toast('good','Membre retiré', m.name);
  }));
}
function openAddZoneModal(){
  openModal(`
    <div class="modal-head"><div><h3>Nouvelle zone de geofencing</h3><p>Zone personnalisée, indépendante d'une résidence existante</p></div>
      <button class="icon-btn" onclick="closeModal()"><svg class="icon"><use href="#i-x"/></svg></button></div>
    <div class="modal-body">
      <div class="field-group"><label class="label-sm">Nom de la zone</label><input class="input" id="mz-name" placeholder="Ex. Parking Nord"></div>
      <div class="field-row">
        <div class="field-group"><label class="label-sm">Quartier</label><input class="input" id="mz-quartier" placeholder="Ex. Almadies"></div>
        <div class="field-group"><label class="label-sm">Rayon (m)</label><input class="input" id="mz-radius" type="number" min="50" step="50" value="300"></div>
      </div>
    </div>
    <div class="modal-foot"><button class="btn" onclick="closeModal()">Annuler</button><button class="btn btn-primary" id="mz-submit">Ajouter la zone</button></div>
  `);
  document.getElementById('mz-submit').addEventListener('click', () => {
    const name = document.getElementById('mz-name').value.trim();
    if (!name){ toast('warn','Nom requis','Merci de nommer la zone.'); return; }
    STATE.settings.zones.push({ id:'ZONE-'+Math.random().toString(36).slice(2,7), name, quartier: document.getElementById('mz-quartier').value.trim()||'—', radius:+document.getElementById('mz-radius').value||300, notify:'security_residents', custom:true, buildings:[] });
    document.getElementById('zone-list').innerHTML = zoneListHTML();
    wireZoneRows();
    closeModal();
    toast('good','Zone ajoutée', name);
  });
}
function openAddMemberModal(){
  openModal(`
    <div class="modal-head"><div><h3>Ajouter un membre</h3><p>Accès au tableau de bord Sentinel Sécurité SN</p></div>
      <button class="icon-btn" onclick="closeModal()"><svg class="icon"><use href="#i-x"/></svg></button></div>
    <div class="modal-body">
      <div class="field-group"><label class="label-sm">Nom complet</label><input class="input" id="mm-name" placeholder="Ex. Cheikh Ba"></div>
      <div class="field-group"><label class="label-sm">Email</label><input class="input" id="mm-email" type="email" placeholder="prenom.nom@sentinel-securite.sn"></div>
      <div class="field-group"><label class="label-sm">Rôle</label>
        <select class="input" id="mm-role">${TEAM_ROLE_OPTIONS.map(r=>`<option value="${r}">${r}</option>`).join('')}</select>
      </div>
    </div>
    <div class="modal-foot"><button class="btn" onclick="closeModal()">Annuler</button><button class="btn btn-primary" id="mm-submit">Ajouter</button></div>
  `);
  document.getElementById('mm-submit').addEventListener('click', () => {
    const name = document.getElementById('mm-name').value.trim();
    const email = document.getElementById('mm-email').value.trim();
    if (!name || !email){ toast('warn','Champs requis','Nom et email sont nécessaires.'); return; }
    const role = document.getElementById('mm-role').value;
    STATE.settings.team.push({ name, email, role });
    document.getElementById('team-list').innerHTML = teamListHTML();
    wireTeamRows();
    logAudit('TENANT OWNER', 'a ajouté', `${name} (${role})`, 'i-user');
    closeModal();
    toast('good','Membre ajouté', name);
  });
}

/* ============================================================
   PLATFORM ADMIN — overview
   ============================================================ */
const PLAN_CLASS = {STARTER:'plan-starter', BUSINESS:'plan-business', ENTERPRISE:'plan-enterprise', PUBLIC:'plan-public'};
const TENANT_PLAN_LIMITS = {STARTER:{sites:1,users:100,agents:5}, BUSINESS:{sites:10,users:1000,agents:50}, ENTERPRISE:{sites:999,users:99999,agents:9999}};
let sysHealth = { api:99.98, gateway:99.95, workers:99.9, db:99.99, redis:99.97 };
function jitterHealth(){ Object.keys(sysHealth).forEach(k => { sysHealth[k] = Math.min(100, Math.max(98.5, sysHealth[k] + rand(-0.02,0.02))); }); }

function renderAdminOverview(){
  const tenants = STATE.tenants;
  const activeUsers = tenants.reduce((s,t)=>s+t.users,0);
  const activeSites = tenants.reduce((s,t)=>s+t.sites,0);
  const alertsToday = STATE.incidents.length + tenants.length*randi(40,90);
  const critToday = activeIncidents().filter(i=>i.level===3).length + randi(8,40);
  const avgResp = STATE.responseTimes.length ? fmtMMSS(STATE.responseTimes.reduce((a,b)=>a+b,0)/STATE.responseTimes.length) : '03:42';

  document.getElementById('main').innerHTML = `
    <div class="view-head">
      <div><h1>Wallu Platform — vue d'ensemble</h1><p>Tous les tenants · multi-résidence · multi-région</p></div>
      <div class="view-actions"><button class="btn btn-primary" id="new-tenant-btn"><svg class="icon icon-sm"><use href="#i-plus"/></svg>Nouveau tenant</button></div>
    </div>
    <div class="stat-row">
      <div class="stat-tile"><div class="label">Tenants</div><div class="value tnum">${tenants.length}</div><div class="delta up">+2 ce mois</div></div>
      <div class="stat-tile"><div class="label">Utilisateurs actifs</div><div class="value tnum">${activeUsers.toLocaleString('fr-FR')}</div></div>
      <div class="stat-tile"><div class="label">Sites actifs</div><div class="value tnum">${activeSites}</div></div>
      <div class="stat-tile accent-warn"><div class="label">Alertes aujourd'hui</div><div class="value tnum">${alertsToday}</div></div>
      <div class="stat-tile accent-crit"><div class="label">Alertes critiques</div><div class="value tnum">${critToday}</div></div>
      <div class="stat-tile accent-brand"><div class="label">Réponse moyenne</div><div class="value tnum">${avgResp}</div></div>
      <div class="stat-tile accent-good"><div class="label">Disponibilité API</div><div class="value tnum">${sysHealth.api.toFixed(2)}%</div></div>
    </div>
    <div class="split" style="grid-template-columns:1.4fr 1fr">
      <div class="card">
        <div class="card-head"><h3>Répartition par plan</h3><span class="sub">${tenants.length} tenants</span></div>
        <div class="card-pad chart-box"><canvas id="c-plan"></canvas></div>
      </div>
      <div class="card">
        <div class="card-head"><h3>Activité récente</h3></div>
        <div class="audit-list card-pad" id="admin-recent" style="max-height:270px;overflow-y:auto"></div>
      </div>
    </div>`;
  destroyCharts();
  const styles = getComputedStyle(document.body);
  const planCounts = {};
  tenants.forEach(t=>planCounts[t.plan]=(planCounts[t.plan]||0)+1);
  charts.plan = mkChart(document.getElementById('c-plan'), {
    type:'doughnut',
    data:{ labels:Object.keys(planCounts), datasets:[{data:Object.values(planCounts),
      backgroundColor:[styles.getPropertyValue('--assist').trim(), styles.getPropertyValue('--accent-500').trim(), styles.getPropertyValue('--warn').trim(), styles.getPropertyValue('--good').trim()],
      borderWidth:0 }]},
    options:{ plugins:{legend:{position:'bottom', labels:{boxWidth:10, color:styles.getPropertyValue('--text-muted').trim()}}}, cutout:'62%' }
  });
  fillAuditList('admin-recent', STATE.auditLog);
  document.getElementById('new-tenant-btn').addEventListener('click', openNewTenantModal);
}

/* ============================================================
   PLATFORM ADMIN — tenants
   ============================================================ */
function renderTenants(){
  let list = STATE.tenants;
  if (STATE.searchTerm){
    const t = STATE.searchTerm.toLowerCase();
    list = list.filter(x=>x.name.toLowerCase().includes(t));
  }
  document.getElementById('main').innerHTML = `
    <div class="view-head"><div><h1>Tenants</h1><p>Sociétés de sécurité clientes de la plateforme</p></div>
      <div class="view-actions"><button class="btn btn-primary" id="new-tenant-btn"><svg class="icon icon-sm"><use href="#i-plus"/></svg>Ajouter un tenant</button></div>
    </div>
    <div class="card">
      <div class="table-wrap"><table>
        <thead><tr><th>Tenant</th><th>Plan</th><th>Statut</th><th>Sites</th><th>Utilisateurs</th><th>Agents</th><th>Client depuis</th></tr></thead>
        <tbody>
        ${list.map(t=>`
          <tr data-tenant="${t.id}">
            <td class="cell-strong">${escapeHtml(t.name)}</td>
            <td><span class="plan-badge ${PLAN_CLASS[t.plan]}">${t.plan}</span></td>
            <td><span class="status-pill"><span class="status-dot ${t.status==='active'?'on':t.status==='trial'?'busy':'off'}"></span>${t.status}</span></td>
            <td class="tnum">${t.sites}</td>
            <td class="tnum">${t.users.toLocaleString('fr-FR')}</td>
            <td class="tnum">${t.agents}</td>
            <td class="cell-muted">${new Date(t.createdAt).toLocaleDateString('fr-FR')}</td>
          </tr>`).join('')}
        </tbody>
      </table></div>
    </div>`;
  document.querySelectorAll('#main [data-tenant]').forEach(r=>r.addEventListener('click',()=>openTenantDetail(r.dataset.tenant)));
  document.getElementById('new-tenant-btn').addEventListener('click', openNewTenantModal);
}

/* ============================================================
   PLATFORM ADMIN — tenant detail (full control)
   ------------------------------------------------------------
   Inspired by the "manage this customer" org page of platforms like
   Stripe, Auth0 or Salesforce: a Platform Admin doesn't just see a
   read-only summary, they get a real, tabbed console over everything
   that belongs to the tenant — its sites/clients, its residents, its
   team, its settings, its billing — with the same edit/add/remove
   controls the tenant's own owner would have from inside Control
   Center. The Sentinel tenant (the one Control Center is scoped to)
   shares its actual sites/team/settings objects with Control Center
   itself, so editing from either side is instantly reflected in both.
   ============================================================ */
const TENANT_TABS = [
  ['overview','Aperçu','i-chart'],
  ['sites','Sites & clients','i-building'],
  ['residents','Résidents','i-user'],
  ['team','Équipe','i-agent'],
  ['settings','Paramètres','i-gear'],
  ['billing','Facturation','i-receipt'],
  ['audit','Activité','i-list'],
];
let tenantDetailTab = 'overview';
let tenantResidentSearch = '';
function openTenantDetail(id){
  STATE.activeTenantId = id;
  tenantDetailTab = 'overview';
  tenantResidentSearch = '';
  goTo('admin:tenant-detail');
}
function renderTenantDetail(){
  const t = STATE.tenants.find(x=>x.id===STATE.activeTenantId);
  if (!t){ goTo('admin:tenants'); return; }
  document.getElementById('main').innerHTML = `
    <div class="view-head">
      <div>
        <button class="btn btn-ghost btn-sm" id="td-back" style="margin-bottom:10px;padding-left:0"><svg class="icon icon-sm" style="transform:rotate(180deg)"><use href="#i-arrow"/></svg>Tous les tenants</button>
        <h1>${escapeHtml(t.name)}</h1>
        <p><span class="plan-badge ${PLAN_CLASS[t.plan]}">${t.plan}</span> <span class="status-pill" style="margin-left:6px"><span class="status-dot ${t.status==='active'?'on':t.status==='trial'?'busy':'off'}"></span>${t.status}</span> <span class="mono cell-muted" style="margin-left:8px">${t.id}</span></p>
      </div>
      <div class="view-actions">
        ${t.real ? `<span class="status-pill" title="Ce tenant alimente la simulation Control Center"><svg class="icon icon-sm"><use href="#i-radar"/></svg>Tenant actif de la démo</span>` : ''}
        ${t.status==='suspended'
          ? `<button class="btn" style="border-color:var(--good);color:var(--good)" id="td-toggle-status">Réactiver</button>`
          : `<button class="btn btn-danger" id="td-toggle-status">Suspendre</button>`}
      </div>
    </div>
    <div class="chip-row" style="margin-bottom:16px" id="td-tabs">
      ${TENANT_TABS.map(([key,label,icon])=>`<button class="chip ${tenantDetailTab===key?'active':''}" data-tab="${key}"><svg class="icon icon-sm" style="width:12px;height:12px;display:inline;vertical-align:-2px"><use href="#${icon}"/></svg> ${label}</button>`).join('')}
    </div>
    <div id="td-body">${tenantTabHTML(t, tenantDetailTab)}</div>`;
  document.getElementById('td-back').addEventListener('click', () => goTo('admin:tenants'));
  document.getElementById('td-toggle-status').addEventListener('click', () => toggleTenantStatus(t.id));
  document.getElementById('td-tabs').querySelectorAll('.chip').forEach(c => c.addEventListener('click', () => { tenantDetailTab = c.dataset.tab; renderTenantDetail(); }));
  wireTenantTab(t, tenantDetailTab);
}
function tenantTabHTML(t, tab){
  switch(tab){
    case 'overview': return tenantOverviewHTML(t);
    case 'sites': return tenantSitesHTML(t);
    case 'residents': return tenantResidentsHTML(t);
    case 'team': return tenantTeamHTML(t);
    case 'settings': return tenantSettingsHTML(t);
    case 'billing': return tenantBillingHTML(t);
    case 'audit': return tenantAuditHTML(t);
    default: return '';
  }
}
function wireTenantTab(t, tab){
  switch(tab){
    case 'overview': return wireTenantOverview(t);
    case 'sites': return wireTenantSites(t);
    case 'residents': return wireTenantResidents(t);
    case 'team': return wireTenantTeam(t);
    case 'settings': return wireTenantSettings(t);
    case 'billing': return wireTenantBilling(t);
    case 'audit': return fillAuditList('td-audit-list', t.activityLog);
  }
}

/* ---- Aperçu ---- */
function tenantOverviewHTML(t){
  const lim = TENANT_PLAN_LIMITS[t.plan] || TENANT_PLAN_LIMITS.BUSINESS;
  const residentCount = tenantResidentCount(t);
  return `
    <div class="grid-2" style="align-items:start">
      <div class="setting-section">
        <div class="card card-pad">
          <h3>Informations</h3>
          <div class="hint">${t.real ? "Partagé avec Control Center → Paramètres — toute modification ici s'y reflète immédiatement." : 'Coordonnées de la société cliente.'}</div>
          <div class="field-row" style="margin-bottom:12px">
            <div class="field-group"><label class="label-sm">Nom de la société</label><input class="input" id="td-name" value="${escapeHtml(t.name)}"></div>
            <div class="field-group"><label class="label-sm">Plan</label>
              <select class="input" id="td-plan">${['STARTER','BUSINESS','ENTERPRISE'].map(p=>`<option value="${p}" ${t.plan===p?'selected':''}>${p}</option>`).join('')}</select>
            </div>
          </div>
          <div class="field-row" style="margin-bottom:14px">
            <div class="field-group"><label class="label-sm">Email de contact</label><input class="input" id="td-email" value="${escapeHtml(t.settings.contactEmail)}"></div>
            <div class="field-group"><label class="label-sm">Téléphone de contact</label><input class="input" id="td-phone" value="${escapeHtml(t.settings.contactPhone)}"></div>
          </div>
          <button class="btn btn-primary" id="td-save-info"><svg class="icon icon-sm"><use href="#i-check"/></svg>Enregistrer</button>
        </div>
      </div>
      <div class="setting-section">
        <div class="card card-pad">
          <h3>Utilisation</h3>
          <div class="kv" style="margin-bottom:4px"><dt>Sites</dt><dd>${t.sites} / ${lim.sites===999?'illimité':lim.sites}</dd></div>
          <div class="progress" style="margin-bottom:10px"><i style="width:${Math.min(100,t.sites/Math.min(lim.sites,50)*100)}%"></i></div>
          <div class="kv" style="margin-bottom:4px"><dt>Utilisateurs</dt><dd>${t.users.toLocaleString('fr-FR')} / ${lim.users===99999?'illimité':lim.users.toLocaleString('fr-FR')}</dd></div>
          <div class="progress" style="margin-bottom:10px"><i style="width:${Math.min(100,t.users/lim.users*100)}%"></i></div>
          <div class="kv" style="margin-bottom:4px"><dt>Agents</dt><dd>${t.agents} / ${lim.agents===9999?'illimité':lim.agents}</dd></div>
          <div class="progress"><i style="width:${Math.min(100,t.agents/lim.agents*100)}%"></i></div>
        </div>
      </div>
    </div>
    <div class="stat-row" style="margin-top:16px">
      <div class="stat-tile"><div class="label"><svg class="icon icon-sm"><use href="#i-building"/></svg>Sites</div><div class="value tnum">${t.sites}</div></div>
      <div class="stat-tile"><div class="label"><svg class="icon icon-sm"><use href="#i-agent"/></svg>Équipe</div><div class="value tnum">${t.team.length}</div></div>
      <div class="stat-tile"><div class="label"><svg class="icon icon-sm"><use href="#i-user"/></svg>Résidents</div><div class="value tnum">${residentCount}</div></div>
      <div class="stat-tile"><div class="label"><svg class="icon icon-sm"><use href="#i-clock"/></svg>Client depuis</div><div class="value" style="font-size:14px">${new Date(t.createdAt).toLocaleDateString('fr-FR')}</div></div>
    </div>`;
}
function wireTenantOverview(t){
  document.getElementById('td-save-info').addEventListener('click', () => {
    const name = document.getElementById('td-name').value.trim();
    if (!name){ toast('warn','Nom requis','Merci de nommer la société.'); return; }
    const oldPlan = t.plan;
    t.name = name;
    t.plan = document.getElementById('td-plan').value;
    t.settings.contactEmail = document.getElementById('td-email').value.trim();
    t.settings.contactPhone = document.getElementById('td-phone').value.trim();
    if (t.real) t.settings.orgName = name;
    logTenantActivity(t, 'a mis à jour les informations de', t.name, 'i-gear');
    logAudit('PLATFORM ADMIN', 'a mis à jour le tenant', t.name, 'i-gear');
    if (t.plan !== oldPlan){ logTenantActivity(t, `a changé le plan (${oldPlan} → ${t.plan}) de`, t.name, 'i-card'); }
    toast('good','Tenant mis à jour', t.name);
    renderTenantDetail();
  });
}

/* ---- Sites & clients ---- */
function tenantSitesHTML(t){
  return `
    <div class="setting-section">
      <div class="card card-pad">
        <h3>Sites &amp; clients</h3>
        <div class="hint">${t.real ? "Résidences réelles de la simulation Control Center — ajustables aussi depuis Paramètres → Geofencing." : 'Propriétés protégées par ce tenant.'}</div>
        <div id="td-site-list">${tenantSiteListHTML(t)}</div>
        <button class="btn btn-sm" id="td-add-site" style="margin-top:10px"><svg class="icon icon-sm"><use href="#i-plus"/></svg>Ajouter un site</button>
      </div>
    </div>`;
}
function tenantSiteListHTML(t){
  if (!t.siteRecords.length) return `<div class="empty-note">Aucun site pour l'instant.</div>`;
  return t.siteRecords.map((z,i) => `
    <div class="zone-row">
      <div class="zn">${escapeHtml(z.name)}<span class="q">${escapeHtml(z.quartier)} · ${z.buildings.reduce((s,b)=>s+b.apts.length,0)} unités</span></div>
      <div class="field-group" style="width:110px"><label class="label-sm">Rayon (m)</label><input class="input td-site-radius" data-i="${i}" type="number" min="50" step="50" value="${z.radius}"></div>
      <div class="field-group" style="width:200px"><label class="label-sm">Notifie</label>
        <select class="input td-site-notify" data-i="${i}">
          <option value="security_residents" ${z.notify==='security_residents'?'selected':''}>Sécurité + résidents proches</option>
          <option value="security_only" ${z.notify==='security_only'?'selected':''}>Sécurité seule</option>
        </select>
      </div>
      <button class="icon-btn td-site-remove" data-i="${i}" title="Retirer" style="margin-top:16px"><svg class="icon icon-sm"><use href="#i-x"/></svg></button>
    </div>`).join('');
}
function wireTenantSites(t){
  document.querySelectorAll('.td-site-radius').forEach(inp => inp.addEventListener('change', (e) => {
    t.siteRecords[+e.target.dataset.i].radius = Math.max(50, +e.target.value || 300);
    toast('good','Site mis à jour', t.siteRecords[+e.target.dataset.i].name);
  }));
  document.querySelectorAll('.td-site-notify').forEach(sel => sel.addEventListener('change', (e) => {
    t.siteRecords[+e.target.dataset.i].notify = e.target.value;
  }));
  document.querySelectorAll('.td-site-remove').forEach(btn => btn.addEventListener('click', (e) => {
    const i = +e.currentTarget.dataset.i;
    if (t.real){ toast('warn','Site protégé','Les résidences de la démo Control Center ne peuvent pas être supprimées ici.'); return; }
    const z = t.siteRecords[i];
    t.siteRecords.splice(i,1);
    document.getElementById('td-site-list').innerHTML = tenantSiteListHTML(t);
    wireTenantSites(t);
    logTenantActivity(t, 'a retiré le site', z.name, 'i-building');
    toast('good','Site retiré', z.name);
  }));
  document.getElementById('td-add-site').addEventListener('click', () => openAddTenantSiteModal(t));
}
function openAddTenantSiteModal(t){
  openModal(`
    <div class="modal-head"><div><h3>Nouveau site</h3><p>Propriété protégée par ${escapeHtml(t.name)}</p></div>
      <button class="icon-btn" onclick="closeModal()"><svg class="icon"><use href="#i-x"/></svg></button></div>
    <div class="modal-body">
      <div class="field-group"><label class="label-sm">Nom du site</label><input class="input" id="ts-name" placeholder="Ex. Résidence Horizon"></div>
      <div class="field-row">
        <div class="field-group"><label class="label-sm">Quartier</label><input class="input" id="ts-quartier" placeholder="Ex. Almadies"></div>
        <div class="field-group"><label class="label-sm">Rayon (m)</label><input class="input" id="ts-radius" type="number" min="50" step="50" value="300"></div>
      </div>
    </div>
    <div class="modal-foot"><button class="btn" onclick="closeModal()">Annuler</button><button class="btn btn-primary" id="ts-submit">Ajouter le site</button></div>
  `);
  document.getElementById('ts-submit').addEventListener('click', () => {
    const name = document.getElementById('ts-name').value.trim();
    if (!name){ toast('warn','Nom requis','Merci de nommer le site.'); return; }
    t.siteRecords.push({ id: uid('SITE'), name, quartier: document.getElementById('ts-quartier').value.trim()||'—', radius:+document.getElementById('ts-radius').value||300, notify:'security_residents', buildings:[{id:'A',apts:[]}] });
    document.getElementById('td-site-list').innerHTML = tenantSiteListHTML(t);
    wireTenantSites(t);
    logTenantActivity(t, 'a ajouté le site', name, 'i-building');
    closeModal();
    toast('good','Site ajouté', name);
  });
}

/* ---- Résidents ---- */
function tenantResidentsHTML(t){
  const rows = [];
  t.siteRecords.forEach(site => site.buildings.forEach(b => b.apts.forEach(a => rows.push({ ...a, site: site.name, building: b.id }))));
  const term = tenantResidentSearch.trim().toLowerCase();
  const filtered = term ? rows.filter(r => [r.resident,r.unit,r.site,r.phone].join(' ').toLowerCase().includes(term)) : rows;
  return `
    <div class="setting-section">
      <div class="card card-pad">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:10px;flex-wrap:wrap">
          <div><h3 style="margin-bottom:2px">Résidents</h3><div class="hint" style="margin:0">${rows.length} résident(s) recensé(s) sur ${t.siteRecords.length} site(s).</div></div>
          <input class="input" id="td-resident-search" placeholder="Rechercher un résident, une unité…" style="max-width:240px" value="${escapeHtml(tenantResidentSearch)}">
        </div>
        <div class="table-wrap"><table>
          <thead><tr><th>Résident</th><th>Unité</th><th>Site</th><th>Téléphone</th><th></th></tr></thead>
          <tbody>
            ${filtered.map(r=>`<tr>
              <td class="cell-strong">${highlightMatch(r.resident, tenantResidentSearch)}</td>
              <td class="mono cell-muted">${highlightMatch(r.unit, tenantResidentSearch)}</td>
              <td class="cell-muted">${escapeHtml(r.site)}</td>
              <td class="mono cell-muted">${r.phone}</td>
              <td>${t.real ? '' : `<button class="icon-btn td-resident-remove" data-unit="${escapeHtml(r.unit)}" data-site="${escapeHtml(r.site)}" title="Retirer"><svg class="icon icon-sm"><use href="#i-x"/></svg></button>`}</td>
            </tr>`).join('') || `<tr><td colspan="5"><div class="empty-note">Aucun résident ne correspond.</div></td></tr>`}
          </tbody>
        </table></div>
        ${t.real ? `<div class="hint" style="margin-top:10px">Résidents réels de Control Center — gérés depuis Résidents &amp; sites, lecture seule ici.</div>` : `<button class="btn btn-sm" id="td-add-resident" style="margin-top:10px"><svg class="icon icon-sm"><use href="#i-plus"/></svg>Ajouter un résident</button>`}
      </div>
    </div>`;
}
function wireTenantResidents(t){
  const search = document.getElementById('td-resident-search');
  search.addEventListener('input', (e) => { tenantResidentSearch = e.target.value; renderTenantDetail(); });
  setTimeout(() => { search.focus(); search.selectionStart = search.selectionEnd = search.value.length; }, 0);
  document.querySelectorAll('.td-resident-remove').forEach(btn => btn.addEventListener('click', (e) => {
    const { unit, site } = e.currentTarget.dataset;
    const siteRec = t.siteRecords.find(s => s.name === site);
    if (!siteRec) return;
    for (const b of siteRec.buildings){
      const idx = b.apts.findIndex(a => a.unit === unit);
      if (idx !== -1){ const removed = b.apts.splice(idx,1)[0]; logTenantActivity(t, 'a retiré le résident', `${removed.resident} (${unit})`, 'i-user'); toast('good','Résident retiré', removed.resident); break; }
    }
    renderTenantDetail();
  }));
  const addBtn = document.getElementById('td-add-resident');
  if (addBtn) addBtn.addEventListener('click', () => openAddTenantResidentModal(t));
}
function openAddTenantResidentModal(t){
  if (!t.siteRecords.length){ toast('warn','Aucun site','Ajoutez d’abord un site pour ce tenant.'); return; }
  openModal(`
    <div class="modal-head"><div><h3>Nouveau résident</h3><p>Ajouter un occupant à un site de ${escapeHtml(t.name)}</p></div>
      <button class="icon-btn" onclick="closeModal()"><svg class="icon"><use href="#i-x"/></svg></button></div>
    <div class="modal-body">
      <div class="field-group"><label class="label-sm">Site</label>
        <select class="input" id="tr-site">${t.siteRecords.map((s,i)=>`<option value="${i}">${escapeHtml(s.name)}</option>`).join('')}</select>
      </div>
      <div class="field-row">
        <div class="field-group"><label class="label-sm">Nom du résident</label><input class="input" id="tr-name" placeholder="Ex. Sokhna Dieng"></div>
        <div class="field-group"><label class="label-sm">Unité</label><input class="input" id="tr-unit" placeholder="Ex. A-204"></div>
      </div>
      <div class="field-group"><label class="label-sm">Téléphone</label><input class="input" id="tr-phone" placeholder="+221 7X XXX XX XX"></div>
    </div>
    <div class="modal-foot"><button class="btn" onclick="closeModal()">Annuler</button><button class="btn btn-primary" id="tr-submit">Ajouter</button></div>
  `);
  document.getElementById('tr-submit').addEventListener('click', () => {
    const name = document.getElementById('tr-name').value.trim();
    const unit = document.getElementById('tr-unit').value.trim();
    if (!name || !unit){ toast('warn','Champs requis','Nom et unité sont nécessaires.'); return; }
    const site = t.siteRecords[+document.getElementById('tr-site').value];
    if (!site.buildings.length) site.buildings.push({ id:'A', apts:[] });
    site.buildings[0].apts.push({ unit, resident:name, phone: document.getElementById('tr-phone').value.trim() || randomPhone() });
    logTenantActivity(t, 'a ajouté le résident', `${name} (${unit})`, 'i-user');
    closeModal();
    toast('good','Résident ajouté', name);
    renderTenantDetail();
  });
}

/* ---- Équipe ---- */
function tenantTeamHTML(t){
  return `
    <div class="setting-section">
      <div class="card card-pad">
        <h3>Équipe</h3>
        <div class="hint">${t.real ? "Partagée avec Control Center → Paramètres → Équipe &amp; rôles — les changements sont visibles des deux côtés." : 'Membres avec un accès au tableau de bord de ce tenant.'}</div>
        <div id="td-team-list">${tenantTeamListHTML(t)}</div>
        <button class="btn btn-sm" id="td-add-member" style="margin-top:10px"><svg class="icon icon-sm"><use href="#i-plus"/></svg>Ajouter un membre</button>
      </div>
    </div>`;
}
function tenantTeamListHTML(t){
  if (!t.team.length) return `<div class="empty-note">Aucun membre pour l'instant.</div>`;
  return t.team.map((m,i) => `
    <div class="team-row">
      <div class="avatar">${m.name.split(' ').map(w=>w[0]).slice(0,2).join('')}</div>
      <div class="who"><div class="n">${escapeHtml(m.name)}</div><div class="e">${escapeHtml(m.email)}</div></div>
      <span class="tag">${m.role}</span>
      <button class="icon-btn td-team-remove" data-i="${i}" title="Retirer"><svg class="icon icon-sm"><use href="#i-x"/></svg></button>
    </div>`).join('');
}
function wireTenantTeam(t){
  document.querySelectorAll('.td-team-remove').forEach(btn => btn.addEventListener('click', (e) => {
    const i = +e.currentTarget.dataset.i;
    const m = t.team[i];
    t.team.splice(i,1);
    document.getElementById('td-team-list').innerHTML = tenantTeamListHTML(t);
    wireTenantTeam(t);
    logTenantActivity(t, 'a retiré', `${m.name} (${m.role})`, 'i-user');
    if (t.real) logAudit('PLATFORM ADMIN', 'a retiré', `${m.name} (${m.role}) de ${t.name}`, 'i-user');
    toast('good','Membre retiré', m.name);
  }));
  document.getElementById('td-add-member').addEventListener('click', () => openAddTenantMemberModal(t));
}
function openAddTenantMemberModal(t){
  openModal(`
    <div class="modal-head"><div><h3>Ajouter un membre</h3><p>Accès au tableau de bord de ${escapeHtml(t.name)}</p></div>
      <button class="icon-btn" onclick="closeModal()"><svg class="icon"><use href="#i-x"/></svg></button></div>
    <div class="modal-body">
      <div class="field-group"><label class="label-sm">Nom complet</label><input class="input" id="tm-name" placeholder="Ex. Cheikh Ba"></div>
      <div class="field-group"><label class="label-sm">Email</label><input class="input" id="tm-email" type="email" placeholder="prenom.nom@exemple.sn"></div>
      <div class="field-group"><label class="label-sm">Rôle</label>
        <select class="input" id="tm-role">${TEAM_ROLE_OPTIONS.map(r=>`<option value="${r}">${r}</option>`).join('')}</select>
      </div>
    </div>
    <div class="modal-foot"><button class="btn" onclick="closeModal()">Annuler</button><button class="btn btn-primary" id="tm-submit">Ajouter</button></div>
  `);
  document.getElementById('tm-submit').addEventListener('click', () => {
    const name = document.getElementById('tm-name').value.trim();
    const email = document.getElementById('tm-email').value.trim();
    if (!name || !email){ toast('warn','Champs requis','Nom et email sont nécessaires.'); return; }
    const role = document.getElementById('tm-role').value;
    t.team.push({ name, email, role });
    document.getElementById('td-team-list').innerHTML = tenantTeamListHTML(t);
    wireTenantTeam(t);
    logTenantActivity(t, 'a ajouté', `${name} (${role})`, 'i-user');
    if (t.real) logAudit('PLATFORM ADMIN', 'a ajouté', `${name} (${role}) à ${t.name}`, 'i-user');
    closeModal();
    toast('good','Membre ajouté', name);
  });
}

/* ---- Paramètres ---- */
function tenantSettingsHTML(t){
  const s = t.settings;
  return `
    <div class="grid-2" style="align-items:start">
      <div class="setting-section">
        <div class="card card-pad">
          <h3>Canaux de notification</h3>
          <div class="hint">Escalade automatique en cas d'échec du canal précédent.</div>
          <div class="setting-row"><div class="meta"><div class="t">Push (FCM / APNS)</div><div class="d">Canal principal, tous niveaux</div></div>
            <label class="switch"><input type="checkbox" id="td-chan-push" ${s.channels.push?'checked':''}><span class="track"><span class="thumb"></span></span></label></div>
          <div class="setting-row"><div class="meta"><div class="t">SMS de secours</div><div class="d">Si le push échoue plus de <b class="mono">${s.channels.smsThreshold}s</b></div></div>
            <label class="switch"><input type="checkbox" id="td-chan-sms" ${s.channels.sms?'checked':''}><span class="track"><span class="thumb"></span></span></label></div>
          <div class="setting-row"><div class="meta"><div class="t">Appel vocal</div><div class="d">Dernier recours, urgence critique uniquement</div></div>
            <label class="switch"><input type="checkbox" id="td-chan-voice" ${s.channels.voice?'checked':''}><span class="track"><span class="thumb"></span></span></label></div>
        </div>
      </div>
      <div class="setting-section">
        <div class="card card-pad">
          <h3>Escalade &amp; confidentialité</h3>
          <div class="setting-row"><div class="meta"><div class="t"><svg class="icon icon-sm"><use href="#i-globe"/></svg>Public Safety Gateway</div><div class="d">${s.publicSafetyGateway?'Connecté — transmission active':'Non connecté'}</div></div>
            <label class="switch"><input type="checkbox" id="td-chan-gateway" ${s.publicSafetyGateway?'checked':''}><span class="track"><span class="thumb"></span></span></label></div>
          <div class="setting-row"><div class="meta"><div class="t"><svg class="icon icon-sm"><use href="#i-lock"/></svg>Conserver la position après clôture</div><div class="d">Politique de confidentialité (Loi n°2008-12, CDP)</div></div>
            <label class="switch"><input type="checkbox" id="td-chan-retain" ${s.retainLocationAfterClose?'checked':''}><span class="track"><span class="thumb"></span></span></label></div>
        </div>
      </div>
    </div>`;
}
function wireTenantSettings(t){
  const s = t.settings;
  const chanMap = { 'td-chan-push':'push', 'td-chan-sms':'sms', 'td-chan-voice':'voice' };
  Object.entries(chanMap).forEach(([id,key]) => document.getElementById(id).addEventListener('change', (e) => {
    s.channels[key] = e.target.checked;
    logTenantActivity(t, `a ${e.target.checked?'activé':'désactivé'} le canal`, {push:'Push',sms:'SMS de secours',voice:'Appel vocal'}[key], 'i-radar');
    toast(e.target.checked?'good':'warn', e.target.checked?'Canal activé':'Canal désactivé', {push:'Push',sms:'SMS de secours',voice:'Appel vocal'}[key]);
  }));
  document.getElementById('td-chan-gateway').addEventListener('change', (e) => {
    s.publicSafetyGateway = e.target.checked;
    logTenantActivity(t, e.target.checked?'a activé':'a désactivé', 'Public Safety Gateway', 'i-globe');
    toast(e.target.checked?'warn':'good', e.target.checked?'Gateway activée':'Gateway désactivée', t.name);
    renderTenantDetail();
  });
  document.getElementById('td-chan-retain').addEventListener('change', (e) => {
    s.retainLocationAfterClose = e.target.checked;
    logTenantActivity(t, e.target.checked?'a activé':'a désactivé', 'la conservation de position après clôture', 'i-lock');
    toast('good','Paramètre mis à jour', t.name);
  });
}

/* ---- Facturation ---- */
function tenantBillingHTML(t){
  return `
    <div class="setting-section">
      <div class="card card-pad">
        <h3>Facturation</h3>
        <dl class="kv" style="margin-bottom:14px">
          <dt>Plan</dt><dd><span class="plan-badge ${PLAN_CLASS[t.plan]}">${t.plan}</span></dd>
          <dt>Client depuis</dt><dd>${new Date(t.createdAt).toLocaleDateString('fr-FR')}</dd>
          <dt>Prochaine échéance</dt><dd>${new Date(Date.now()+randi(3,28)*86400000).toLocaleDateString('fr-FR')}</dd>
          <dt>Statut paiement</dt><dd><span style="color:var(--good)">à jour</span></dd>
        </dl>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-primary" id="td-change-plan"><svg class="icon icon-sm"><use href="#i-card"/></svg>Changer de plan</button>
          <button class="btn" id="td-view-invoices">Voir les factures</button>
        </div>
      </div>
    </div>`;
}
function wireTenantBilling(t){
  document.getElementById('td-change-plan').addEventListener('click', () => { tenantDetailTab = 'overview'; renderTenantDetail(); });
  document.getElementById('td-view-invoices').addEventListener('click', () => toast('warn','Action désactivée dans la démo','La facturation détaillée serait connectée à Stripe/PayDunya en production.'));
}

/* ---- Activité (audit spécifique au tenant) ---- */
function tenantAuditHTML(t){
  return `
    <div class="setting-section">
      <div class="card card-pad">
        <h3>Activité récente</h3>
        <div class="hint">Actions effectuées sur ce tenant depuis Platform Admin.${t.real ? ' Le journal d’audit complet de Control Center reste visible dans Journal d’audit.' : ''}</div>
        <div class="audit-list" id="td-audit-list"></div>
      </div>
    </div>`;
}

function toggleTenantStatus(id){
  const t = STATE.tenants.find(x=>x.id===id); if (!t) return;
  t.status = t.status==='suspended' ? 'active' : 'suspended';
  logAudit('PLATFORM ADMIN', t.status==='suspended'?'a suspendu le tenant':'a réactivé le tenant', t.name, 'i-lock');
  logTenantActivity(t, t.status==='suspended'?'a suspendu ce tenant':'a réactivé ce tenant', t.name, 'i-lock');
  toast(t.status==='suspended'?'warn':'good', t.status==='suspended'?'Tenant suspendu':'Tenant réactivé', t.name);
  if (['admin:tenants','admin:overview','admin:tenant-detail'].includes(STATE.view)) refreshCurrentView();
}
function openNewTenantModal(){
  openModal(`
    <div class="modal-head"><div><h3>Nouveau tenant</h3><p>Créer une société de sécurité cliente de la plateforme</p></div>
      <button class="icon-btn" onclick="closeModal()"><svg class="icon"><use href="#i-x"/></svg></button></div>
    <div class="modal-body">
      <div class="field-group"><label class="label-sm">Nom de la société</label><input class="input" id="nt-name" placeholder="Ex. Teranga Protection"></div>
      <div class="field-row">
        <div class="field-group"><label class="label-sm">Plan</label>
          <select class="input" id="nt-plan">
            <option value="STARTER">Starter</option>
            <option value="BUSINESS" selected>Business</option>
            <option value="ENTERPRISE">Enterprise</option>
          </select>
        </div>
        <div class="field-group"><label class="label-sm">Statut initial</label>
          <select class="input" id="nt-status">
            <option value="trial" selected>Essai (trial)</option>
            <option value="active">Actif</option>
          </select>
        </div>
      </div>
      <div class="field-row">
        <div class="field-group"><label class="label-sm">Sites de départ</label><input class="input" id="nt-sites" type="number" min="0" value="1"></div>
        <div class="field-group"><label class="label-sm">Utilisateurs estimés</label><input class="input" id="nt-users" type="number" min="1" value="50"></div>
      </div>
    </div>
    <div class="modal-foot"><button class="btn" onclick="closeModal()">Annuler</button><button class="btn btn-primary" id="nt-submit">Créer le tenant</button></div>
  `);
  document.getElementById('nt-submit').addEventListener('click', () => {
    const name = document.getElementById('nt-name').value.trim();
    if (!name){ toast('warn','Nom requis','Merci de nommer la société.'); return; }
    const siteCount = Math.max(0, Math.min(8, +document.getElementById('nt-sites').value || 0));
    const siteRecords = Array.from({length:siteCount}, genSite);
    const tenant = {
      id: uid('TEN'), name,
      plan: document.getElementById('nt-plan').value,
      status: document.getElementById('nt-status').value,
      users: Math.max(1, +document.getElementById('nt-users').value || 1),
      agents: Math.max(1, Math.round((+document.getElementById('nt-users').value || 1) / 15)),
      get sites(){ return this.siteRecords.length; },
      siteRecords,
      team: genTeam(`${slugify(name)}.sn`),
      settings: { orgName:name, contactEmail:`contact@${slugify(name)}.sn`, contactPhone: randomPhone(), channels:{push:true,sms:true,smsThreshold:8,voice:false}, publicSafetyGateway:false, retainLocationAfterClose:false },
      real: false,
      activityLog: [],
      createdAt: Date.now(),
    };
    STATE.tenants.unshift(tenant);
    logAudit('PLATFORM ADMIN', 'a créé le tenant', tenant.name, 'i-layers');
    logTenantActivity(tenant, 'a créé ce tenant', tenant.name, 'i-layers');
    closeModal();
    toast('good','Tenant créé', tenant.name);
    refreshCurrentView();
  });
}

/* ============================================================
   PLATFORM ADMIN — plans
   ============================================================ */
const PLANS = [
  {key:'STARTER', name:'Starter', price:'50 000 – 100 000', desc:'Pour une petite société qui démarre.', feats:['1 site','100 utilisateurs','5 agents','Push + SMS fallback','Support en heures ouvrées']},
  {key:'BUSINESS', name:'Business', price:'150 000 – 300 000', desc:'Pour une société multi-résidences.', feats:['10 sites','1 000 utilisateurs','50 agents','Dispatch intelligent','Analytics avancées','Support prioritaire']},
  {key:'ENTERPRISE', name:'Enterprise', price:'Sur devis', desc:'Sites et utilisateurs illimités.', feats:['Sites illimités','Utilisateurs illimités','Accès API','SLA garanti','Support 24/7']},
  {key:'PUBLIC', name:'Public Safety', price:'Sur accord', desc:'Organismes publics et partenaires.', feats:['Public Safety Gateway','Intégration API officielle','Traçabilité renforcée','Conformité CDP dédiée']},
];
function renderPlans(){
  const counts = {}; STATE.tenants.forEach(t=>counts[t.plan]=(counts[t.plan]||0)+1);
  document.getElementById('main').innerHTML = `
    <div class="view-head"><div><h1>Abonnements</h1><p>Modèle B2B2C — la société de sécurité paie le SaaS. Tarifs FCFA/mois, hypothèses à valider.</p></div></div>
    <div class="grid-3" style="grid-template-columns:repeat(4,1fr)">
      ${PLANS.map(p=>`
        <div class="card card-pad" style="display:flex;flex-direction:column;gap:12px">
          <div><span class="plan-badge ${PLAN_CLASS[p.key]}">${p.name}</span></div>
          <div><div class="value" style="font-family:var(--font-display);font-size:19px;font-weight:800">${p.price}</div><div style="font-size:10.5px;color:var(--text-faint)">${p.key==='STARTER'||p.key==='BUSINESS'?'FCFA / mois':''}</div></div>
          <p style="font-size:12px;color:var(--text-muted)">${p.desc}</p>
          <ul style="display:flex;flex-direction:column;gap:6px;font-size:12px;flex:1">
            ${p.feats.map(f=>`<li style="display:flex;gap:6px;align-items:flex-start"><svg class="icon icon-sm" style="color:var(--good);margin-top:2px"><use href="#i-check"/></svg>${f}</li>`).join('')}
          </ul>
          <div class="status-pill" style="align-self:flex-start">${counts[p.key]||0} tenant(s)</div>
        </div>`).join('')}
    </div>`;
}

/* ============================================================
   PLATFORM ADMIN — billing
   ============================================================ */
function renderBilling(){
  const months = ['Mars','Avril','Mai','Juin','Juillet','Août'];
  const mrr = months.map((_,i)=>4200000 + i*380000 + randi(-120000,150000));
  document.getElementById('main').innerHTML = `
    <div class="view-head">
      <div><h1>Facturation</h1><p>Revenus récurrents de la plateforme (FCFA) — hypothèses commerciales</p></div>
      <div class="view-actions"><button class="btn" id="billing-export"><svg class="icon icon-sm"><use href="#i-receipt"/></svg>Exporter</button></div>
    </div>
    <div class="card" style="margin-bottom:16px"><div class="card-head"><h3>MRR — 6 derniers mois</h3></div><div class="card-pad chart-box"><canvas id="c-mrr"></canvas></div></div>
    <div class="card">
      <div class="card-head"><h3>Factures récentes</h3></div>
      <div class="table-wrap"><table>
        <thead><tr><th>Tenant</th><th>Plan</th><th>Période</th><th>Montant</th><th>Statut</th></tr></thead>
        <tbody>
        ${STATE.tenants.map(t=>{
          const price = {STARTER:75000,BUSINESS:220000,ENTERPRISE:650000}[t.plan] || 650000;
          const paid = t.status!=='suspended';
          return `<tr><td class="cell-strong">${escapeHtml(t.name)}</td><td><span class="plan-badge ${PLAN_CLASS[t.plan]}">${t.plan}</span></td>
          <td class="cell-muted">Août 2026</td><td class="tnum mono">${price.toLocaleString('fr-FR')} FCFA</td>
          <td><span class="status-pill"><span class="status-dot ${paid?'on':'emerg'}"></span>${paid?'Payée':'En retard'}</span></td></tr>`;
        }).join('')}
        </tbody>
      </table></div>
    </div>`;
  document.getElementById('billing-export').addEventListener('click', () => {
    printReport(
      'Factures — Wallu Platform',
      `${STATE.tenants.length} tenant(s) · période Août 2026`,
      ['Tenant','Plan','Période','Montant (FCFA)','Statut'],
      STATE.tenants.map(t => {
        const price = {STARTER:75000,BUSINESS:220000,ENTERPRISE:650000}[t.plan] || 650000;
        return [t.name, t.plan, 'Août 2026', price.toLocaleString('fr-FR'), t.status!=='suspended'?'Payée':'En retard'];
      })
    );
  });
  destroyCharts();
  const styles = getComputedStyle(document.body);
  charts.mrr = mkChart(document.getElementById('c-mrr'), {
    type:'line',
    data:{ labels:months, datasets:[{data:mrr, borderColor:styles.getPropertyValue('--accent-500').trim(), backgroundColor:hexAlpha(styles.getPropertyValue('--accent-500').trim(),0.15), fill:true, tension:.3, borderWidth:2.5, pointRadius:3}]},
    options:{ plugins:{legend:{display:false}}, scales:{y:{ticks:{callback:v=>(v/1000000).toFixed(1)+'M'}, grid:{color:styles.getPropertyValue('--border').trim()}}, x:{grid:{display:false}}} }
  });
}

/* ============================================================
   PLATFORM ADMIN — monitoring
   ============================================================ */
function renderMonitoring(){
  jitterHealth();
  const services = [
    {name:'API Gateway', key:'api', lat: randi(28,64)},
    {name:'Realtime Gateway (WS)', key:'gateway', lat: randi(12,38)},
    {name:'Notification Workers', key:'workers', lat: randi(80,220)},
    {name:'PostgreSQL / PostGIS', key:'db', lat: randi(4,16)},
    {name:'Redis / Queue', key:'redis', lat: randi(1,6)},
  ];
  document.getElementById('main').innerHTML = `
    <div class="view-head"><div><h1>Monitoring</h1><p>Santé de l'infrastructure temps réel</p></div></div>
    <div class="grid-2" style="margin-bottom:16px">
      ${services.map(s=>`
        <div class="card card-pad" style="display:flex;align-items:center;justify-content:space-between">
          <div style="display:flex;align-items:center;gap:10px"><span class="status-dot on" style="width:10px;height:10px"></span><div><div class="cell-strong">${s.name}</div><div style="font-size:11px;color:var(--text-faint)">latence ${s.lat} ms</div></div></div>
          <div class="value tnum" style="font-family:var(--font-display);font-size:17px">${sysHealth[s.key].toFixed(2)}%</div>
        </div>`).join('')}
    </div>
    <div class="card">
      <div class="card-head"><h3>Entonnoir de livraison des notifications</h3><span class="sub">push → SMS → appel vocal</span></div>
      <div class="card-pad" style="display:flex;flex-direction:column;gap:14px">
        ${[['Push (FCM/APNS)',97.4,'good'],['SMS fallback',2.3,'warn'],['Appel vocal (dernier recours)',0.3,'crit']].map(([label,pct,cls])=>`
          <div>
            <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:5px"><span>${label}</span><span class="tnum cell-strong">${pct}%</span></div>
            <div class="progress"><i style="width:${pct}%;background:var(--${cls})"></i></div>
          </div>`).join('')}
      </div>
    </div>`;
}

/* ============================================================
   PLATFORM ADMIN — roles & permissions (RBAC reference)
   ============================================================ */
const RBAC_PERMS = ['Tenants & facturation','Config. plateforme','Équipes & agents','Dispatch incidents','Carte temps réel','Déclencher SOS','Résidences & sites','Analytics','Audit & conformité','Accès API'];
const RBAC_ROLES = [
  { name:'Platform Super Admin', tag:'Plateforme', desc:'Vous — accès à tous les tenants, abonnements, facturation et configuration globale.', perms:[1,1,1,1,1,0,1,1,1,1] },
  { name:'Tenant Owner', tag:'Société de sécurité', desc:'Dirige la société de sécurité cliente ; gère son propre tenant de bout en bout.', perms:[0,0,1,1,1,0,1,1,1,0] },
  { name:'Security Manager', tag:'Société de sécurité', desc:'Gère les équipes d’agents et les règles d’escalade pour le tenant.', perms:[0,0,1,1,1,0,1,1,0,0] },
  { name:'Dispatcher', tag:'Centre opérationnel', desc:'Centre de contrôle — répartit et suit les incidents en temps réel.', perms:[0,0,0,1,1,0,0,1,0,0] },
  { name:'Security Agent', tag:'Terrain', desc:'Intervient sur le terrain ; reçoit, accepte et clôture ses incidents.', perms:[0,0,0,0,1,0,0,0,0,0] },
  { name:'Site Manager', tag:'Résidence', desc:'Gère une résidence : bâtiments, appartements et résidents.', perms:[0,0,0,0,1,0,1,1,0,0] },
  { name:'Resident', tag:'Utilisateur final', desc:'Déclenche les alertes SOS / Assistance depuis l’application mobile.', perms:[0,0,0,0,0,1,0,0,0,0] },
];
function renderRolesPermissions(){
  document.getElementById('main').innerHTML = `
    <div class="view-head"><div><h1>Rôles &amp; permissions</h1><p>Modèle RBAC de référence — rôle → permission → ressource → tenant</p></div></div>
    <div class="grid-3" style="margin-bottom:16px">
      ${RBAC_ROLES.slice(0,3).map(r=>roleCardHTML(r)).join('')}
    </div>
    <div class="grid-3" style="margin-bottom:16px">
      ${RBAC_ROLES.slice(3,6).map(r=>roleCardHTML(r)).join('')}
      ${roleCardHTML(RBAC_ROLES[6])}
    </div>
    <div class="card">
      <div class="card-head"><h3>Matrice des permissions</h3><span class="sub">7 rôles × 10 permissions</span></div>
      <div class="table-wrap"><table>
        <thead><tr><th>Rôle</th>${RBAC_PERMS.map(p=>`<th style="text-align:center">${p}</th>`).join('')}</tr></thead>
        <tbody>
        ${RBAC_ROLES.map(r=>`
          <tr>
            <td class="cell-strong">${r.name}</td>
            ${r.perms.map(p=>`<td style="text-align:center">${p?'<svg class="icon icon-sm" style="color:var(--good);display:inline"><use href="#i-check"/></svg>':'<span style="color:var(--text-faint)">—</span>'}</td>`).join('')}
          </tr>`).join('')}
        </tbody>
      </table></div>
    </div>`;
}
function roleCardHTML(r){
  return `<div class="card card-pad" style="display:flex;flex-direction:column;gap:8px">
    <div style="display:flex;align-items:center;justify-content:space-between">
      <h3 style="font-size:13px">${r.name}</h3>
      <span class="tag">${r.tag}</span>
    </div>
    <p style="font-size:12px;color:var(--text-muted)">${r.desc}</p>
    <div style="font-size:11px;color:var(--text-faint);margin-top:auto">${r.perms.reduce((a,b)=>a+b,0)} / ${r.perms.length} permissions</div>
  </div>`;
}

/* ============================================================
   PLATFORM ADMIN — audit (shared feed)
   ============================================================ */
function renderAdminAudit(){
  document.getElementById('main').innerHTML = `
    <div class="view-head"><div><h1>Journal d'audit — plateforme</h1><p>Actions cross-tenant et changements d'infrastructure</p></div></div>
    <div class="card card-pad"><div class="audit-list" id="admin-audit-list"></div></div>`;
  fillAuditList('admin-audit-list', STATE.auditLog);
}

/* ============================================================
   DRAWER (incident detail + tenant detail share the mechanism)
   ============================================================ */
function openDrawer(html){
  document.getElementById('drawer').innerHTML = html;
  document.getElementById('drawer').classList.add('open');
  document.getElementById('scrim').classList.add('open');
  document.getElementById('toast-stack').classList.add('drawer-open');
  document.getElementById('panel-dock').classList.add('drawer-open'); // shift the panel dock aside so its buttons don't sit over the drawer's
}
function closeDrawer(){
  document.getElementById('drawer').classList.remove('open');
  document.getElementById('scrim').classList.remove('open');
  document.getElementById('toast-stack').classList.remove('drawer-open');
  document.getElementById('panel-dock').classList.remove('drawer-open');
}
document.getElementById('scrim').addEventListener('click', closeDrawer);

/* ---------------- generic modal (forms: add member, new tenant…) ---------------- */
function openModal(html){
  document.getElementById('modal').innerHTML = html;
  document.getElementById('modal').classList.add('open');
  document.getElementById('modal-scrim').classList.add('open');
  const first = document.querySelector('#modal input, #modal select, #modal textarea');
  if (first) setTimeout(()=>first.focus(), 50);
}
function closeModal(){
  document.getElementById('modal').classList.remove('open');
  document.getElementById('modal-scrim').classList.remove('open');
}
document.getElementById('modal-scrim').addEventListener('click', closeModal);
document.addEventListener('keydown', (e) => { if (e.key==='Escape'){ closeModal(); if (document.getElementById('map-popup').classList.contains('open') && !document.fullscreenElement) closeMapPopup(); } });

/* ---------------- print / export (no blocked downloads — uses window.print) ---------------- */
function printReport(title, subtitle, headers, rows){
  const area = document.getElementById('print-area');
  area.innerHTML = `
    <h1>${escapeHtml(title)}</h1>
    <div class="psub">${escapeHtml(subtitle)} — généré le ${new Date().toLocaleString('fr-FR')}</div>
    <table>
      <thead><tr>${headers.map(h=>`<th>${escapeHtml(h)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(r=>`<tr>${r.map(c=>`<td>${escapeHtml(String(c))}</td>`).join('')}</tr>`).join('')}</tbody>
    </table>`;
  window.print();
}

function stepperHTML(inc){
  const idx = STATUS_ORDER.indexOf(inc.status);
  return STATUS_ORDER.map((s,i) => `
    <div class="step ${i<idx?'done':''} ${i===idx?'current':''}">
      <div class="rail"><div class="dot"></div>${i<STATUS_ORDER.length-1?'<div class="line"></div>':''}</div>
      <div style="padding-bottom:2px">
        <div class="label">${STATUS_LABEL[s]}</div>
        ${i<=idx ? `<div class="time">${i===idx?'en cours':'terminé'}</div>` : ''}
      </div>
    </div>`).join('');
}
/* ============================================================
   INCIDENT TRACKING PANELS — track several incidents side by side
   ------------------------------------------------------------
   A single drawer that swaps its own content every time a new incident
   is opened can't show a dispatcher three incidents from the same storm
   at once. Instead each incident opens in its own small floating panel,
   docked bottom-right and stacked side by side — the same interaction
   Gmail uses for several open compose windows, and Intercom/Front use
   for several open conversations. Opening an incident that's already
   tracked just brings its panel back into view instead of duplicating
   it; each panel can be minimized to a thin header strip independently,
   or closed on its own. `openPanels` is persisted at module scope (not
   re-derived inside a render) so this state — and each panel's own
   scroll position, since only a changed panel is ever repainted —
   survives the once-a-second heartbeat exactly like every other UI
   state fix in this file (Sites tree, notification panel, etc.). */
let openPanels = []; // [{id, minimized, paintedAt}], oldest first
const PANEL_MAX_VISIBLE = 3; // beyond this many expanded at once, older ones auto-minimize
function isPanelOpen(id){ return openPanels.some(p => p.id === id); }
function panelIndex(id){ return openPanels.findIndex(p => p.id === id) + 1; } // 1-based, matches the marker's number badge
// "Localiser sur la carte" — jumps to the live map if it isn't already on screen, then briefly
// pulses the incident's own numbered pin, so an operator with several panels open can spot
// exactly which marker belongs to which panel instead of hunting for it among a dozen others.
// The flash target/expiry is persisted at module scope (not a one-off classList toggle) so it
// keeps reasserting itself through renderMapSVG() even if a heartbeat tick rebuilds the map's
// innerHTML mid-animation — otherwise a background refresh could cut the pulse short.
let flashTarget = null;
let flashExpiresAt = 0;
function flashMarker(id){
  // #live-map-popup exists in the DOM at all times (it's static markup in index.html) even
  // when the popup isn't open, so "mounted" means it actually has a rendered map inside it.
  const mapMounted = document.querySelector('#live-map .map-svg, #live-map .leaflet-map-el') || document.getElementById('map-popup')?.classList.contains('open');
  if (!mapMounted){
    goTo('control:live');
    setTimeout(() => flashMarker(id), 60); // let the view finish rendering, then retry once
    return;
  }
  flashTarget = id;
  flashExpiresAt = Date.now() + 2100;
  refreshLiveish(); // repaint now so the flash applies immediately, not on the next tick
  if (!document.querySelector(`.marker-incident.flash[data-incident="${id}"], .lc-marker.flash[data-incident="${id}"]`)){
    const inc = STATE.incidents.find(i => i.id === id);
    const active = inc && !['CLOSED','FALSE_ALARM'].includes(inc.status);
    toast('warn', 'Introuvable sur la carte', active ? 'Position hors de la zone affichée.' : 'Cet incident est déjà résolu ou clôturé.');
    flashTarget = null;
    return;
  }
  setTimeout(() => { if (flashTarget === id){ flashTarget = null; refreshLiveish(); } }, 2150);
}
function openIncidentPanel(id){
  const inc = STATE.incidents.find(i => i.id === id); if (!inc) return;
  const existing = openPanels.find(p => p.id === id);
  if (existing){ existing.minimized = false; }
  else {
    openPanels.push({ id, minimized:false, paintedAt:0 });
    const expanded = openPanels.filter(p => !p.minimized);
    if (expanded.length > PANEL_MAX_VISIBLE){
      // keep the dock from spilling off-screen — minimize the oldest first, newest stays visible
      expanded.slice(0, expanded.length - PANEL_MAX_VISIBLE).forEach(p => p.minimized = true);
    }
  }
  renderPanelDock();
}
function closeIncidentPanel(id){
  openPanels = openPanels.filter(p => p.id !== id);
  renderPanelDock();
}
function toggleMinimizePanel(id){
  const p = openPanels.find(p => p.id === id); if (!p) return;
  p.minimized = !p.minimized;
  renderPanelDock();
}
function panelHTML(p, inc){
  const num = panelIndex(inc.id);
  if (p.minimized){
    return `<div class="incident-panel minimized" data-panel="${inc.id}">
      <div class="panel-head" data-panel-restore="${inc.id}">
        <span class="panel-num">${num}</span>
        <span class="sev sev-${inc.level} ${inc.level===3?'pulse':''}">${SEV_LABEL[inc.level]}</span>
        ${inc.duress ? `<svg class="icon icon-sm" title="Protocole de contrainte actif" style="color:var(--text-muted)"><use href="#i-lock"/></svg>` : ''}
        ${inc.channel==='sms' ? `<svg class="icon icon-sm" title="Reçu par SMS" style="color:var(--text-muted)"><use href="#i-message"/></svg>` : ''}
        <span class="ttl">${escapeHtml(inc.type)}</span>
        <span class="mono id">${inc.id}</span>
        <button class="icon-btn" data-panel-close="${inc.id}" title="Fermer"><svg class="icon icon-sm"><use href="#i-x"/></svg></button>
      </div>
    </div>`;
  }
  const agent = AGENTS.find(a=>a.id===inc.agentId);
  const active = !['CLOSED','FALSE_ALARM'].includes(inc.status);
  return `<div class="incident-panel" data-panel="${inc.id}">
    <div class="panel-head">
      <div class="ttl-wrap">
        <div style="display:flex;align-items:center;gap:6px">
          <span class="panel-num">${num}</span>
          <span class="sev sev-${inc.level} ${inc.level===3?'pulse':''}">${SEV_LABEL[inc.level]}</span>
          ${inc.duress ? `<span class="sev sev-duress"><svg class="icon icon-sm"><use href="#i-lock"/></svg>Discret</span>` : ''}
          ${inc.channel==='sms' ? `<span class="sev sev-channel"><svg class="icon icon-sm"><use href="#i-message"/></svg>SMS</span>` : ''}
        </div>
        <div class="ttl">${escapeHtml(inc.type)}</div>
        <div class="mono id">${inc.id}</div>
      </div>
      <div class="panel-actions">
        <button class="icon-btn" data-panel-locate="${inc.id}" title="Localiser sur la carte"><svg class="icon icon-sm"><use href="#i-pin"/></svg></button>
        <button class="icon-btn" data-panel-min="${inc.id}" title="Réduire"><svg class="icon icon-sm"><use href="#i-chevron" style="transform:rotate(-90deg)"/></svg></button>
        <button class="icon-btn" data-panel-close="${inc.id}" title="Fermer"><svg class="icon icon-sm"><use href="#i-x"/></svg></button>
      </div>
    </div>
    <div class="panel-body scroll-thin">
      ${inc.duress ? `<div class="duress-banner">
        <svg class="icon icon-sm"><use href="#i-lock"/></svg>
        <div><b>Protocole de contrainte actif</b><br>Ne pas utiliser la sirène ni le gyrophare. Approche non annoncée, sans notifier le domicile à l'arrivée.</div>
      </div>` : ''}
      ${inc.channel==='sms' ? `<div class="duress-banner">
        <svg class="icon icon-sm"><use href="#i-message"/></svg>
        <div><b>Reçu par SMS — résident sans connexion data</b><br>Pas de suivi GPS en direct ni d'accusé de réception dans l'app : seule la position au moment de l'envoi est connue, à recontacter par téléphone pour confirmation.</div>
      </div>` : ''}
      <dl class="kv">
        <dt>Résident</dt><dd>${escapeHtml(inc.resident)}</dd>
        <dt>Téléphone</dt><dd class="mono">${inc.phone}</dd>
        <dt>Résidence</dt><dd>${escapeHtml(inc.residence)} · ${inc.unit}</dd>
        <dt>Position GPS</dt><dd class="mono">${gpsFromXY(inc.x,inc.y)}${inc.channel==='sms' ? ' <span style="color:var(--text-faint);font-family:var(--font-body)">(dernière position connue)</span>' : ''}</dd>
        <dt>Batterie</dt><dd><svg class="icon icon-sm" style="display:inline;vertical-align:-2px"><use href="#i-battery"/></svg> ${inc.battery}%</dd>
        <dt>Créé</dt><dd class="mono">${fmtClock(new Date(inc.createdAt))} · il y a ${fmtElapsed(Date.now()-inc.createdAt)}</dd>
        <dt>Agent assigné</dt><dd>${agent ? `${agent.id} — ${escapeHtml(agent.name)}` : '—'}</dd>
      </dl>
      <div>
        <h3 class="panel-subhead">Cycle de vie</h3>
        <div class="stepper">${stepperHTML(inc)}</div>
      </div>
      <div>
        <h3 class="panel-subhead">Canal de communication</h3>
        <div style="display:flex;flex-direction:column;gap:10px">
          ${inc.timeline.map(m=>`
            <div class="timeline-msg">
              <div class="who"><svg class="icon icon-sm"><use href="#${m.who==='agent'?'i-agent':'i-user'}"/></svg></div>
              <div class="bubble"><div class="name">${escapeHtml(m.name)}<span class="time">${fmtClock(new Date(m.t))}</span></div>${escapeHtml(m.text)}</div>
            </div>`).join('')}
        </div>
      </div>
      ${inc.integrity ? `
      <div>
        <h3 class="panel-subhead">Contrôle d'intégrité de clôture</h3>
        <div class="duress-banner ${inc.integrity.suspicious ? 'crit' : 'good'}">
          <svg class="icon icon-sm"><use href="#${inc.integrity.suspicious ? 'i-alert' : 'i-check'}"/></svg>
          <div><b>${inc.integrity.suspicious ? 'Incohérence détectée — vérification recommandée' : 'Cohérent — aucune anomalie détectée'}</b>${inc.integrity.suspicious ? `<br>${inc.integrity.reasons.map(escapeHtml).join('<br>')}` : ''}</div>
        </div>
        <dl class="kv">
          <dt>Photo prise</dt><dd class="mono">${fmtClock(new Date(inc.reportPhotoAt))} · ${gpsFromXY(inc.reportPhotoPos.x, inc.reportPhotoPos.y)} <span style="color:var(--text-faint);font-family:var(--font-body)">(${fmtMeters(inc.integrity.distPhotoM)} de la résidence)</span></dd>
          <dt>Signature résident</dt><dd class="mono">${fmtClock(new Date(inc.reportSignatureAt))} · ${gpsFromXY(inc.reportSignaturePos.x, inc.reportSignaturePos.y)} <span style="color:var(--text-faint);font-family:var(--font-body)">(${fmtMeters(inc.integrity.distSigM)} de la résidence)</span></dd>
          <dt>Rapport clôturé</dt><dd class="mono">${fmtClock(new Date(inc.reportClosedAt))}</dd>
          <dt>Position résidence (réf.)</dt><dd class="mono">${gpsFromXY(inc.x, inc.y)}</dd>
        </dl>
      </div>` : ''}
    </div>
    <div class="panel-foot">
      ${active ? `<button class="btn btn-sm btn-primary" data-panel-resolve="${inc.id}"><svg class="icon icon-sm"><use href="#i-check"/></svg>Marquer résolu</button>`
               : `<span class="status-pill"><span class="status-dot ${statusDotClass(inc.status)}"></span>${STATUS_LABEL[inc.status]}</span>`}
      ${active ? `<button class="btn btn-sm btn-danger" data-panel-false="${inc.id}">Fausse alerte</button>` : ''}
    </div>
  </div>`;
}
// Event delegation, wired once on the dock container — never per panel, and never re-wired on
// re-render. Panels get repainted often (a full rebuild on open/close/minimize, a targeted
// outerHTML patch on every incident update), and binding fresh listeners on every element each
// time a render touched ANY panel — even one addEventListener call per element per render —
// stacked duplicate handlers onto untouched panels, so a single click fired the handler twice
// and silently undid itself (toggle-then-toggle-back). Delegation sidesteps that class of bug
// entirely: one listener, permanently attached, works for every panel that will ever exist.
document.getElementById('panel-dock').addEventListener('click', (e) => {
  const close = e.target.closest('[data-panel-close]');
  if (close){ e.stopPropagation(); closeIncidentPanel(close.dataset.panelClose); return; }
  const min = e.target.closest('[data-panel-min]');
  if (min){ e.stopPropagation(); toggleMinimizePanel(min.dataset.panelMin); return; }
  const locate = e.target.closest('[data-panel-locate]');
  if (locate){ e.stopPropagation(); flashMarker(locate.dataset.panelLocate); return; }
  const resolve = e.target.closest('[data-panel-resolve]');
  if (resolve){ forceResolve(resolve.dataset.panelResolve); return; }
  const falseAlarm = e.target.closest('[data-panel-false]');
  if (falseAlarm){ markFalseAlarm(falseAlarm.dataset.panelFalse); return; }
  const restore = e.target.closest('[data-panel-restore]'); // the whole minimized head — checked last, most general
  if (restore){ toggleMinimizePanel(restore.dataset.panelRestore); return; }
});
function renderPanelDock(){
  const dock = document.getElementById('panel-dock');
  dock.innerHTML = openPanels.map(p => {
    const inc = STATE.incidents.find(i => i.id === p.id);
    if (!inc) return '';
    p.paintedAt = inc.updatedAt;
    return panelHTML(p, inc);
  }).join('');
  refreshLiveish(); // the "tracked" highlight on the map / stream depends on which panels are open
}
// Cheap per-tick patch: repaints only a panel whose incident actually changed since it was
// last painted, and only that one panel's markup — never the whole dock. Called from the
// heartbeat regardless of which view is on screen, so a panel opened from the map keeps
// updating even while the operator has since navigated to a different view.
function refreshOpenPanels(){
  if (!openPanels.length) return;
  openPanels.forEach(p => {
    const inc = STATE.incidents.find(i => i.id === p.id);
    if (!inc || inc.updatedAt === p.paintedAt) return;
    const node = document.querySelector(`.incident-panel[data-panel="${p.id}"]`);
    if (node) node.outerHTML = panelHTML(p, inc);
    p.paintedAt = inc.updatedAt;
  });
}
function forceResolve(id){
  const inc = STATE.incidents.find(i=>i.id===id); if (!inc) return;
  const agent = AGENTS.find(a=>a.id===inc.agentId);
  inc.status = 'CLOSED'; inc.updatedAt = Date.now();
  if (agent){ agent.status='available'; agent.activeIncident=null; }
  STATE.resolvedToday++;
  logAudit('SUPERVISOR', 'a forcé la résolution de', inc.id, 'i-lock');
  toast('good','Incident clôturé', inc.id);
  refreshOpenPanels();
  refreshLiveish();
  if (SAFE_FULL_REFRESH_VIEWS.includes(STATE.view)) refreshCurrentView();
}
function markFalseAlarm(id){
  const inc = STATE.incidents.find(i=>i.id===id); if (!inc) return;
  const agent = AGENTS.find(a=>a.id===inc.agentId);
  inc.status = 'FALSE_ALARM'; inc.updatedAt = Date.now();
  if (agent){ agent.status='available'; agent.activeIncident=null; }
  STATE.falseAlarms++;
  logAudit('SUPERVISOR', 'a marqué comme fausse alerte', inc.id, 'i-x');
  toast('warn','Fausse alerte enregistrée', inc.id);
  refreshOpenPanels();
  refreshLiveish();
  if (SAFE_FULL_REFRESH_VIEWS.includes(STATE.view)) refreshCurrentView();
}

/* ============================================================
   ROUTING / NAV / WORKSPACE
   ============================================================ */
const VIEW_RENDERERS = {
  'control:live': renderLive, 'control:incidents': renderIncidents, 'control:agents': renderAgents,
  'control:sites': renderSites, 'control:analytics': renderAnalytics, 'control:audit': renderAudit,
  'control:settings': renderSettings,
  'admin:overview': renderAdminOverview, 'admin:tenants': renderTenants, 'admin:plans': renderPlans,
  'admin:billing': renderBilling, 'admin:monitoring': renderMonitoring, 'admin:roles': renderRolesPermissions, 'admin:audit': renderAdminAudit,
  'admin:tenant-detail': renderTenantDetail,
};
function refreshCurrentView(){ (VIEW_RENDERERS[STATE.view] || renderLive)(); }
function updateNavBadge(){
  const navCount = document.getElementById('nav-count-incidents');
  if (navCount) navCount.textContent = activeIncidents().length;
}
/* Cheap, side-effect-free "live" refresh: it only ever touches elements that
   already exist in the current DOM (the live map / incident stream / KPI row,
   plus the map popup if it happens to be open). It deliberately does NOT fall
   back to re-rendering whatever view is on screen — earlier it did, which
   silently nuked any view with local UI state (an expanded Résidents & sites
   tree, an in-progress Paramètres form, …) every time an incident advanced,
   even from views that have nothing to do with the live map. Safe to call
   from anywhere, at any time, regardless of the active view. */
function refreshLiveish(){
  if (document.getElementById('live-map')) renderMap('live-map', {context:'card'});
  const popupEl = document.getElementById('map-popup');
  if (popupEl && popupEl.classList.contains('open')) renderMap('live-map-popup', {context:'popup'});
  const stream = document.getElementById('live-stream');
  if (stream){ stream.innerHTML = incidentStreamHTML(); wireStream(stream); }
  const head = document.querySelector('.stat-row');
  if (head) head.outerHTML = kpiRow();
  renderLiveAgentsFeed();
  updateNavBadge();
}

function setView(view){
  STATE.view = view;
  const navActiveView = view === 'admin:tenant-detail' ? 'admin:tenants' : view;
  document.querySelectorAll('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.view===navActiveView));
  refreshCurrentView();
  document.getElementById('app').classList.remove('nav-open');
}
function setWorkspace(ws, view){
  STATE.workspace = ws;
  document.querySelectorAll('.ws-switch button').forEach(b=>b.classList.toggle('active', b.dataset.ws===ws));
  document.querySelector('.ws-control').style.display = ws==='control' ? '' : 'none';
  document.querySelector('.ws-admin').style.display = ws==='admin' ? '' : 'none';
  setView(view || (ws==='control' ? 'control:live' : 'admin:overview'));
}
function goTo(view){ setWorkspace(view.split(':')[0], view); closeAllMenus(); }
document.querySelectorAll('.nav-item').forEach(n => n.addEventListener('click', () => setView(n.dataset.view)));
document.querySelectorAll('.ws-switch button').forEach(b => b.addEventListener('click', () => setWorkspace(b.dataset.ws)));
document.getElementById('menu-btn').addEventListener('click', () => document.getElementById('app').classList.toggle('nav-open'));

/* ---- collapsible sidebar (desktop icon rail) — remembered across reloads,
   same localStorage pattern as the theme preference just below. ---- */
function setSidebarCollapsed(collapsed){
  document.getElementById('app').classList.toggle('sidebar-collapsed', collapsed);
  document.getElementById('sidebar-collapse-btn').title = collapsed ? 'Étendre le menu' : 'Réduire le menu';
  try { localStorage.setItem('wallu-sidebar-collapsed', collapsed ? '1' : '0'); } catch(e){}
}
document.getElementById('sidebar-collapse-btn').addEventListener('click', () => {
  setSidebarCollapsed(!document.getElementById('app').classList.contains('sidebar-collapsed'));
});
(function initSidebarCollapse(){
  let saved = false;
  try { saved = localStorage.getItem('wallu-sidebar-collapsed') === '1'; } catch(e){}
  if (saved) setSidebarCollapsed(true);
})();
document.getElementById('bell-btn').addEventListener('click', (e) => {
  e.stopPropagation();
  const willOpen = !document.getElementById('notif-panel').classList.contains('open');
  toggleMenu('notif-panel');
  if (willOpen) renderNotifPanel(); // build the list lazily, only when actually shown
});
document.getElementById('notif-mark-read').addEventListener('click', (e) => {
  e.stopPropagation();
  STATE.notifications.forEach(n => n.read = true);
  bumpBellBadge();
  document.querySelectorAll('#notif-list .notif-row.unread').forEach(r => r.classList.remove('unread'));
});
document.getElementById('refresh-btn').addEventListener('click', () => { refreshCurrentView(); toast('good','Actualisé','Vue synchronisée'); });
document.getElementById('btn-zone-alert').addEventListener('click', () => openZoneAlertModal());
document.getElementById('global-search').addEventListener('input', (e) => { STATE.searchTerm = e.target.value.trim(); refreshCurrentView(); });
document.getElementById('global-search').addEventListener('keydown', (e) => { if (e.key==='Escape'){ e.target.value=''; STATE.searchTerm=''; e.target.blur(); refreshCurrentView(); } });
document.addEventListener('keydown', (e) => {
  const meta = e.metaKey || e.ctrlKey;
  if (meta && (e.key==='k' || e.key==='K')){ e.preventDefault(); document.getElementById('global-search').focus(); }
});

/* ============================================================
   MENUS (theme switcher, user menu) + APPEARANCE
   ============================================================ */
function closeAllMenus(){ document.querySelectorAll('.menu.open').forEach(m=>m.classList.remove('open')); }
function toggleMenu(id){
  const isOpen = document.getElementById(id).classList.contains('open');
  closeAllMenus();
  if (!isOpen) document.getElementById(id).classList.add('open');
}
document.getElementById('theme-btn').addEventListener('click', (e) => { e.stopPropagation(); toggleMenu('theme-menu'); });
document.getElementById('user-chip-btn').addEventListener('click', (e) => { e.stopPropagation(); toggleMenu('user-menu'); });
document.addEventListener('click', closeAllMenus);
document.addEventListener('keydown', (e) => { if (e.key==='Escape') closeAllMenus(); });
document.querySelectorAll('#user-menu [data-nav]').forEach(b => b.addEventListener('click', () => goTo(b.dataset.nav)));
document.getElementById('menu-logout').addEventListener('click', async () => {
  closeAllMenus();
  if (window.WalluSupabase){
    // scope:'local' nettoie la session locale sans dépendre d'un aller-retour
    // réseau réussi vers Supabase pour invalider le jeton côté serveur — si
    // cet appel réseau échoue ou traîne, on recharge quand même la page
    // plutôt que de laisser le bouton sembler ne rien faire.
    try { await WalluSupabase.auth.signOut({ scope: 'local' }); }
    catch(e){ console.warn('[Wallu] signOut a échoué, on recharge quand même', e); }
    location.reload();
  } else {
    toast('good','Session locale','Déconnexion désactivée dans cette démo.');
  }
});

const THEME_ICONS = { system:'i-monitor', light:'i-sun', dark:'i-moon' };
function applyTheme(choice){
  if (choice === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', choice);
  document.querySelector('#theme-icon use').setAttribute('href', '#' + THEME_ICONS[choice]);
  document.querySelectorAll('#theme-menu .menu-item').forEach(b => {
    const active = b.dataset.themeChoice === choice;
    b.classList.toggle('active', active);
    b.querySelector('.check').style.display = active ? '' : 'none';
  });
  try { localStorage.setItem('wallu-theme', choice); } catch(e){}
}
document.querySelectorAll('#theme-menu [data-theme-choice]').forEach(b => b.addEventListener('click', () => applyTheme(b.dataset.themeChoice)));
(function initTheme(){
  let saved = 'system';
  try { saved = localStorage.getItem('wallu-theme') || 'system'; } catch(e){}
  applyTheme(saved);
})();

/* ============================================================
   SIMULATION ENGINE — heartbeat
   ============================================================ */
// A "storm" simulates the real-world pattern SaaS platforms in this space are
// built around: incidents rarely arrive one at a time — a storm, a blackout, a
// large event nearby, all spike simultaneously. Every 1-2 minutes in this demo
// a burst of 6-10 incidents lands at once and the active cap rises to 28 for a
// short window, so the individually-monitored-map / list-grouping / bulk-action UI has
// something real to prove itself against. triggerStorm() can also be called directly
// (e.g. from a test script or the console) to force this deterministically.
let nextStormAt = Date.now() + randi(20000,40000);
function triggerStorm(){
  const now = Date.now();
  STATE.stormUntil = now + randi(45000,90000);
  const burst = randi(6,10);
  for (let i=0;i<burst;i++) spawnIncident();
  logAudit('ALERT ENGINE', 'a détecté un pic d’activité —', `${burst} signalements quasi simultanés`, 'i-alert');
  toast('warn', 'Pic d’activité détecté', `${burst} nouveaux incidents en quelques secondes — passage en mode haute charge.`);
}
function maybeTriggerStorm(now){
  if (now < STATE.stormUntil) return; // a storm is already running
  if (now >= nextStormAt){
    triggerStorm();
    nextStormAt = now + randi(60000,120000);
  }
}

const SAFE_FULL_REFRESH_VIEWS = ['control:incidents','control:agents','control:audit','admin:overview','admin:audit','admin:monitoring']; // views with no local UI state worth preserving — safe to redraw in full
let lastSpawnAt = Date.now();
let nextSpawnDelay = rand(2500,5000);
function heartbeat(){
  const now = Date.now();
  document.getElementById('clock').textContent = fmtClock(now instanceof Date ? now : new Date(now));

  maybeTriggerStorm(now);

  // spawn
  const storming = now < STATE.stormUntil;
  if (now - lastSpawnAt > nextSpawnDelay){
    spawnIncident();
    lastSpawnAt = now;
    nextSpawnDelay = storming ? rand(900,2200) : rand(4000,9000);
  }
  // progress lifecycle
  let changed = false;
  for (const inc of activeIncidents()){
    if (now >= inc.nextAt){ advanceIncident(inc); changed = true; }
  }
  tickAgentsMovement();
  updateNavBadge();
  refreshOpenPanels(); // tracking panels update regardless of the view currently on screen
  if (STATE.view === 'control:live'){
    refreshLiveish(); // every tick, for smooth agent-marker movement on the map
  } else if (changed && SAFE_FULL_REFRESH_VIEWS.includes(STATE.view)){
    refreshCurrentView();
  }
  // Other views (Résidents & sites, Paramètres, Analytics, Rôles, Facturation, Tenants…)
  // are intentionally left untouched by background ticks — see refreshLiveish() above.
}
/* ============================================================
   INIT — démarrage réel du tableau de bord (heartbeat + premiers
   incidents de démo). N'est appelé qu'une fois l'authentification
   dispatcher résolue — voir bloc AUTH ci-dessous.
   ============================================================ */
function startApp(){
  setInterval(heartbeat, 1000);
  for (let i=0;i<3;i++) spawnIncident();
  STATE.incidents.forEach(inc => { inc.createdAt -= randi(30000,90000); inc.nextAt = Date.now() + rand(1000,3000); });
  renderLive();
  document.getElementById('clock').textContent = fmtClock(new Date());
}

/* ============================================================
   AUTH — authentification dispatcher (Supabase, e-mail/mot de passe)
   ============================================================ */
// Contrairement à agent-app/ (téléphone + code OTP), le dispatcher est un
// utilisateur back-office : e-mail + mot de passe, via le provider "Email"
// de Supabase Auth (activé par défaut, aucune configuration dashboard
// requise contrairement à Twilio Verify pour agent-app). Même principe de
// repli que le reste du projet : si shared/wallu-supabase.js est inerte
// (CDN bloqué), on retombe directement sur l'ancien comportement — accès
// direct, identité de démonstration figée.
const screenLogin = document.getElementById('screen-login');
const appRoot = document.getElementById('app');
const loginTitle = document.getElementById('login-title');
const loginSub = document.getElementById('login-sub');
const loginNameGroup = document.getElementById('login-name-group');
const loginNameInput = document.getElementById('login-name');
const loginEmailInput = document.getElementById('login-email');
const loginPasswordInput = document.getElementById('login-password');
const loginError = document.getElementById('login-error');
const loginNotice = document.getElementById('login-notice');
const btnLoginSubmit = document.getElementById('btn-login-submit');
const btnLoginToggle = document.getElementById('btn-login-toggle');
const loginToggleText = document.getElementById('login-toggle-text');

let loginMode = 'signin'; // 'signin' | 'signup'
function setLoginMode(mode){
  loginMode = mode;
  loginError.style.display = 'none';
  loginNotice.style.display = 'none';
  if (mode === 'signup'){
    loginTitle.textContent = 'Créer un compte dispatcher';
    loginSub.textContent = 'Première connexion : créez votre accès au centre de contrôle.';
    loginNameGroup.style.display = '';
    btnLoginSubmit.textContent = 'Créer le compte';
    loginToggleText.textContent = 'Déjà un compte ?';
    btnLoginToggle.textContent = 'Se connecter';
  } else {
    loginTitle.textContent = 'Connexion dispatcher';
    loginSub.textContent = 'Accédez au centre de contrôle avec votre e-mail professionnel.';
    loginNameGroup.style.display = 'none';
    btnLoginSubmit.textContent = 'Se connecter';
    loginToggleText.textContent = 'Pas encore de compte ?';
    btnLoginToggle.textContent = 'Créer un compte dispatcher';
  }
}
btnLoginToggle.addEventListener('click', () => setLoginMode(loginMode === 'signin' ? 'signup' : 'signin'));

function setLoginBusy(busy){
  btnLoginSubmit.disabled = busy;
  if (busy) btnLoginSubmit.textContent = 'Veuillez patienter…';
  else btnLoginSubmit.textContent = loginMode === 'signup' ? 'Créer le compte' : 'Se connecter';
}
function showLoginError(msg){ loginNotice.style.display = 'none'; loginError.textContent = msg; loginError.style.display = ''; }
function showLoginNotice(msg){ loginError.style.display = 'none'; loginNotice.textContent = msg; loginNotice.style.display = ''; }

function initials(name){
  return (name || '').trim().split(/\s+/).slice(0,2).map(w => w[0]).join('').toUpperCase() || 'WA';
}
function applyDispatcherIdentity(name){
  const av = document.querySelector('#user-chip-btn .avatar');
  if (av) av.textContent = initials(name);
  document.querySelectorAll('.who .name, .menu-user-head .n').forEach(el => { el.textContent = name; });
  document.querySelectorAll('.who .role, .menu-user-head .r').forEach(el => { el.textContent = 'Dispatcher'; });
}

// Self-provisioning, même schéma que agent-app/js/app.js : la ligne profiles
// n'existe pas encore à la toute première connexion (RLS: profiles_insert_self
// autorise l'utilisateur à créer sa propre ligne, id = auth.uid()).
async function ensureDispatcherProfile(user, fallbackName){
  const { data: existing } = await WalluSupabase.from('profiles').select('name').eq('id', user.id).maybeSingle();
  if (existing && existing.name) return existing.name;
  const name = fallbackName || user.email;
  await WalluSupabase.from('profiles').upsert(
    { id: user.id, tenant_id: WALLU_TENANT_ID, role: 'dispatcher', email: user.email, name },
    { onConflict: 'id' }
  );
  return name;
}

async function enterApp(user, fallbackName){
  const name = await ensureDispatcherProfile(user, fallbackName);
  applyDispatcherIdentity(name);
  screenLogin.style.display = 'none';
  appRoot.style.display = '';
  startApp();
}

// Messages d'erreur Supabase Auth les plus fréquents à ce stade du flux,
// traduits pour l'utilisateur — tout message non reconnu s'affiche tel quel
// (anglais) plutôt que de masquer l'information.
const AUTH_ERROR_FR = {
  'Invalid login credentials': 'E-mail ou mot de passe incorrect.',
  'Email not confirmed': 'Cette adresse n\'a pas encore été confirmée — vérifiez votre boîte mail (et les spams) pour le lien de confirmation envoyé à la création du compte.',
  'User already registered': 'Un compte existe déjà avec cet e-mail — utilisez plutôt « Se connecter ».',
  'Password should be at least 6 characters': 'Le mot de passe doit contenir au moins 6 caractères.',
  'Unable to validate email address: invalid format': 'Adresse e-mail invalide.',
};
function translateAuthError(err){
  const msg = err && err.message;
  return AUTH_ERROR_FR[msg] || msg || 'Une erreur est survenue.';
}

btnLoginSubmit.addEventListener('click', async () => {
  const email = loginEmailInput.value.trim();
  const password = loginPasswordInput.value;
  if (!email || !password){ showLoginError('Entrez votre e-mail et votre mot de passe.'); return; }
  setLoginBusy(true);
  try {
    if (loginMode === 'signup'){
      const name = loginNameInput.value.trim();
      if (!name){ showLoginError('Entrez votre nom complet.'); setLoginBusy(false); return; }
      const { data, error } = await WalluSupabase.auth.signUp({ email, password });
      if (error) throw error;
      if (!data.session){
        showLoginNotice('Compte créé — vérifiez votre boîte mail pour confirmer votre adresse, puis connectez-vous.');
        setLoginMode('signin');
        setLoginBusy(false);
        return;
      }
      await enterApp(data.user, name);
    } else {
      const { data, error } = await WalluSupabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      await enterApp(data.user);
    }
  } catch (err){
    showLoginError(translateAuthError(err));
    setLoginBusy(false);
  }
});

(async function bootAuth(){
  if (!window.WalluSupabase){
    appRoot.style.display = '';
    screenLogin.style.display = 'none';
    startApp();
    return;
  }
  const { data: { session } } = await WalluSupabase.auth.getSession();
  if (session && session.user){
    await enterApp(session.user);
  }
  // sinon : on reste sur l'écran de connexion, déjà affiché par défaut.
})();
