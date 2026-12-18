-- ============================================================
-- WALLU — RPC de lookup résident (pré-auth), équivalent de
-- rpc_find_agent_by_phone (agent-app) pour resident-app : vérifie qu'un
-- numéro de téléphone correspond à un appartement connu du tenant avant
-- d'autoriser l'envoi d'un code OTP, et renvoie l'identité à afficher
-- (nom, logement, résidence + coordonnées GPS pour la carte).
-- SECURITY DEFINER + accordée à anon : doit être appelable avant toute
-- authentification, comme rpc_find_agent_by_phone. Ne renvoie jamais plus
-- d'information qu'un trousseau de clés/interphone physique ne révélerait
-- déjà (nom du résident, logement, résidence) — rien de sensible.
create or replace function rpc_find_apartment_by_phone(p_tenant_id text, p_phone text)
returns table (
  apartment_id uuid,
  unit text,
  resident_name text,
  phone text,
  building_code text,
  residence_id text,
  residence_name text,
  lat double precision,
  lng double precision
)
language sql security definer stable
set search_path = public
as $$
  select
    a.id, a.unit, a.resident_name, a.phone,
    b.code, r.id, r.name,
    ST_Y(r.center::geometry), ST_X(r.center::geometry)
  from apartments a
  join buildings b on b.id = a.building_id
  join residences r on r.id = b.residence_id
  where r.tenant_id = p_tenant_id
    and regexp_replace(regexp_replace(a.phone, '\D', '', 'g'), '^221', '')
        = regexp_replace(regexp_replace(p_phone, '\D', '', 'g'), '^221', '')
  limit 1
$$;
grant execute on function rpc_find_apartment_by_phone(text, text) to anon, authenticated;
