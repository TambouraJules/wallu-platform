# Wallu — Control Center & Platform Admin

Application web (SPA) destinée aux équipes opérationnelles :

- **Control Center** — vue en direct des incidents, gestion des agents, résidents & sites, analytics, journal d'audit, paramètres du tenant.
- **Platform Admin** — vue réservée au Super Admin de la plateforme SaaS : gestion des tenants, abonnements, facturation, monitoring, rôles & permissions.

Les deux espaces de travail sont accessibles depuis un seul shell applicatif via le sélecteur en haut de l'écran.

Une troisième application, `agent-app/`, donne le point de vue de l'agent de sécurité qui reçoit les dispatchs générés ici et intervient sur le terrain — voir son README pour le détail des écrans.

## Structure

```
control-center/
├── index.html      # structure de la page + shell applicatif
├── css/
│   └── style.css   # design tokens, layout, composants (thème clair/sombre)
└── js/
    └── app.js      # état applicatif, moteur de simulation live, rendu des vues
```

## Lancer l'application

Aucune installation n'est nécessaire — ce sont des fichiers statiques.

1. Ouvrez `index.html` dans un navigateur récent (Chrome, Edge, Firefox, Safari).
2. Une connexion internet est utilisée pour charger les polices (Google Fonts) et Chart.js (CDN cdnjs) — le reste de l'application fonctionne entièrement côté client, sans backend.

Pour un rendu identique à un serveur (recommandé si vous rencontrez des restrictions de navigateur sur `file://`), vous pouvez aussi servir le dossier avec un serveur statique simple :

```bash
cd control-center
python3 -m http.server 8080
# puis ouvrez http://localhost:8080
```

## Ce qui est simulé

Comme il n'y a pas de backend, `js/app.js` fait tourner un moteur de simulation côté client (`setInterval` toutes les secondes) qui génère des incidents, les distribue à l'agent disponible le plus proche, fait progresser leur cycle de vie (Créé → Distribué → Accepté → En intervention → Sur place → Résolu → Clôturé) et alimente le journal d'audit — afin de démontrer les fonctionnalités du produit sans nécessiter d'infrastructure réelle.

## Carte en direct — rues réelles (OpenStreetMap/Leaflet)

La vue **Live** affiche désormais la carte sur de vraies rues (OpenStreetMap, via Leaflet — la même librairie que `agent-app/`) plutôt qu'un plan de ville stylisé abstrait : rues et quartiers réels, zoom et déplacement à la souris, exactement ce qu'un dispatcher connaît déjà d'une carte grand public. Le contour des résidences, les incidents, les agents (simulés et en direct — voir plus bas) et les lignes de rattachement incident↔agent y sont tous dessinés au bon endroit grâce au même pont GPS (`../shared/wallu-geo.js`) qui relie `control-center/` à `agent-app/`.

Rien du moteur sous-jacent ne change : les incidents et agents continuent de vivre dans le même repère x/y qu'avant (dispatch, distances, polygones de géofencing) — seul l'affichage change, chaque point x/y étant converti en latitude/longitude au moment du dessin. Si la librairie Leaflet ou les tuiles ne peuvent pas se charger (pas de connexion, réseau d'entreprise filtrant, très vieux navigateur), l'application retombe automatiquement sur l'ancien plan de ville stylisé — sans erreur, sans action requise — exactement le même principe de repli progressif qu'ailleurs dans ce projet (voir la carte de `agent-app/`, ou le comportement des deux applications quand `shared/` est indisponible).

Les tuiles viennent du service gratuit **World Street Map d'Esri** (`server.arcgisonline.com`), qui ne demande aucune clé d'API — contrairement au serveur de tuiles brut d'OpenStreetMap (dont la politique d'usage bloque le trafic d'une application embarquée au-delà d'un usage très occasionnel) ou aux tuiles raster de CARTO (qui exigent désormais un compte/une clé). Les trois applications Wallu (`control-center/`, `agent-app/`, `resident-app/`) utilisent la même source, pour rester cohérentes visuellement.

