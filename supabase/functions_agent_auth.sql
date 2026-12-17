-- ============================================================
-- WALLU — recherche d'agent par téléphone, avant authentification
-- ============================================================
-- Remplace la vérification faite jusqu'ici côté client par
-- shared/wallu-directory.js (une liste en localStorage, lisible et
-- modifiable par n'importe qui depuis les devtools) par une vraie
-- vérification côté serveur : avant même d'envoyer un code OTP, agent-app
-- doit savoir si le numéro tapé correspond à un agent enregistré par un
-- dispatcher pour ce tenant.
--
-- Cet appel a lieu AVANT l'authentification (aucune session encore), donc
-- il doit être accessible au rôle `anon` — mais il ne renvoie que ce que
-- l'ancien roster localStorage exposait déjà ouvertement (nom, rôle,
-- véhicule, compétences), jamais plus, et seulement pour une correspondance
-- exacte de numéro (jamais un listing complet comme le faisait l'ancien
-- WalluDirectory.getRoster côté client).
--
-- La normalisation (ignorer espaces/ponctuation, ignorer un préfixe "221")
-- reproduit exactement shared/wallu-directory.js::normalizePhone().
create or replace function rpc_find_agent_by_phone(p_tenant_id text, p_phone text)
returns table (id text, name text, phone text, role text, vehicle text, skills text[])
language sql security definer stable
set search_path = public
as $$
  select a.id, a.name, a.phone, a.role, a.vehicle, a.skills
  from agents a
  where a.tenant_id = p_tenant_id
    and regexp_replace(regexp_replace(a.phone, '\D', '', 'g'), '^221', '')
        = regexp_replace(regexp_replace(p_phone, '\D', '', 'g'), '^221', '')
  limit 1
$$;

grant execute on function rpc_find_agent_by_phone(text, text) to anon, authenticated;
