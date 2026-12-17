# Wallu — Audit d'architecture & proposition d'une plateforme reliée

## Statut — le Palier 1 est construit

Ce document a d'abord été écrit comme une proposition. Depuis, **le Palier 1 décrit plus bas a été implémenté** : `agent-app/` et `control-center/` sont désormais réellement reliés via `shared/wallu-bus.js` et `shared/wallu-geo.js`, sans backend. Le reste du document (audit, sources, palier 2) reste valable tel quel — il documente le raisonnement — mais partout où il dit « permettrait » ou « pourrait » à propos du palier 1, comprendre : « c'est fait ».

**Comment voir le lien en direct** : la démo reliée exige que les applications soient servies depuis **une seule et même origine** (`BroadcastChannel` ne franchit pas les ports différents). Concrètement :

```
cd wallu-platform
python3 -m http.server 8080
```

puis ouvrir, dans le **même navigateur** :
- `http://localhost:8080/control-center/index.html` (à laisser ouvert sur la vue « Live »)
- `http://localhost:8080/agent-app/index.html` (se connecter, accepter un dispatch, scanner une ronde, déclencher un SOS…)

Ouvrir chaque application séparément (deux serveurs sur deux ports différents, ou directement en `file://`) fonctionne toujours exactement comme avant — chaque application détecte l'absence de `shared/` et retombe silencieusement sur sa propre simulation indépendante, sans aucune erreur. C'est volontaire : la démo « ouvrir un seul fichier » qui a servi jusqu'ici continue de marcher pour une présentation rapide ; la démo reliée est un cran au-dessus, pour montrer le vrai potentiel de la plateforme.

**Ce qui est concrètement visible côté `control-center/`** une fois les deux applications ouvertes sous la même origine : dans la vue « Live », une nouvelle carte « Agents en direct (agent-app) » apparaît avec le statut de l'agent connecté (idle / en intervention / sur site / en ronde) et un fil d'événements (position, ronde, SOS, rapport de clôture) ; sur la carte de la ville, un marqueur bleu distinct (avec une traînée qui grandit) affiche la vraie position de l'agent, convertie automatiquement dans le repère de la carte via `shared/wallu-geo.js` ; le journal d'audit reçoit les vrais événements de l'agent (SOS déclenché/annulé, points de contrôle scannés, rapport de clôture transmis) — y compris le vrai contrôle d'intégrité (photo/signature vs. position de la résidence), calculé cette fois côté `agent-app/` à partir de ses propres coordonnées et publié tel quel, plutôt que simulé indépendamment côté `control-center/`.

**Mise à jour ultérieure — la carte de `control-center/` est passée sur de vraies rues.** La carte de la vue « Live » n'est plus un plan de ville schématique dessiné à la main : elle tourne maintenant sur de vraies tuiles (via Leaflet, la même librairie qu'utilise déjà `agent-app/`), avec zoom et déplacement à la souris — un rendu bien plus lisible qu'une carte abstraite pour un opérateur qui la regarde toute la journée. Le pont GPS `shared/wallu-geo.js`, construit pour le lien en direct décrit ci-dessus, rendait ce changement direct : chaque incident, agent et polygone de résidence, qui vivait déjà dans un repère x/y, est simplement converti en latitude/longitude au moment du dessin plutôt qu'au moment de recevoir une position d'`agent-app/`. Rien du moteur de simulation, du dispatch ou du géofencing n'a changé — uniquement la couche d'affichage. Si Leaflet ou les tuiles ne peuvent pas se charger (hors-ligne, réseau filtrant, vieux navigateur), `control-center/` retombe automatiquement sur l'ancien plan schématique, sans erreur — voir le README de `control-center/` pour le détail.

Deux ajustements faits en cours de route, pour qui reprendrait ce travail : (1) le fournisseur de tuiles a dû changer deux fois — le serveur brut d'OpenStreetMap bloque le trafic d'une application embarquée au-delà d'un usage très occasionnel, et les tuiles raster gratuites de CARTO exigent désormais un compte/une clé d'API — la source retenue est le service gratuit **World Street Map d'Esri**, qui ne demande aucune clé ; (2) la carte Leaflet a ses propres calques internes avec un z-index élevé (jusqu'à 1000 pour son contrôle de zoom), qui passaient par-dessus les fenêtres modales de l'application — corrigé en isolant la carte dans son propre contexte d'empilement CSS (`isolation: isolate` sur `.map-wrap`), pour que rien à l'intérieur d'elle ne puisse plus recouvrir le reste de l'interface.

Ce lien reste un pont « Palier 1 » : il ne fonctionne que dans un seul navigateur (voir la limite assumée plus bas), et les incidents propres à `control-center/` continuent de tourner sur leur propre simulation en parallèle — l'agent en direct s'affiche en plus, pas à la place.

