"use strict";
/* ============================================================
   WALLU SUPABASE — shared real-backend client (Palier 2).
   ------------------------------------------------------------
   One Supabase project backs all three apps (resident-app, control-center,
   agent-app) and the tenant's data, the same way shared/wallu-bus.js used
   to stand in for a backend with BroadcastChannel+IndexedDB. This file is
   the only place the project URL and public key are written down — every
   app loads the Supabase JS library from a CDN, then this file, then its
   own app.js, so `WalluSupabase` is already a ready-to-use client by the
   time app.js runs.

   SECURITY NOTE — the key below is the "publishable"/"anon" key, made to
   be shipped in client-side code exactly like this (it is the modern
   equivalent of what used to be called the Supabase "anon" key). It grants
   no access by itself: every table it can reach is protected by Row Level
   Security policies (see supabase/rls_policies.sql) that key off the
   signed-in user's own identity. Never put the "service_role" key here —
   that one bypasses RLS entirely and must stay server-side only, which
   this project (100% static, no server) never has.
   ============================================================ */
(function(global){
  if (typeof supabase === 'undefined') {
    console.warn('[WalluSupabase] la bibliothèque @supabase/supabase-js ne sest pas chargée — vérifiez la balise <script> du CDN dans cette page, chargée avant ce fichier.');
    return;
  }
  const SUPABASE_URL = 'https://btzsrjifdjjcvoxzypct.supabase.co';
  const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_izSylZ21AmjF7NqHK39sQw_VWigNtm5';

  global.WalluSupabase = supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
})(window);
