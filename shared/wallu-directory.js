"use strict";
/* ============================================================
   WALLU DIRECTORY — a tenant's registered field-agent phone roster,
   shared between control-center (where a tenant admin registers/edits
   each agent's phone number and role, on the "Agents" page) and
   agent-app (where login only reaches the OTP step for a phone number
   found in this roster).

   SECURITY RATIONALE — this is the client-side stand-in for a real
   "employee directory" / MDM allowlist check. agent-app's login is
   presentational (any 4-digit code passes the OTP step, see its own
   AUTH FLOW comment) because there is no real SMS gateway here. But a
   *phone number* alone is a weak factor even with a real OTP gateway —
   anyone could type any number into the phone screen and receive/guess
   a code for it. Restricting which numbers can even reach that OTP step
   to ones a tenant admin explicitly registered is a standard control for
   closed workforce apps (device/number allowlisting): it stops an
   arbitrary phone from posing as one of the tenant's agents, on top of
   whatever the OTP factor itself provides.

   PERSISTENCE — localStorage only, so it's visible to every Wallu app
   sharing this origin (same mechanism the rest of the platform assumes
   for "same browser, same host" sharing — see ARCHITECTURE-PROPOSAL.md).
   Never a network call. Silent/no-throw on any failure (private
   browsing, disabled storage, or the two apps opened on different
   origins for standalone testing) so neither app ever breaks for lack
   of it — same fallback discipline as shared/wallu-bus.js. When the
   directory can't be reached at all, agent-app falls back to its own
   single built-in demo profile so the app stays usable standalone.
   ============================================================ */
(function(global){
  const KEY = 'wallu-agent-directory';

  // Compares on local digits only (strips "+221", spaces, punctuation) so
  // "+221 77 512 34 08", "775123408" and "77 512 34 08" all match the same
  // registered entry regardless of how either screen formats it.
  function normalizePhone(raw){
    return String(raw||'').replace(/\D/g,'').replace(/^221/, '');
  }

  function readAll(){
    try{
      const raw = localStorage.getItem(KEY);
      return raw ? JSON.parse(raw) : {};
    }catch(e){ return {}; }
  }
  function writeAll(all){
    try{ localStorage.setItem(KEY, JSON.stringify(all)); }catch(e){ /* ignore — directory just won't persist this run */ }
  }

  // roster: [{ id, name, phone, role, vehicle, skills, homeZone }, ...]
  function setRoster(tenantId, roster){
    const all = readAll();
    all[tenantId] = roster;
    writeAll(all);
  }
  function getRoster(tenantId){
    return readAll()[tenantId] || [];
  }
  function findByPhone(tenantId, phone){
    const needle = normalizePhone(phone);
    if (!needle) return null;
    return getRoster(tenantId).find(a => normalizePhone(a.phone) === needle) || null;
  }

  global.WalluDirectory = { setRoster, getRoster, findByPhone, normalizePhone };
})(window);