**Mise à jour ultérieure — un troisième module partagé, `shared/wallu-directory.js`, restreint qui peut se connecter à `agent-app/`.** Jusqu'ici, le lien Palier 1 ne servait qu'à faire remonter les événements d'un agent déjà connecté. Il manquait une pièce en amont : `agent-app/` acceptait n'importe quel numéro de téléphone à l'écran de connexion (seul le code à 4 chiffres qui suit reste volontairement présentationnel, faute de vraie passerelle SMS). C'est désormais corrigé par un contrôle standard des applications métier fermées — l'allowlisting de numéro/appareil : `control-center/` (page **Agents**) publie la liste des numéros enregistrés dans ce nouveau module, persistée en `localStorage` (même mécanisme de partage « même origine » que `wallu-bus.js`), et `agent-app/` rejette tout numéro absent de cette liste avant même l'étape du code — un numéro modifié ou un agent retiré perd l'accès immédiatement, comme la révocation d'un badge. Un numéro reconnu charge en plus automatiquement l'identité de l'agent correspondant (nom, matricule, rôle, véhicule) dans l'application, plutôt que le profil de démonstration fixe utilisé jusque-là. Repli identique au reste du projet si l'annuaire est inatteignable (stockage désactivé, application ouverte seule) : `agent-app/` retombe sur son profil intégré plutôt que de bloquer tout accès. Voir les README de `control-center/` et `agent-app/` pour le détail.

## Pourquoi ce document

Les trois applications de Wallu (`resident-app/`, `control-center/`, `agent-app/`) racontent aujourd'hui la même histoire — un résident qui alerte, un dispatcher qui supervise, un agent qui intervient — mais chacune la raconte **toute seule**. Ce document audite précisément ce que cela signifie techniquement, puis propose une architecture qui relie réellement les trois applications, en s'inspirant des plateformes de référence du secteur (sûreté physique et suivi de flotte en temps réel), pour répondre au besoin exprimé : que le poste de supervision (`control-center/`) voie la vraie trajectoire d'un agent dans la ville, ses rondes, et les temps écoulés, à partir des coordonnées de géolocalisation réellement produites par `agent-app/`.

## Audit — ce qui existe réellement aujourd'hui

Les trois applications sont des sites statiques (HTML/CSS/JS), sans aucun appel réseau applicatif. Vérification faite dans le code : le seul usage de `localStorage` sert à mémoriser une préférence de thème par application (`wallu-agent-theme`, `wallu-theme`, `wallu-resident-theme`) — jamais une donnée métier. Il n'existe ni `BroadcastChannel`, ni `WebSocket`, ni `fetch()` vers un service applicatif, ni base de données partagée. Chaque application fait tourner son propre moteur de simulation (`setInterval` toutes les secondes) qui invente ses propres incidents, ses propres agents, ses propres positions — avec un vocabulaire de données volontairement identique (matricules `SEC-0XX`, noms de résidences, types d'incidents, protocole de contrainte) pour que la démonstration reste cohérente à l'œil, mais sans aucun lien de données réel entre les trois écrans.

Concrètement, cela veut dire que :

- Un incident accepté dans `agent-app/` n'existe pas pour `control-center/`, et inversement — ce sont deux incidents différents qui se ressemblent, générés indépendamment.
- La position GPS de l'agent, simulée dans `agent-app/` (latitude/longitude sur une carte Leaflet) et la position de l'agent simulée dans `control-center/` (coordonnées x/y sur une grille SVG convertie en GPS via `gpsFromXY`) ne sont pas le même repère — il n'y a même pas de système de coordonnées commun entre les deux applications aujourd'hui.
- Rien de ce qu'un agent fait sur le terrain (rondes, SOS, rapport de clôture avec photo/signature/géolocalisation, contrôle d'intégrité) n'est visible ni stocké côté `control-center/` : le contrôle anti-fraude ajouté récemment y est lui-même une simulation indépendante, qui invente sa propre version plausible du même geste plutôt que de recevoir la vraie donnée de `agent-app/`.
- Il n'existe aucun historique de trajectoire au-delà de la session en cours : fermer un onglet efface tout, il n'y a ni base de données, ni fichier, ni service qui survit à la page.

Ce n'est pas un défaut d'implémentation isolé : c'est la conséquence directe et assumée du choix initial « aucun backend, tout est simulé côté client » qui a permis de construire une démonstration complète et crédible sans hébergement ni infrastructure. Relier réellement les trois applications demande de revoir ce choix, au moins partiellement.

## Sources d'inspiration