La légende, le badge de nombre d'incidents et la barre d'outils (recentrer / agrandir / plein écran) qui flottent au-dessus de la carte ont désormais un `z-index` explicite au-delà de celui des propres calques internes de Leaflet (tuiles, marqueurs, contrôle de zoom) : sans ça, ces éléments — bien réels dans le DOM — se retrouvaient visuellement invisibles, cachés dessous les tuiles de la carte.

**Info-bulles au survol** : passer la souris sur un incident affiche son type, la résidence/l'unité, la sévérité, le statut et le temps écoulé ; sur un agent de la flotte simulée, son nom, son véhicule et sa disponibilité ; sur un agent connecté en direct depuis `agent-app/`, son nom, son activité en cours et l'ancienneté de sa dernière position reçue. Rien n'est cliquable pour un agent (curseur inchangé) — seul le survol révèle les détails ; les incidents restent cliquables comme avant (ouverture du panneau de suivi).

## Menu latéral réductible

Le bouton en forme de chevron sur le bord du menu latéral le réduit en une simple bande d'icônes (comme dans Notion, Linear ou VS Code) — pratique pour gagner de la place à l'écran, notamment quand la carte ou un tableau ont besoin de largeur. Chaque icône garde une bulle d'aide (survol à la souris) rappelant son intitulé. L'état choisi (réduit ou étendu) est mémorisé et retrouvé à la prochaine ouverture, comme le thème clair/sombre. Sur mobile, ce bouton disparaît au profit du menu hamburger habituel (le menu latéral y est déjà en tiroir escamotable).

## Lien en direct avec `agent-app/` (sans backend)

