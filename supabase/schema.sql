-- ============================================================
-- WALLU — schéma Postgres (Supabase), palier 2 de ARCHITECTURE-PROPOSAL.md
-- ============================================================
-- Conçu à partir du modèle de données déjà en place côté client :
--   control-center/js/app.js   (RESIDENCES, AGENT_SEED, incidents, ZONE_ALERT_*)
--   shared/wallu-directory.js  (roster agents par téléphone)
--   resident-app/js/app.js     (code de détresse / code de sécurité)
--   agent-app/js/app.js        (positions GPS, photo+signature de clôture)
--
-- Les identifiants texte lisibles déjà utilisés côté client (ex. 'RES-ALM',
-- 'SEC-001', 'INC-20261217-88069') sont conservés tels quels comme clés
-- primaires plutôt que remplacés par des UUID, pour limiter les changements
-- nécessaires côté JS au moment du branchement (tâche #5 du plan).
--
-- Policies RLS volontairement absentes de ce fichier — elles font l'objet
-- d'une tâche dédiée (#4) une fois ce schéma validé, pour ne pas mélanger
-- la question "quelles tables, quelles colonnes" et "qui a le droit de voir
-- quoi", qui mérite sa propre relecture.
-- ============================================================

create extension if not exists postgis;

-- ------------------------------------------------------------
-- Identité & organisation
-- ------------------------------------------------------------

create table tenants (
  id          text primary key,              -- ex. 'sentinel-securite-sn' (= WALLU_TENANT_ID)
  name        text not null,                  -- ex. 'Sentinel Sécurité SN'
  plan        text not null default 'business',
  created_at  timestamptz not null default now()
);

-- Table-pont entre l'authentification Supabase (auth.users, un compte par
-- numéro de téléphone vérifié par OTP) et l'identité métier Wallu : un même
-- utilisateur authentifié est soit un résident (lié à apartments), soit un
-- agent de terrain (lié à agents), soit un dispatcher (lié seulement au tenant).
create type wallu_role as enum ('resident', 'agent', 'dispatcher');

-- apartment_id et agent_id n'ont pas de "references" inline : les tables
-- apartments et agents n'existent pas encore à ce stade du script. Les deux
-- contraintes de clé étrangère sont ajoutées plus bas par ALTER TABLE, une
-- fois ces tables créées.
create table profiles (
  id            uuid primary key references auth.users(id) on delete cascade,
  tenant_id     text not null references tenants(id),
  role          wallu_role not null,
  phone         text not null,                -- dénormalisé depuis auth.users pour les jointures/recherches
  apartment_id  uuid,                          -- rempli seulement si role = 'resident'
  agent_id      text,                          -- rempli seulement si role = 'agent'
  created_at    timestamptz not null default now()
);

-- ------------------------------------------------------------
-- Résidences / zones de géoclôture
-- ------------------------------------------------------------

create table residences (
  id            text primary key,             -- ex. 'RES-ALM'
  tenant_id     text not null references tenants(id),
  name          text not null,                -- ex. 'Résidence Almadies'
  quartier      text not null,
  center        geography(Point, 4326) not null,  -- vrai point GPS (lat/lng), remplace cx/cy
  radius_m      integer not null,             -- rayon réel de géoclôture, en mètres
  notify        text not null default 'security_residents'
                check (notify in ('security_only','security_residents')),
  -- Forme illustrative utilisée uniquement par la carte stylisée (SVG) du
  -- control-center — PAS la géoclôture réelle (c'est center + radius_m qui
  -- fait foi pour tout calcul de distance/appartenance à une zone).
  svg_poly      jsonb,
  created_at    timestamptz not null default now()
);

create index residences_center_idx on residences using gist (center);

create table buildings (
  id            uuid primary key default gen_random_uuid(),
  residence_id  text not null references residences(id) on delete cascade,
  code          text not null,                -- ex. 'A', 'B'
  unique (residence_id, code)
);

-- Le "répertoire" pré-provisionné des logements connus d'une résidence —
-- équivalent de APARTMENTS côté client. Un résident s'authentifie par
-- téléphone puis se voit relié à la ligne correspondante via profiles.apartment_id.
create table apartments (
  id            uuid primary key default gen_random_uuid(),
  building_id   uuid not null references buildings(id) on delete cascade,
  unit          text not null,                -- ex. 'A-101'
  resident_name text not null,
  phone         text not null,
  unique (building_id, unit)
);

alter table profiles
  add constraint profiles_apartment_fk foreign key (apartment_id) references apartments(id);

