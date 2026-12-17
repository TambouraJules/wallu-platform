-- ============================================================
-- WALLU — données de départ pour le tenant démo Sentinel Sécurité SN
-- ============================================================
-- Reprend exactement RESIDENCES et AGENT_SEED de control-center/js/app.js,
-- converti en coordonnées GPS réelles via shared/wallu-geo.js::gpsFromXY
-- (même point, même ville — Dakar — que la carte stylisée du control-center).
-- Nécessaire pour que rpc_find_agent_by_phone (agent-app, tâche #5) ait des
-- lignes à trouver : avant cette seed, `agents` était vide.

insert into tenants (id, name) values
  ('sentinel-securite-sn', 'Sentinel Sécurité SN')
on conflict (id) do nothing;

insert into residences (id, tenant_id, name, quartier, center, radius_m, notify) values
  ('RES-ALM','sentinel-securite-sn','Résidence Almadies','Almadies', ST_SetSRID(ST_MakePoint(-17.5160, 14.74789),4326)::geography, 300, 'security_residents'),
  ('RES-NGO','sentinel-securite-sn','Résidence Ngor','Ngor', ST_SetSRID(ST_MakePoint(-17.50484, 14.74915),4326)::geography, 500, 'security_residents'),
  ('RES-MER','sentinel-securite-sn','Résidence Mermoz','Mermoz', ST_SetSRID(ST_MakePoint(-17.51672, 14.74243),4326)::geography, 400, 'security_residents'),
  ('RES-FAN','sentinel-securite-sn','Résidence Fann','Fann', ST_SetSRID(ST_MakePoint(-17.50508, 14.74306),4326)::geography, 600, 'security_only')
on conflict (id) do nothing;

insert into agents (id, tenant_id, name, phone, role, vehicle, skills, home_zone) values
  ('SEC-001','sentinel-securite-sn','Moustapha Diagne','+221 77 512 34 08','Chef d’équipe','moto', array['Premiers secours','Intervention rapide'], 'RES-ALM'),
  ('SEC-002','sentinel-securite-sn','Ndèye Fatou Diop','+221 78 233 91 47','Agent de sécurité','voiture', array['Médiation','K9'], 'RES-NGO'),
  ('SEC-003','sentinel-securite-sn','Abdou Karim Sène','+221 76 044 61 90','Agent de sécurité','pied', array['Premiers secours'], 'RES-MER'),
  ('SEC-004','sentinel-securite-sn','Fatoumata Bâ','+221 70 918 27 33','Agent de sécurité','moto', array['Intervention rapide','Médiation'], 'RES-FAN'),
  ('SEC-005','sentinel-securite-sn','Malick Thiam','+221 77 305 88 12','Chef d’équipe','voiture', array['K9','Intervention rapide'], 'RES-ALM'),
  ('SEC-006','sentinel-securite-sn','Aissatou Dème','+221 78 662 40 59','Agent de sécurité','pied', array['Premiers secours','Médiation'], 'RES-NGO'),
  ('SEC-007','sentinel-securite-sn','Cheikh Tidiane Fall','+221 76 819 53 21','Agent de sécurité','moto', array['Intervention rapide'], 'RES-MER'),
  ('SEC-008','sentinel-securite-sn','Coumba Ndoye','+221 70 447 96 84','Superviseur de secteur','voiture', array['Premiers secours','K9'], 'RES-FAN'),
  ('SEC-009','sentinel-securite-sn','Youssou Mbengue','+221 77 258 70 16','Agent de sécurité','pied', array['Médiation'], 'RES-ALM'),
  ('SEC-010','sentinel-securite-sn','Aida Sow','+221 78 594 12 37','Agent de sécurité','moto', array['Intervention rapide','Premiers secours'], 'RES-NGO'),
  ('SEC-011','sentinel-securite-sn','Ibrahima Ngom','+221 76 371 84 60','Agent de sécurité','voiture', array['K9'], 'RES-MER'),
  ('SEC-012','sentinel-securite-sn','Sokhna Astou Diop','+221 70 826 59 42','Agent de sécurité','pied', array['Premiers secours','Intervention rapide'], 'RES-FAN')
on conflict (id) do nothing;
