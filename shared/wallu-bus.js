"use strict";
/* ============================================================
   WALLU BUS — shared pub/sub between resident-app, control-center and
   agent-app when all three are hosted under the same origin (see
   ../ARCHITECTURE-PROPOSAL.md, "Palier 1"). Uses BroadcastChannel for
   instant delivery to every tab currently open on that origin, and a small
   IndexedDB log so a tab opened after an event fired (e.g. control-center
   opened mid-round) can still catch up on recent history via getRecent().

   This never talks to a server — it is a same-browser, same-origin channel
   only, exactly the limit documented in the architecture proposal. It is
   deliberately silent (never throws) when BroadcastChannel/IndexedDB are
   unavailable, or when the three apps are opened on different origins/ports
   for standalone testing, so an app never breaks for lack of the bus.

   Event vocabulary published on this bus (see ARCHITECTURE-PROPOSAL.md):
     agent.position          { agentCode, name, lat, lng, activity, incidentId, roundProgress }
     agent.checkpoint_scanned{ agentCode, roundId, checkpointId, name, lat, lng, scannedAt }
     agent.sos_triggered     { agentCode, reason, lat, lng }
     agent.sos_canceled      { agentCode }
     agent.report_closed     { agentCode, incidentId, residence, unit, outcome, notes,
                                photoAt, photoGeo, signatureAt, signatureGeo, closedAt,
                                distPhotoM, distSigM, suspicious, reasons }
   ============================================================ */
(function(global){
  const CHANNEL_NAME = 'wallu-bus';
  const DB_NAME = 'wallu-bus-db';
  const STORE = 'events';
  const MAX_EVENTS = 500;

  let channel = null;
  try { channel = new BroadcastChannel(CHANNEL_NAME); } catch(e){ /* unsupported — bus still works within a single page via subscribe() */ }

  let dbPromise = null;
  function openDb(){
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve) => {
      if (typeof indexedDB === 'undefined'){ resolve(null); return; }
      try{
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE)){
            const store = db.createObjectStore(STORE, { keyPath:'id', autoIncrement:true });
            store.createIndex('type', 'type', { unique:false });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      }catch(e){ resolve(null); }
    });
    return dbPromise;
  }
  async function logToDb(evt){
    const db = await openDb();
    if (!db) return;
    try{
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).add(evt);
      if (Math.random() < 0.1) pruneDb(db); // occasional prune, not on every write
    }catch(e){ /* ignore */ }
  }
  function pruneDb(db){
    try{
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      store.count().onsuccess = function(){
        const over = this.result - MAX_EVENTS;
        if (over <= 0) return;
        let deleted = 0;
        store.openCursor().onsuccess = function(e){
          const cursor = e.target.result;
          if (cursor && deleted < over){ cursor.delete(); deleted++; cursor.continue(); }
        };
      };
    }catch(e){ /* ignore */ }
  }

  const localSubscribers = new Map(); // type -> Set(callback)
  function dispatchLocal(evt){
    const subs = localSubscribers.get(evt.type);
    if (subs) subs.forEach(cb => { try{ cb(evt.payload, evt); }catch(e){ console.error('wallu-bus subscriber error', e); } });
  }
  if (channel) channel.onmessage = (e) => dispatchLocal(e.data);

  function publish(type, payload){
    const evt = { type, payload, ts: Date.now() };
    if (channel){ try{ channel.postMessage(evt); }catch(e){} }
    dispatchLocal(evt); // so the publishing page's own subscribers see it too, with or without BroadcastChannel
    logToDb(evt);
  }
  function subscribe(type, cb){
    if (!localSubscribers.has(type)) localSubscribers.set(type, new Set());
    localSubscribers.get(type).add(cb);
    return () => { const s = localSubscribers.get(type); if (s) s.delete(cb); };
  }
  function getRecent(type, limit){
    return openDb().then((db) => new Promise((resolve) => {
      if (!db){ resolve([]); return; }
      try{
        const tx = db.transaction(STORE, 'readonly');
        const idx = tx.objectStore(STORE).index('type');
        const out = [];
        const req = idx.openCursor(IDBKeyRange.only(type), 'prev');
        req.onsuccess = (e) => {
          const cursor = e.target.result;
          if (cursor && out.length < (limit||50)){ out.push(cursor.value); cursor.continue(); }
          else resolve(out.reverse());
        };
        req.onerror = () => resolve([]);
      }catch(e){ resolve([]); }
    }));
  }

  global.WalluBus = { publish, subscribe, getRecent };
})(window);