-- Codes "sécurité" / "détresse" d'un résident — jamais en clair. Comparés
-- via une fonction SECURITY DEFINER (à écrire en tâche #4/#5) plutôt
-- qu'exposés en lecture directe par la Data API.
create table resident_security_codes (
  apartment_id    uuid primary key references apartments(id) on delete cascade,
  safe_code_hash  text not null,
  duress_code_hash text not null,
  updated_at      timestamptz not null default now()
);

-- ------------------------------------------------------------
-- Agents de terrain
-- ------------------------------------------------------------

create table agents (
  id          text primary key,               -- ex. 'SEC-001'
  tenant_id   text not null references tenants(id),
  name        text not null,
  phone       text not null,
  role        text not null,                  -- 'Agent de sécurité' | 'Chef d’équipe' | 'Superviseur de secteur'
  vehicle     text,
  skills      text[] not null default '{}',
  home_zone   text references residences(id),
  on_duty     boolean not null default false,
  created_at  timestamptz not null default now()
);

alter table profiles
  add constraint profiles_agent_fk foreign key (agent_id) references agents(id);

-- Historique des positions — append-only, sert à la fois au "live" (dernière
-- ligne par agent) et au rejeu de trajectoire déjà proposé en Palier 2 de
-- ARCHITECTURE-PROPOSAL.md. Une vue dédiée donne la position courante.
-- incident_id n'a pas de "references" inline : la table incidents n'existe
-- pas encore à ce stade du script (voir ALTER TABLE plus bas, une fois
-- incidents créée).
create table agent_positions (
  id            bigint generated always as identity primary key,
  agent_id      text not null references agents(id) on delete cascade,
  position      geography(Point, 4326) not null,
  activity      text,                         -- libellé libre ('En route', 'Sur place', ...)
  incident_id   text,
  recorded_at   timestamptz not null default now()
);

create index agent_positions_agent_time_idx on agent_positions (agent_id, recorded_at desc);

create view agent_live_positions as
  select distinct on (agent_id) agent_id, position, activity, incident_id, recorded_at
  from agent_positions
  order by agent_id, recorded_at desc;

-- ------------------------------------------------------------
-- Incidents
-- ------------------------------------------------------------

create table incidents (
  id            text primary key,             -- ex. 'INC-20261217-88069'
  tenant_id     text not null references tenants(id),
  residence_id  text not null references residences(id),
  building_id   uuid references buildings(id),
  unit          text not null,
  resident_name text not null,
  resident_phone text not null,
  level         smallint not null check (level in (1,2,3)),  -- 1 Assistance, 2 Alerte sécurité, 3 Urgence critique
  type          text not null,
  status        text not null default 'CREATED'
                check (status in ('CREATED','DISPATCHED','ACKNOWLEDGED','RESPONDING','ON_SITE','RESOLVED','CLOSED')),
  position      geography(Point, 4326),
  battery_pct   smallint,
  agent_id      text references agents(id),
  eta_at        timestamptz,
  -- Protocole de contrainte : vu de l'extérieur, une annulation par code de
  -- détresse est identique à une annulation normale — seul duress=true change,
  -- lu uniquement côté control-center/agent-app, jamais renvoyé au résident.
  duress        boolean not null default false,
  channel       text not null default 'app' check (channel in ('app','sms')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  next_at       timestamptz
);

alter table agent_positions
  add constraint agent_positions_incident_fk foreign key (incident_id) references incidents(id);

create index incidents_tenant_status_idx on incidents (tenant_id, status);
create index incidents_residence_idx on incidents (residence_id);

-- Chronologie d'un incident (messages résident ↔ agent ↔ dispatcher).
create table incident_events (
  id            bigint generated always as identity primary key,
  incident_id   text not null references incidents(id) on delete cascade,
  at            timestamptz not null default now(),
  who           text not null,                -- 'resident' | 'agent' | 'dispatcher'
  name          text not null,
  text          text not null
);

create index incident_events_incident_idx on incident_events (incident_id, at);

-- Clôture d'un incident par un agent — photo + signature manuscrite,
-- avec le contrôle d'intégrité déjà présent côté client (distance entre le
-- point de capture et la résidence).
create table incident_closures (
  incident_id     text primary key references incidents(id) on delete cascade,
  photo_url       text,                        -- chemin dans le bucket Storage "incident-photos"
  signature_url   text,                        -- idem, bucket "incident-signatures"
  dist_photo_m    numeric,
  dist_signature_m numeric,
  suspicious      boolean not null default false,
  reasons         text[] not null default '{}',
  closed_at       timestamptz not null default now()
);

-- ------------------------------------------------------------
-- Alerte de zone (diffusion façon Cell Broadcast, push puis SMS)
-- ------------------------------------------------------------

create table zone_alerts (
  id              text primary key,           -- ex. 'ZA-...'
  tenant_id       text not null references tenants(id),
  scope_id        text not null,              -- id de résidence, ou 'ALL'
  scope_label     text not null,
  type            text not null check (type in ('info','safety','hazard','evac')),
  type_label      text not null,
  message         text not null check (char_length(message) <= 160),
  recipient_count integer not null,
  created_at      timestamptz not null default now()
);

-- ------------------------------------------------------------
-- Journal d'audit
-- ------------------------------------------------------------

create table audit_log (
  id          bigint generated always as identity primary key,
  tenant_id   text not null references tenants(id),
  actor       text not null,                  -- ex. 'USER-A-101', 'SEC-001', 'dispatcher:Aicha Diop'
  action      text not null,
  target_id   text,
  icon        text,
  at          timestamptz not null default now()
);

create index audit_log_tenant_time_idx on audit_log (tenant_id, at desc);
