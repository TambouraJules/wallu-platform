-- ============================================================
-- WALLU — policies RLS (tâche #4)
-- ============================================================
-- S'appuie sur supabase/schema.sql (déjà appliqué) et sur `profiles` comme
-- pont entre auth.users et l'identité métier (resident | agent | dispatcher).
--
-- Fonction utilitaire : lit le profil Wallu de l'utilisateur authentifié
-- courant. SECURITY DEFINER pour contourner le RLS de `profiles` lui-même —
-- sinon chaque policy qui l'appelle déclencherait une récursion sur la
-- policy de lecture de `profiles`. C'est le mécanisme standard recommandé
-- par Supabase pour ce genre de table-pont.
create or replace function wallu_current_profile()
returns table (tenant_id text, role wallu_role, phone text, apartment_id uuid, agent_id text)
language sql security definer stable
set search_path = public
as $$
  select tenant_id, role, phone, apartment_id, agent_id
  from profiles
  where id = auth.uid()
$$;

grant execute on function wallu_current_profile() to anon, authenticated;

-- ------------------------------------------------------------
-- tenants — lecture seule, limitée à son propre tenant
-- ------------------------------------------------------------
create policy tenants_select_own on tenants
  for select using (id = (select tenant_id from wallu_current_profile()));

-- ------------------------------------------------------------
-- profiles
-- ------------------------------------------------------------
create policy profiles_select_self on profiles
  for select using (id = auth.uid());

create policy profiles_select_tenant_dispatcher on profiles
  for select using (
    exists (select 1 from wallu_current_profile() cp
            where cp.role = 'dispatcher' and cp.tenant_id = profiles.tenant_id)
  );

create policy profiles_insert_self on profiles
  for insert with check (id = auth.uid());

create policy profiles_update_self on profiles
  for update using (id = auth.uid()) with check (id = auth.uid());

-- ------------------------------------------------------------
-- residences / buildings / apartments
-- ------------------------------------------------------------
create policy residences_select_tenant on residences
  for select using (tenant_id = (select tenant_id from wallu_current_profile()));

create policy residences_write_dispatcher on residences
  for all using (
    exists (select 1 from wallu_current_profile() cp
            where cp.role = 'dispatcher' and cp.tenant_id = residences.tenant_id)
  ) with check (
    exists (select 1 from wallu_current_profile() cp
            where cp.role = 'dispatcher' and cp.tenant_id = residences.tenant_id)
  );

create policy buildings_select_tenant on buildings
  for select using (
    exists (select 1 from residences r
            where r.id = buildings.residence_id
              and r.tenant_id = (select tenant_id from wallu_current_profile()))
  );

create policy buildings_write_dispatcher on buildings
  for all using (
    exists (select 1 from residences r
            join wallu_current_profile() cp on cp.tenant_id = r.tenant_id and cp.role = 'dispatcher'
            where r.id = buildings.residence_id)
  ) with check (
    exists (select 1 from residences r
            join wallu_current_profile() cp on cp.tenant_id = r.tenant_id and cp.role = 'dispatcher'
            where r.id = buildings.residence_id)
  );

create policy apartments_select_self on apartments
  for select using (id = (select apartment_id from wallu_current_profile()));

create policy apartments_select_tenant_staff on apartments
  for select using (
    exists (
      select 1 from buildings b join residences r on r.id = b.residence_id
      join wallu_current_profile() cp on cp.tenant_id = r.tenant_id
      where b.id = apartments.building_id and cp.role in ('dispatcher','agent')
    )
  );

create policy apartments_write_dispatcher on apartments
  for all using (
    exists (
      select 1 from buildings b join residences r on r.id = b.residence_id
      join wallu_current_profile() cp on cp.tenant_id = r.tenant_id and cp.role = 'dispatcher'
      where b.id = apartments.building_id
    )
  ) with check (
    exists (
      select 1 from buildings b join residences r on r.id = b.residence_id
      join wallu_current_profile() cp on cp.tenant_id = r.tenant_id and cp.role = 'dispatcher'
      where b.id = apartments.building_id
    )
  );

-- ------------------------------------------------------------
-- resident_security_codes — jamais de policy SELECT (voir schema.sql) :
-- même le résident propriétaire ne relit jamais son propre hash, seule une
-- fonction dédiée (tâche #5) le compare côté serveur. Seules l'écriture
-- initiale et la mise à jour sont ouvertes, au propriétaire uniquement.
-- ------------------------------------------------------------
create policy resident_codes_insert_self on resident_security_codes
  for insert with check (apartment_id = (select apartment_id from wallu_current_profile()));

create policy resident_codes_update_self on resident_security_codes
  for update using (apartment_id = (select apartment_id from wallu_current_profile()))
  with check (apartment_id = (select apartment_id from wallu_current_profile()));

-- ------------------------------------------------------------
-- agents
-- ------------------------------------------------------------
create policy agents_select_self on agents
  for select using (id = (select agent_id from wallu_current_profile()));

create policy agents_select_tenant_staff on agents
  for select using (
    exists (select 1 from wallu_current_profile() cp
            where cp.tenant_id = agents.tenant_id and cp.role in ('dispatcher','agent'))
  );

create policy agents_write_dispatcher on agents
  for all using (
    exists (select 1 from wallu_current_profile() cp
            where cp.role = 'dispatcher' and cp.tenant_id = agents.tenant_id)
  ) with check (
    exists (select 1 from wallu_current_profile() cp
            where cp.role = 'dispatcher' and cp.tenant_id = agents.tenant_id)
  );

-- ------------------------------------------------------------
-- agent_positions
-- ------------------------------------------------------------
create policy agent_positions_insert_self on agent_positions
  for insert with check (agent_id = (select agent_id from wallu_current_profile()));

create policy agent_positions_select_self on agent_positions
  for select using (agent_id = (select agent_id from wallu_current_profile()));

create policy agent_positions_select_dispatcher on agent_positions
  for select using (
    exists (select 1 from agents a
            join wallu_current_profile() cp on cp.tenant_id = a.tenant_id and cp.role = 'dispatcher'
            where a.id = agent_positions.agent_id)
  );

-- ------------------------------------------------------------
-- incidents
-- ------------------------------------------------------------
create policy incidents_select_resident on incidents
  for select using (
    resident_phone = (select phone from wallu_current_profile())
    and tenant_id = (select tenant_id from wallu_current_profile())
  );

create policy incidents_insert_resident on incidents
  for insert with check (
    resident_phone = (select phone from wallu_current_profile())
    and tenant_id = (select tenant_id from wallu_current_profile())
    and (select role from wallu_current_profile()) = 'resident'
  );

create policy incidents_update_resident on incidents
  for update using (
    resident_phone = (select phone from wallu_current_profile())
    and tenant_id = (select tenant_id from wallu_current_profile())
  ) with check (
    resident_phone = (select phone from wallu_current_profile())
    and tenant_id = (select tenant_id from wallu_current_profile())
  );

create policy incidents_select_agent on incidents
  for select using (agent_id = (select agent_id from wallu_current_profile()));

create policy incidents_update_agent on incidents
  for update using (agent_id = (select agent_id from wallu_current_profile()))
  with check (agent_id = (select agent_id from wallu_current_profile()));

create policy incidents_all_dispatcher on incidents
  for all using (
    exists (select 1 from wallu_current_profile() cp
            where cp.role = 'dispatcher' and cp.tenant_id = incidents.tenant_id)
  ) with check (
    exists (select 1 from wallu_current_profile() cp
            where cp.role = 'dispatcher' and cp.tenant_id = incidents.tenant_id)
  );

-- ------------------------------------------------------------
-- incident_events
-- ------------------------------------------------------------
create policy incident_events_select on incident_events
  for select using (
    exists (
      select 1 from incidents i
      where i.id = incident_events.incident_id
        and (
          i.resident_phone = (select phone from wallu_current_profile())
          or i.agent_id = (select agent_id from wallu_current_profile())
          or exists (select 1 from wallu_current_profile() cp
                     where cp.role = 'dispatcher' and cp.tenant_id = i.tenant_id)
        )
    )
  );

create policy incident_events_insert on incident_events
  for insert with check (
    exists (
      select 1 from incidents i
      where i.id = incident_events.incident_id
        and (
          i.resident_phone = (select phone from wallu_current_profile())
          or i.agent_id = (select agent_id from wallu_current_profile())
          or exists (select 1 from wallu_current_profile() cp
                     where cp.role = 'dispatcher' and cp.tenant_id = i.tenant_id)
        )
    )
  );

-- ------------------------------------------------------------
-- incident_closures
-- ------------------------------------------------------------
create policy incident_closures_select on incident_closures
  for select using (
    exists (
      select 1 from incidents i
      where i.id = incident_closures.incident_id
        and (
          i.resident_phone = (select phone from wallu_current_profile())
          or i.agent_id = (select agent_id from wallu_current_profile())
          or exists (select 1 from wallu_current_profile() cp
                     where cp.role = 'dispatcher' and cp.tenant_id = i.tenant_id)
        )
    )
  );

create policy incident_closures_insert_agent on incident_closures
  for insert with check (
    exists (
      select 1 from incidents i
      where i.id = incident_closures.incident_id
        and i.agent_id = (select agent_id from wallu_current_profile())
    )
  );

-- ------------------------------------------------------------
-- zone_alerts
-- ------------------------------------------------------------
create policy zone_alerts_select_tenant on zone_alerts
  for select using (tenant_id = (select tenant_id from wallu_current_profile()));

create policy zone_alerts_write_dispatcher on zone_alerts
  for all using (
    exists (select 1 from wallu_current_profile() cp
            where cp.role = 'dispatcher' and cp.tenant_id = zone_alerts.tenant_id)
  ) with check (
    exists (select 1 from wallu_current_profile() cp
            where cp.role = 'dispatcher' and cp.tenant_id = zone_alerts.tenant_id)
  );

-- ------------------------------------------------------------
-- audit_log — lecture dispatcher uniquement ; écriture ouverte à tout
-- membre authentifié du tenant (simple journal, pas une surface sensible
-- en écriture), jamais de policy update/delete : un journal ne se modifie
-- pas après coup.
-- ------------------------------------------------------------
create policy audit_log_select_dispatcher on audit_log
  for select using (
    exists (select 1 from wallu_current_profile() cp
            where cp.role = 'dispatcher' and cp.tenant_id = audit_log.tenant_id)
  );

create policy audit_log_insert_tenant on audit_log
  for insert with check (tenant_id = (select tenant_id from wallu_current_profile()));