En plus de sa propre simulation, `control-center/` peut afficher la **vraie** position, les vraies rondes, le vrai SOS et le vrai rapport de clôture d'un agent connecté sur `agent-app/` — voir `../ARCHITECTURE-PROPOSAL.md` pour le détail de l'architecture. Le mécanisme : deux petits modules partagés, `../shared/wallu-geo.js` (conversion entre le repère GPS de `agent-app/` et le repère x/y interne de `control-center/`, désormais aussi utilisé pour placer chaque point sur la carte réelle ci-dessus) et `../shared/wallu-bus.js` (bus d'événements `BroadcastChannel` + historique `IndexedDB`), chargés par les deux applications juste avant leur propre `js/app.js`.

**Condition pour que ça marche** : les deux applications doivent être servies depuis la **même origine** (`BroadcastChannel` ne franchit pas les ports différents ni `file://`). Depuis la racine du dépôt :

```bash
cd wallu-platform
python3 -m http.server 8080
```

puis, dans le même navigateur, ouvrir `http://localhost:8080/control-center/index.html` (vue **Live**) et `http://localhost:8080/agent-app/index.html`. Ouvrir `control-center/` seul, comme avant (`cd control-center && python3 -m http.server 8080`), continue de fonctionner à l'identique — `shared/` est alors introuvable (404) et l'application retombe silencieusement sur sa propre simulation, sans aucune erreur.

Une fois les deux applications ouvertes sous la même origine, la vue **Live** affiche une carte supplémentaire **« Agents en direct (agent-app) »** (statut de l'agent, fil d'événements) et un marqueur bleu distinct sur la carte de la ville, avec une vraie traînée de déplacement — à ne pas confondre avec les agents de la simulation propre à `control-center/`, qui continuent de tourner en parallèle. Le journal d'audit reçoit en plus les vrais événements de l'agent : SOS déclenché/annulé, points de contrôle scannés pendant une ronde, et rapport de clôture transmis avec son vrai contrôle d'intégrité (calculé côté `agent-app/` à partir de ses propres coordonnées, plutôt que simulé indépendamment ici).

## Agents de sécurité — numéro, rôle, et accès à `agent-app/`

La page **Agents** (`control-center/js/app.js`, `renderAgents`) gère désormais la fiche complète de chaque agent de terrain, pas seulement sa position sur la carte : cliquer sur une carte ouvre une fenêtre d'édition pour son **numéro de téléphone**, son **rôle** (Agent de sécurité, Chef d'équipe, Superviseur de secteur), son véhicule et ses compétences ; le bouton « Ajouter un agent » crée une nouvelle fiche complète, y compris un numéro. Un numéro déjà attribué à un autre agent est refusé (message d'avertissement) — chaque numéro n'identifie qu'un seul agent à la fois.

**Pourquoi le téléphone n'est pas qu'un champ d'affichage** : à chaque ajout, modification ou suppression d'agent, `control-center/` republie automatiquement la liste des numéros dans `../shared/wallu-directory.js`, un petit annuaire côté client persisté en `localStorage` (même origine, donc partagé avec `agent-app/` — même mécanisme de partage que le lien GPS ci-dessus). L'écran de connexion d'`agent-app/` (voir son propre README, section « Connexion ») n'accepte désormais que les numéros présents dans cet annuaire : un numéro non enregistré est rejeté avant même l'étape du code de vérification, un numéro modifié ou retiré perd l'accès immédiatement. C'est une pratique de sécurité courante pour une application métier fermée (allowlisting de numéro/appareil) plutôt qu'une simple validation de formulaire — un léger encart dans **Paramètres → Sécurité — accès agent-app** rappelle cette règle. L'annuaire est initialisé automatiquement au chargement de `control-center/` avec les 12 agents de la démo, donc `agent-app/` fonctionne dès l'ouverture des deux applications sous la même origine, sans configuration manuelle.

## Rôles couverts

Platform Super Admin, Tenant Owner, Security Manager, Dispatcher, Security Agent, Site Manager, Resident — voir la page **Rôles & permissions** (espace Platform Admin) pour la matrice complète.

## Centre de notifications

Plutôt que d'afficher un toast pour chaque événement de la simulation (bruyant, coûteux en DOM), seuls les événements qui méritent vraiment d'interrompre l'opérateur affichent un toast — une nouvelle **Urgence critique**, ou la confirmation directe d'une action que l'utilisateur vient de faire (changement de paramètre, création de tenant, etc.). Tout le reste (agent qui accepte, incident résolu, alerte de niveau inférieur) est journalisé silencieusement dans le centre de notifications accessible via la cloche — badge de non-lus, liste avec horodatage relatif, « Tout marquer comme lu » — sans jamais reconstruire toute la liste : un nouvel événement est simplement ajouté en tête du DOM existant si le panneau est déjà ouvert. S'inspire du fonctionnement de PagerDuty/Opsgenie (seuls les incidents critiques déclenchent une alerte active) et de la boîte de notifications de GitHub/Linear.

## Affichage à l'échelle — des dizaines d'incidents au même moment

Le moteur de simulation déclenche périodiquement un **pic d'activité** (« storm ») : une salve de 6 à 10 incidents en quelques secondes, avec un plafond d'incidents actifs simultanés qui passe de 10 à 28 le temps du pic — de quoi reproduire une vraie journée chargée plutôt qu'un flux régulier d'un incident à la fois. Trois vues s'adaptent alors, chacune inspirée d'un réflexe des grandes plateformes SaaS de gestion d'incidents (PagerDuty, Opsgenie, Datadog) :

- **Carte en direct** — chaque résident ou client qui déclenche une alerte est monitoré individuellement, sans jamais regrouper plusieurs incidents sous un badge : même en plein pic d'activité, tous les marqueurs restent visibles et cliquables un par un. Une ligne pointillée relie en temps réel chaque incident à l'agent qui le concerne — l'agent assigné une fois l'envoi effectué, ou sinon l'agent disponible le plus proche à l'instant présent — pour visualiser d'un coup d'œil qui va intervenir où, avant même que le moteur de dispatch ne l'assigne officiellement.
- **Liste des incidents** — tri par défaut sévérité puis récence (le pire en premier), bannière « pic d'activité » au-delà d'un seuil, regroupement optionnel par résidence, sélection multiple avec actions groupées (résoudre / fausse alerte en lot), et un bouton de densité Confortable/Compact pour voir plus de lignes à l'écran.
- **Flux d'incidents** (colonne de droite, vue en direct) — au-delà de 6 incidents actifs, le flux plat se transforme en trois sections repliables par sévérité (Urgence critique / Alerte sécurité / Assistance) au lieu d'un long défilement plat.

Comme pour le centre de notifications, chaque bascule de l'utilisateur (groupe replié, ligne sélectionnée, densité choisie) est conservée dans l'état applicatif et non redéduite à chaque rendu — elle survit donc aux rafraîchissements automatiques de la simulation, exactement comme la correction apportée à l'arborescence Résidents & sites.

## Suivi individuel — plusieurs incidents ouverts côte à côte

Ouvrir un incident ne remplace plus le contenu d'un tiroir unique : chaque incident s'ouvre dans son propre panneau flottant, ancré en bas à droite et empilé horizontalement — la même interaction que les fenêtres de rédaction multiples de Gmail, ou les conversations multiples ouvertes en parallèle chez Intercom/Front. Chaque panneau propose l'intégralité du suivi individuel (fiche résident, position GPS, cycle de vie, canal de communication, actions résoudre/fausse alerte) et peut être réduit à un simple bandeau ou fermé indépendamment des autres ; cliquer sur un incident déjà suivi ramène son panneau au premier plan au lieu d'en ouvrir un doublon. Comme pour le reste de l'application, l'état de chaque panneau (ouvert, réduit, contenu affiché) est conservé en dehors du rendu et ne repart jamais de zéro à chaque battement de la simulation.

**Retrouver un incident suivi sur la carte** — un incident ouvert dans un panneau garde son marqueur individuel sur la carte (comme tous les autres, puisqu'aucun regroupement n'est appliqué) et affiche en plus un petit numéro qui correspond exactement au numéro affiché dans l'en-tête de son panneau, pour relier directement pin et panneau d'un coup d'œil. Chaque panneau propose aussi un bouton « Localiser sur la carte » (icône épingle) qui bascule automatiquement sur la vue en direct si nécessaire et fait clignoter brièvement le marqueur correspondant — pratique dès que plusieurs panneaux sont ouverts en même temps et qu'on veut resituer chacun d'eux dans l'espace.

**La carte n'est plus recadrée trop près** — elle affiche désormais l'intégralité de la zone couverte, sans jamais rogner les résidences sur les bords, quel que soit le format de la fenêtre ou de la vue agrandie.

## Protocole de contrainte (« code de détresse »)

Inspiré du fonctionnement des centrales de télésurveillance professionnelles (code de désarmement sous contrainte) et symétrique à la fonctionnalité équivalente côté `resident-app/` : un résident peut y annuler une alerte avec un second code — le code de détresse — qui produit exactement la même confirmation à l'écran qu'une annulation normale, sans aucun signe visible pour quiconque le forcerait à le faire, mais qui transmet en réalité une alerte silencieuse au Control Center.

Une petite proportion des urgences critiques générées par le moteur de simulation (`inc.duress`) reproduit ce scénario côté dispatcher :

- Un badge discret « Discret » (icône cadenas) apparaît à côté de la sévérité, dans le flux d'incidents, la liste complète et le panneau de suivi — jamais dans le titre principal, pour ne pas noyer l'information dans le bruit visuel du reste de la simulation.
- Le panneau de suivi affiche un bandeau dédié avec la consigne opérationnelle exacte : ne pas utiliser la sirène ni le gyrophare, approche non annoncée, sans notifier le domicile à l'arrivée.
- Sur la carte, le marqueur de l'incident garde son cercle de pulsation habituel (selon la sévérité) mais atténué, plus un petit point distinct qui signale le mode contrainte sans jamais l'annoncer bruyamment — cohérent avec l'esprit « discret » du protocole, y compris dans l'interface de l'opérateur.
- Le cycle de vie, l'assignation d'agent et la résolution suivent exactement le même moteur de dispatch que n'importe quel autre incident : rien ne ralentit ni n'accélère la prise en charge, seule la manière d'intervenir change.

## Réception des alertes par SMS (résidents sans connexion data)

Symétrique à la fonctionnalité équivalente côté `resident-app/` : quand un résident n'a pas de connexion internet, son alerte part par SMS à la place du canal habituel — et arrive donc au Control Center sans le suivi GPS en direct ni les accusés de réception automatiques du canal normal. Une proportion des incidents générés par le moteur de simulation (`inc.channel === 'sms'`) reproduit ce scénario :

- Un badge « SMS » (icône message) apparaît à côté de la sévérité, dans le flux, la liste complète et le panneau de suivi.
- Le panneau affiche un bandeau dédié rappelant qu'il n'y a pas de suivi GPS en direct pour cet incident — seule la position connue au moment de l'envoi est disponible, et un rappel téléphonique est nécessaire pour confirmation.
- Le cycle de vie et l'assignation d'agent restent gérés par le même moteur de dispatch que les autres incidents ; seule l'information affichée au dispatcher change, pas la mécanique de prise en charge.

## Alerte de zone (diffusion façon Cell Broadcast, transmise par push puis SMS)

Un bouton « Alerte de zone » dans la barre supérieure ouvre une diffusion instantanée d'un message court à toute une résidence, ou à l'ensemble du parc. Le *comportement* s'inspire des systèmes d'**alerte publique par diffusion cellulaire** (Cell Broadcast / Wireless Emergency Alerts — obligatoires dans l'Union européenne depuis 2022, utilisés aussi aux États-Unis et au Japon pour les alertes catastrophe/séisme/tsunami) : une seule diffusion, pas de file d'envoi par destinataire, pas d'accusé de réception individuel. **Précision importante, gardée honnête dans la démo** : le vrai Cell Broadcast est un signal envoyé directement par l'antenne-relais à tout téléphone à portée, sans connaître son numéro — une couche réservée aux opérateurs télécoms et aux autorités publiques, inaccessible à une société de sécurité privée. Wallu reproduit le *comportement* (une diffusion, pas un suivi individuel) mais la transmission réelle passerait par deux canaux déjà existants dans l'app, dans cet ordre :

- **Une seule diffusion, pas une file d'envoi par destinataire** — le message est envoyé en une fois à toute la zone choisie (une résidence précise ou « Toutes les résidences ») : un seul enregistrement est créé, quel que soit le nombre de résidents touchés.
- **1. Notification push, en premier** — immédiate, par Wi-Fi ou données mobiles, sans consommer ni nécessiter de crédit SMS. Pour les types « Alerte météo/catastrophe » et « Évacuation », le push viserait un traitement critique : *Critical Alerts* sur iOS (bypass du mode silencieux/Ne pas déranger, une autorisation à demander à Apple) et un écran plein format sur Android (même mécanisme qu'un appel entrant), pour qu'elle ne puisse pas passer inaperçue — voir `ARCHITECTURE-PROPOSAL.md` pour le détail. C'est délibérément le canal prioritaire : beaucoup de résidents au Sénégal sont connectés au Wi-Fi de leur domicile sans crédit SMS actif en permanence — le push les atteint, un SMS seul les manquerait.
- **2. SMS de secours, quelques secondes après** — pour les résidents sans l'application installée, ou sans Wi-Fi/données à ce moment précis. Message court, borné à 160 caractères comme un vrai SMS/Cell Broadcast, avec un coût et un délai que le push n'a pas.
- **Aucun accusé de réception par destinataire** — volontairement, à l'image d'un vrai Cell Broadcast : le dispatcher connaît le nombre estimé de destinataires (déduit du nombre de résidents recensés dans la zone), mais pas qui a effectivement vu le message.
- **Aperçu — écran résident et chemin de diffusion** : une fenêtre dédiée montre à la fois ce qu'un résident de la zone verrait apparaître (bandeau coloré selon le type d'alerte : Information / Consigne de sécurité / Alerte météo ou catastrophe / Évacuation) et la séquence push → SMS décrite ci-dessus, avec le rappel du contexte sénégalais.
- Particulièrement utile quand l'alerte part d'un incident chez un voisin plutôt que d'un message rédigé à la main par le dispatcher — une résidence réglée sur « Sécurité + résidents proches » (voir Paramètres → Geofencing) peut déclencher ce même mécanisme, où la vitesse de réception compte autant que la diffusion elle-même.
- Chaque diffusion est journalisée dans le **Journal d'audit**, avec son propre type d'entrée, distinct des incidents individuels.

## Contrôle d'intégrité de clôture (détection d'anomalie)

Quand un incident passe de « Sur place » à « Résolu », le moteur de simulation reproduit le rapport de clôture que l'agent soumet sur le terrain (photo + signature du résident, voir `agent-app/`) et vérifie sa cohérence géographique et temporelle avant de le considérer clos — exactement ce qu'une plateforme de ce type ferait pour repérer un rapport rempli ailleurs que sur le site réel de l'intervention :

- **Horodatage** de la prise de photo et de la signature du résident, en plus de l'horodatage de résolution déjà suivi.
- **Géolocalisation simulée** de chacune de ces deux captures, comparée à la position connue de la résidence concernée : au-delà de 120 m d'écart, la capture est jugée incohérente avec le lieu de l'intervention.
- **Alerte automatique au superviseur** dès qu'une incohérence est détectée : notification dans le centre de notifications (« Anomalie de clôture détectée »), entrée dédiée dans le **Journal d'audit**, et un badge d'alerte discret directement dans la liste des incidents, à côté du statut.
- Le panneau de suivi d'un incident résolu affiche un nouveau bloc **Contrôle d'intégrité de clôture** : un bandeau vert « Cohérent — aucune anomalie détectée » ou rouge « Incohérence détectée — vérification recommandée » (avec le détail des écarts constatés), suivi des horodatages et coordonnées de chaque capture face à la position de référence de la résidence.

Ce contrôle existe ici en deux versions : une simulation indépendante pour les incidents propres à `control-center/` (décrite ci-dessus, puisque ces incidents n'ont pas d'équivalent réel côté agent), et — depuis l'ajout du lien en direct décrit plus haut — une **vraie** version quand l'incident vient réellement de `agent-app/` : la carte « Agents en direct » et le Journal d'audit reçoivent alors le contrôle d'intégrité calculé côté `agent-app/`, à partir des coordonnées de photo/signature réellement produites là-bas, et non plus rejouées indépendamment ici.

## Platform Admin — contrôle complet d'un tenant

Cliquer sur un tenant dans **Tenants** n'ouvre plus un tiroir de lecture, mais une page dédiée à onglets (Aperçu, Sites & clients, Résidents, Équipe, Paramètres, Facturation, Activité) — la même logique que les consoles « gérer ce client » de Stripe, Auth0 ou Salesforce, où le staff de la plateforme dispose d'un accès complet à l'organisation d'un client depuis un seul écran, plutôt que d'un simple résumé :

- **Aperçu** — coordonnées éditables, changement de plan, barres d'utilisation (sites / utilisateurs / agents par rapport aux plafonds du plan).
- **Sites & clients** — la liste des résidences protégées par ce tenant, avec rayon de geofencing et règle de notification modifiables, ajout et retrait.
- **Résidents** — chaque occupant de chaque bâtiment de chaque site, recherche instantanée, ajout et retrait.
- **Équipe** — les comptes ayant accès au tableau de bord de ce tenant, avec leurs rôles.
- **Paramètres** — canaux de notification (push/SMS/vocal), Public Safety Gateway, politique de conservation de la position.
- **Facturation** — plan, ancienneté, prochaine échéance, statut de paiement.
- **Activité** — journal des actions effectuées sur ce tenant précis depuis Platform Admin.

Chaque tenant généré (sauf celui de la démo, voir ci-dessous) a son propre jeu de sites, résidents, équipe et paramètres généré de façon synthétique mais réaliste — un Platform Admin peut donc vraiment créer, modifier et supprimer n'importe quelle donnée de n'importe quel tenant de la plateforme, pas seulement consulter des chiffres.

**Le tenant réel de la démo reste synchronisé des deux côtés** — Sentinel Sécurité SN (`TEN-1000`) est le tenant sur lequel tourne la simulation Control Center. Comme il n'y a pas de backend, ses sites, son équipe et ses paramètres sont exactement les mêmes objets, en mémoire, que ceux affichés par Control Center → Paramètres : modifier le rayon d'une résidence, ajouter un membre d'équipe ou changer un canal de notification depuis la fiche Platform Admin du tenant se reflète instantanément dans les Paramètres de Control Center, et inversement — sans code de synchronisation explicite, exactement comme si les deux écrans lisaient la même base de données. Pour cette raison, les résidences et résidents réels de la simulation sont protégés contre la suppression depuis Platform Admin (un message l'explique), alors que l'équipe et les paramètres restent pleinement modifiables des deux côtés.
