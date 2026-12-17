# Wallu Agent — Application de terrain

Application web mobile-first destinée aux agents de sécurité de Sentinel Sécurité SN : troisième surface de Wallu, aux côtés de `resident-app/` (le résident qui déclenche une alerte) et `control-center/` (le dispatcher qui supervise). C'est l'écran que l'agent a réellement sous les yeux entre le moment où un incident lui est proposé et le moment où il le clôture sur le terrain.

## Inspiration

Le flux s'inspire directement de deux familles de produits que les agents de terrain connaissent déjà :

- **L'écran « nouvelle course » des apps de VTC (Uber)** — un dispatch entrant se présente comme un appel, avec un temps limité pour l'accepter ou le décliner (18 secondes ici) ; sans réponse, il est automatiquement proposé à quelqu'un d'autre, exactement comme une course Uber non acceptée.
- **L'acquittement d'incident depuis une notification (PagerDuty mobile)** — un incident dispatché doit pouvoir être accepté ou refusé en un geste depuis l'alerte elle-même, sans naviguer dans un menu, et son cycle de vie (acquittée → en cours → résolue) reste visible en permanence tant qu'il est actif.

## Aperçu des écrans

- **Connexion** — numéro d'agent + code de vérification OTP par SMS (identique au flux résident/dispatcher).
- **Accueil** — statut de service (Disponible/Hors service, verrouillé pendant une intervention), statistiques du jour (interventions, temps moyen, distance parcourue), accès rapide (appeler le centre, signaler un problème), activité récente. Un bouton SOS agent (dans l'en-tête, joignable depuis n'importe quel onglet) et une bannière de file d'attente peuvent également y apparaître — voir ci-dessous.
- **Ronde** — nouvel onglet : liste des points de contrôle de la zone assignée, à pointer un par un par scan QR/NFC.
- **Dispatch entrant** — écran plein écran façon appel entrant : type et sévérité de l'incident, résidence/unité, distance et ETA estimés, message du résident, anneau de compte à rebours de 18 secondes, Accepter/Décliner.
- **Intervention active** — carte interactive (OpenStreetMap/Leaflet, avec repli automatique sur une piste de progression légère si la carte ne charge pas) montrant la progression de l'agent vers l'incident, fiche résident (nom, résidence/unité, ETA), type et sévérité, message d'origine, actions (Appeler le résident, Itinéraire — ouvre Google Maps avec la destination réelle), chronologie du statut (Acceptée → En route → Sur place → Résolue). Un bandeau de point de sécurité apparaît une fois sur place (voir « Bouton SOS agent » ci-dessous), et un bouton SOS reste accessible dans la barre de la carte pendant toute l'intervention.
- **Rapport de clôture** — une fois sur place, l'agent choisit une issue (Résolue / Fausse alerte / Nécessite un suivi), peut joindre une photo et faire signer le résident sur l'écran, ajouter une note, avant de clôturer.
- **Historique** — toutes les interventions passées, avec détail complet (résident, durée, distance, issue, notes, photo et signature si présentes).
- **Profil** — identité de l'agent (matricule, zone d'affectation), équipement (véhicule, compétences), préférences de notification, thème, aide.

## Améliorations inspirées des meilleures plateformes du secteur

Quatre fonctionnalités supplémentaires, proposées après un tour d'horizon des logiciels de sûreté physique et de sécurité des travailleurs isolés les plus utilisés sur le marché, puis validées par Sentinel Sécurité SN :