**TrackTik / Silvertrac (Trackforce)**, les logiciels de référence pour la gestion d'agents de sécurité sur le terrain, opèrent exactement le rapprochement recherché ici : carte en direct des positions GPS des agents, zones géo-clôturées (« permitted/restricted zones ») avec alerte automatique à l'entrée ou la sortie, validation des rondes par NFC/QR **ou** par géofencing GPS, détection des points de contrôle manqués ou en retard, et des rapports post-hoc « par agent, par vacation, par site » — c'est le modèle direct pour ce que `control-center/` devrait pouvoir afficher une fois relié à `agent-app/` ([Trackforce — Security Guard Tour System](https://www.trackforce.com/products/tracktik/security-guard-tour-system/)).

**L'architecture de suivi de position d'Uber** illustre comment faire circuler une position en quasi-temps réel à grande échelle : le téléphone du chauffeur pousse ses positions via une connexion **WebSocket persistante** plutôt que par polling HTTP, ces positions transitent par un flux d'événements (Kafka), sont validées et enrichies en continu, puis mises en cache pour une lecture instantanée (Redis) avant d'être repoussées aux abonnés (l'app du passager, le tableau de bord de dispatch) — le tout en moins de 200 ms de bout en bout ([bnxt.ai — How Uber's Real-Time Location Tracking System Works at Scale](https://www.bnxt.ai/blog/how-ubers-real-time-location-tracking-system-works-at-scale)). Wallu n'a évidemment pas besoin de l'échelle d'Uber, mais le principe — un canal persistant serveur→client pour pousser la position, plutôt qu'un rechargement périodique — est directement transposable.

**Les plateformes de télématique de flotte** (Samsara, Verizon Connect, Geotab) ajoutent la brique qui manque le plus à Wallu aujourd'hui : le **replay de trajectoire** (rejouer un trajet passé sur la carte avec un curseur temporel) et les **rapports de temps** (temps sur site, temps de trajet, écarts par rapport à un planning) — exactement ce que la demande évoque avec « la trajectoire dans la ville des rondes de l'agent, les temps écoulés ».

## Proposition — une architecture à deux paliers

Relier les trois applications peut se faire à deux niveaux d'ambition très différents, et il est important de les distinguer avant de choisir :

### Palier 1 — Démo reliée, sans backend (réalisable immédiatement)

Ce palier garde la promesse initiale du projet (aucun serveur à héberger, aucun coût d'infrastructure) mais fait réellement circuler les données entre les trois applications **lorsqu'elles tournent dans le même navigateur** — ce qui est précisément le cas d'une démonstration ou d'un pitch, où les trois écrans sont ouverts côte à côte sur un seul poste.

Le mécanisme technique : héberger les trois applications sous une seule origine (un seul nom de domaine ou un seul serveur statique, avec `resident-app/`, `control-center/` et `agent-app/` comme sous-dossiers, au lieu de trois serveurs séparés comme c'est fait aujourd'hui pour les tests). Une fois sur la même origine, l'API navigateur `BroadcastChannel` permet à un onglet d'envoyer un message instantanément à tous les autres onglets ouverts sur cette origine — sans serveur, sans réseau, en quelques millisecondes. On y ajoute `IndexedDB` comme journal local, pour que control-center retrouve l'historique récent même s'il a été ouvert après le début de la ronde d'un agent (`BroadcastChannel` seul ne livre qu'aux onglets déjà ouverts au moment de l'envoi).

Un petit module partagé (`shared/wallu-bus.js`, chargé par les trois applications) définirait un vocabulaire d'événements commun — `agent.position` (matricule, latitude/longitude, horodatage, activité en cours), `agent.checkpoint_scanned`, `agent.sos_triggered` / `agent.sos_canceled`, `incident.report_closed` (avec les horodatages et géolocalisations de la photo et de la signature déjà simulés dans `agent-app/`). `agent-app/` publierait ces événements au fil de sa propre simulation (déjà en place), et `control-center/` s'y abonnerait pour afficher une vraie traînée de position (« breadcrumb trail ») sur sa carte, au lieu de générer sa propre position indépendante comme aujourd'hui.

Cela suppose aussi de faire parler le même langage de coordonnées aux deux applications — aujourd'hui `agent-app/` pense en latitude/longitude (Leaflet) et `control-center/` pense en x/y sur une grille SVG (`gpsFromXY`) ; il faudrait que l'une des deux adopte le repère de l'autre, ou qu'une fonction de conversion commune fasse le pont.

**Ce que ce palier permet concrètement** : ouvrir `agent-app/` et `control-center/` côte à côte, démarrer une ronde ou accepter un dispatch côté agent, et voir le point bleu de l'agent se déplacer en direct sur la carte ville de `control-center/`, avec une vraie traînée qui grandit à mesure que l'agent avance — sans jamais avoir besoin d'un serveur.

**Limite assumée** : cela ne fonctionne que si les trois applications tournent dans le même navigateur (même poste). C'est parfaitement adapté à une démonstration ou un pitch, mais ce n'est pas ce qu'un vrai déploiement ferait — dans la réalité, le téléphone de l'agent et l'ordinateur du superviseur ne sont jamais le même navigateur.

### Palier 2 — Architecture cible pour un vrai produit

Pour qu'un agent sur son téléphone envoie réellement sa position à un superviseur sur un autre appareil, un backend devient incontournable — c'est la seule différence structurelle avec le palier 1, l'essentiel du vocabulaire d'événements et des écrans ne change pas.

Le chemin le plus rapide pour une jeune plateforme (plutôt que de reproduire d'emblée la pile Kafka/Redis d'Uber, hors de portée pour un lancement) est un backend temps réel managé — Supabase (Postgres + PostGIS pour les données géospatiales, canaux *Realtime* pour la diffusion en direct, authentification intégrée) ou Firebase (Firestore + Realtime Database + Cloud Functions) : ni serveur à administrer, ni file de messages à opérer, un coût qui démarre à zéro. Le principe reste celui observé chez Uber et chez TrackTik : l'app de l'agent pousse sa position via une connexion persistante (WebSocket, ce que ces deux plateformes offrent nativement) plutôt que par des requêtes répétées, la donnée est stockée dans une table historisée (géospatiale, via PostGIS) pour permettre l'historique et le replay, et le tableau de bord du superviseur s'abonne au canal en direct pour afficher la position sans jamais avoir à la redemander.

Trois briques supplémentaires, directement inspirées des sources ci-dessus, deviennent alors possibles :

- **Géoclôture (« geofencing »)** — `control-center/` connaît déjà le contour polygonal de chaque résidence (`poly:[[x,y],…]`, utilisé aujourd'hui seulement pour dessiner la carte). En comparant chaque position reçue à ces polygones, le backend peut détecter automatiquement qu'un agent est entré ou sorti d'une zone, et valider une ronde par la position réelle plutôt que par la seule confiance dans un scan QR/NFC — exactement le double mécanisme (NFC/QR **ou** GPS) que propose TrackTik.
- **Replay de trajectoire** — en conservant chaque position (ou une version compressée de la trajectoire), `control-center/` peut proposer un curseur temporel pour rejouer n'importe quelle ronde ou intervention passée sur la carte, comme le fait un logiciel de télématique de flotte pour un trajet de véhicule.
- **Rapports de temps** — temps passé par site, temps jusqu'au premier point de contrôle, durée totale d'une ronde comparée à un objectif, temps de réponse par incident (déjà partiellement suivi), agrégés par agent et par vacation — le même type de rapport que celui que TrackTik decrit comme « par agent, par vacation, par compte ».

## Ce que cela change pour chaque application

`agent-app/` gagnerait un service d'envoi de position en tâche de fond (déjà quasiment prêt : la simulation calcule déjà une position à chaque battement, il s'agit de la publier plutôt que de la garder pour elle-même), et le rapport de clôture (photo, signature, géolocalisation, horodatages) partirait réellement vers `control-center/` au lieu d'être une donnée purement locale à l'historique de l'agent.

`control-center/` gagnerait une vraie carte de trajectoire (au lieu de la position simulée indépendamment d'aujourd'hui), un écran de replay de ronde avec curseur temporel, des rapports de temps par agent/site/vacation, et un contrôle d'intégrité de clôture qui compare la **vraie** géolocalisation reçue de l'agent à la position de la résidence — au lieu de la version simulée pour la démonstration mise en place la dernière fois.

`resident-app/` n'a pas besoin de changer de rôle dans cette proposition, mais bénéficierait du même canal d'événements pour recevoir un vrai accusé d'acceptation ou une vraie ETA calculée par l'agent réellement assigné, plutôt que la sienne, simulée indépendamment.

## Recommandation de mise en œuvre

Construire le palier 1 en premier est le choix le plus rentable à court terme : il ne coûte rien à héberger, ne demande aucune infrastructure nouvelle, et transforme immédiatement la qualité de la démonstration — voir un agent bouger en direct sur la carte du superviseur est un argument de pitch nettement plus fort que trois applications qui tournent en parallèle sans se parler. Le palier 2 devient pertinent au moment où Wallu a de vrais utilisateurs sur de vrais téléphones et un vrai poste de supervision, sur des appareils différents — le vocabulaire d'événements défini au palier 1 se réutilise presque tel quel, ce qui évite de reconstruire l'architecture depuis zéro à ce moment-là.

---

Sources : [Trackforce — Security Guard Tour System (TrackTik)](https://www.trackforce.com/products/tracktik/security-guard-tour-system/) · [Trackforce — TrackTik Security Operations](https://www.trackforce.com/products/tracktik/security-operations/) · [bnxt.ai — How Uber's Real-Time Location Tracking System Works at Scale](https://www.bnxt.ai/blog/how-ubers-real-time-location-tracking-system-works-at-scale)