- **Bouton d'urgence agent + minuteur de sécurité** (inspiré des apps de travailleur isolé type SoloProtect, OK Alone, SafetyLine, Blackline Safety) — un bouton SOS rouge, joignable depuis l'en-tête de l'application ou depuis la barre de la carte pendant une intervention, déclenche instantanément une alerte au centre de contrôle et aux agents à proximité avec la position de l'agent. Une fois sur place lors d'une intervention, un bandeau de « point de sécurité » demande à l'agent de confirmer qu'il va bien toutes les 45 secondes ; sans confirmation avant l'échéance, l'alerte SOS se déclenche automatiquement (le principe du « homme à terre » / minuteur de contrôle de ces plateformes). Comme pour l'alerte résident, déclencher l'alerte est instantané (un tap) mais l'annuler exige de maintenir le bouton appuyé — pour qu'un agent sous contrainte ne puisse pas l'annuler d'un geste réflexe.
- **Rapport de clôture enrichi** (inspiré de la documentation photo des logiciels de ronde type TrackTik, Guard1, Silvertrac) — l'agent peut joindre une photo prise sur place et faire signer le résident directement sur l'écran (pavé de signature tactile) avant de clôturer une intervention ; les deux éléments sont conservés et consultables depuis le détail de l'historique. Un bouton « Plein écran » agrandit le pavé de signature à tout l'écran de l'application le temps que le résident signe, pour plus de confort qu'une petite zone dans la feuille de rapport — la signature ainsi dessinée revient automatiquement dans le rapport une fois validée.
- **Rondes avec pointage QR/NFC** (inspiré du guard tour management de TrackTik/Guard1/Silvertrac/TARGPatrol) — un nouvel onglet « Ronde » présente les points de contrôle de la zone assignée (entrée principale, parking, cages d'escalier, espaces communs, local technique) ; chaque point se pointe par un scan (simulé ici) qui l'horodate, avec suivi de la progression et possibilité de démarrer une nouvelle ronde.
- **File d'attente multi-dispatch** — si un nouveau dispatch survient pendant qu'un agent est déjà en intervention, il n'interrompt plus l'écran actif : il est placé dans une file d'attente signalée par une bannière discrète (visible dès que l'agent revient à l'accueil), consultable en détail, et automatiquement proposé — avec un nouveau compte à rebours de 18 secondes — dès que l'intervention en cours est clôturée.

## Ce qui est simulé

Comme les deux autres applications Wallu, celle-ci n'a pas de backend : `js/app.js` fait tourner son propre moteur de dispatch côté client, indépendant de celui de `control-center/js/app.js`, mais réutilise exactement le même modèle de données (matricules d'agent `SEC-0XX`, résidences, types et sévérités d'incident, protocole de contrainte) pour que l'histoire racontée par les trois applications reste cohérente d'un écran à l'autre — un incident vu ici pourrait tout à fait être celui qu'un dispatcher suit dans Control Center.

Tant que l'agent est « Disponible » et n'a pas d'intervention en cours, un dispatch est généré après un délai aléatoire. L'agent dispose de 18 secondes pour l'accepter ou le décliner ; sans réponse, il est marqué comme proposé à un autre agent. Une fois accepté, l'ETA (calculé à partir d'une distance aléatoire et de la vitesse du véhicule de l'agent — moto, voiture ou à pied) s'écoule en temps accéléré pour que la démonstration reste regardable, jusqu'à l'arrivée sur place puis la clôture.

## Connexion — seul un numéro enregistré par le tenant a accès

L'écran de connexion demande un numéro de téléphone puis un code à 4 chiffres envoyé par SMS ; ce second facteur reste **présentationnel** (n'importe quel code à 4 chiffres est accepté — il n'y a pas de passerelle SMS réelle derrière cette démo). Mais un numéro de téléphone seul est un facteur faible même avec un vrai OTP : n'importe qui peut saisir n'importe quel numéro. Cette application ajoute donc un contrôle standard des applications métier fermées (allowlisting de numéro/appareil) : **seul un numéro enregistré par un administrateur du tenant dans `control-center/` → Agents peut même atteindre l'écran du code** — un numéro absent de la liste est rejeté immédiatement, avant tout envoi de code.

Techniquement, `control-center/` publie la liste des agents de sécurité (téléphone, rôle, véhicule, compétences) dans `shared/wallu-directory.js`, un petit annuaire côté client persisté en `localStorage` (même origine, donc visible des deux applications — voir `ARCHITECTURE-PROPOSAL.md`). Se connecter avec un numéro qui s'y trouve charge automatiquement l'identité de l'agent correspondant (nom, matricule, rôle, véhicule) dans l'application ; modifier ou retirer un agent dans Control Center révoque son accès immédiatement, comme la révocation d'un badge. Si l'annuaire partagé est inatteignable (stockage local indisponible, ou application ouverte seule, hors du même serveur que `control-center/`), l'application retombe sur son profil de démonstration intégré plutôt que de bloquer tout accès — même principe de repli progressif qu'ailleurs dans ce projet.

## Protocole de contrainte (« code de détresse »)

Une petite proportion des urgences critiques générées par le moteur de simulation reproduit le scénario du protocole de contrainte, déjà documenté dans `resident-app/` et `control-center/` : l'écran d'intervention affiche alors un bandeau dédié avec la consigne opérationnelle exacte — ne pas utiliser la sirène ni le gyrophare, approche non annoncée, ne pas notifier le domicile de sa présence avant d'avoir évalué la situation. Ce bandeau n'apparaît qu'une fois le dispatch accepté, jamais sur l'écran d'acceptation lui-même : dans un protocole de contrainte réel, rien ne doit distinguer par avance un incident sensible d'un autre, pour ne jamais compromettre la discrétion de l'intervention.

## Structure

```
agent-app/
├── index.html            # structure de la page + tous les écrans (templates HTML)
├── manifest.json          # manifeste PWA (nom, icônes, couleurs)
├── sw.js                  # service worker — met l'app en cache pour un fonctionnement hors-ligne
├── css/
│   └── style.css          # mêmes design tokens/mécaniques de coque que resident-app, + styles propres à l'agent
├── js/
│   └── app.js             # état applicatif + moteur de dispatch/intervention simulé
└── assets/
    └── icons/              # icônes de l'application (mêmes fichiers que resident-app)
```

## Lancer l'application

1. Ouvrez `index.html` dans un navigateur mobile ou desktop (Chrome, Safari, Edge, Firefox).
2. Une connexion internet est utile pour charger les polices (Google Fonts), la carte (tuiles OpenStreetMap) et la librairie Leaflet (CDN cdnjs) — sans elle, l'écran d'intervention affiche automatiquement une piste de progression allégée à la place de la carte, sans jamais rester vide.
3. Sur mobile, vous pouvez « Ajouter à l'écran d'accueil » pour une expérience plein écran proche d'une application native.

## Cohérence avec les autres applications Wallu

Cette application partage l'identité visuelle (couleurs, typographies, iconographie, mécanique de coque mobile) de `resident-app/` et `control-center/`, ainsi que leur numéro de centre de sécurité et leur protocole de contrainte. Les trois surfaces racontent ensemble le même incident sous trois angles : celui qui le déclenche, celui qui le supervise, et celui qui intervient.

## Lien en direct avec `control-center/` (sans backend)

En plus de sa propre simulation, cette application peut réellement publier sa position, ses points de contrôle scannés, ses SOS et ses rapports de clôture à destination de `control-center/`, pour que le superviseur voie la vraie trajectoire de l'agent dans la ville — voir `../ARCHITECTURE-PROPOSAL.md` pour l'architecture complète. Le mécanisme repose sur deux modules partagés chargés juste avant `js/app.js` : `../shared/wallu-geo.js` (fait correspondre les résidences de `AGENT.zone` à des coordonnées GPS réelles, dans le même repère que la carte de `control-center/`) et `../shared/wallu-bus.js` (bus d'événements `BroadcastChannel` + historique `IndexedDB`, sans serveur).

Concrètement, `js/app.js` publie désormais : `agent.position` à chaque battement (idle, en route, sur place, ou en ronde), `agent.checkpoint_scanned` à chaque point de contrôle scanné pendant une ronde, `agent.sos_triggered` / `agent.sos_canceled` au déclenchement et à l'annulation du SOS, et `agent.report_closed` à la clôture d'un rapport — avec le vrai contrôle d'intégrité (photo/signature vs. position de la résidence, voir `captureReportGeo`) calculé ici, à partir des coordonnées réelles de l'agent, plutôt que simulé indépendamment côté `control-center/`.

**Condition pour que ça marche** : `agent-app/` et `control-center/` doivent tourner sous la **même origine** (`BroadcastChannel` ne franchit pas les ports différents). Servir la racine du dépôt avec `python3 -m http.server 8080` puis ouvrir les deux applications sous `http://localhost:8080/...` dans le même navigateur suffit — voir le README de `control-center/` pour le détail. Ouverte seule, comme avant, l'application continue de fonctionner à l'identique : `shared/` est alors introuvable et chaque publication est simplement ignorée (`if (window.WalluBus) ...`), sans aucune erreur ni changement de comportement visible pour l'agent.
