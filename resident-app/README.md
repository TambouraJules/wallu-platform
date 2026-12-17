# Wallu — Application Résident

Application web mobile-first destinée aux résidents : déclenchement d'alerte à 3 niveaux (Assistance / Alerte sécurité / Urgence critique), suivi en temps réel de l'intervention sur une carte, historique et gestion du profil.

Deux formules coexistent dans la même application : **Payant** (intervention par un agent de sécurité professionnel, suivi en direct sur la carte) et **Gratuit** (alerte communautaire relayée aux proches puis au voisinage, sans agent professionnel) — voir la section [Formule gratuite vs payante](#formule-gratuite-vs-payante).

Conçue pour fonctionner même avec une faible couverture internet, réalité courante au Sénégal : l'application reste utilisable hors-ligne et bascule automatiquement sur SMS/USSD quand la donnée mobile manque — voir [Faible connectivité — mode SMS de secours](#faible-connectivité--mode-sms-de-secours) — et peut, même connectée, fonctionner avec le minimum de données possible — voir [Mode données économes](#mode-données-économes).

Conçue comme une **Progressive Web App** : installable sur l'écran d'accueil (iOS/Android), plein écran, icône dédiée.

## Aperçu des écrans

- **Connexion** — numéro de téléphone + code de vérification OTP par SMS.
- **Accueil** — statut de la résidence, accès rapides (appeler la sécurité, partager sa position), les 3 boutons d'alerte (formule payante) ou le bouton unique « Alerte sécurité » (formule gratuite), activité récente.
- **Déclenchement** — écran plein écran « maintenir pour envoyer » (pattern utilisé par les meilleures apps de sécurité personnelle) avec anneau de progression, pour éviter tout déclenchement accidentel.
- **Suivi en direct (payant)** — carte interactive (OpenStreetMap/Leaflet) centrée sur Dakar/Almadies montrant la progression de l'agent assigné vers le résident, fiche agent, ETA, chronologie du statut (Envoyée → Assignée → En route → Sur place → Résolue), inspiré des apps de VTC (Uber/Bolt) pour un suivi instantanément compréhensible.
- **Alerte communautaire (gratuit)** — écran dédié montrant la progression de l'alerte à travers ses 3 paliers (contacts d'urgence → voisins à moins de 100 m → voisins au-delà de 100 m), avec aperçu de ce qu'un destinataire verrait sur son téléphone.
- **Historique** — liste de toutes les alertes passées (des deux formules) avec détail et chronologie complète.
- **Profil** — informations du compte, choix de la formule (Gratuit/Payant), partage de localisation, code de sécurité et code de détresse, état de connectivité (avec simulateur de mode SMS de secours) et mode données économes, contacts d'urgence, préférences de notification (push/SMS/appel), thème clair/sombre/système, aide.

## Structure

```
resident-app/
├── index.html            # structure de la page + tous les écrans (templates HTML)
├── manifest.json          # manifeste PWA (nom, icônes, couleurs)
├── sw.js                  # service worker — met l'app en cache pour un fonctionnement hors-ligne
├── css/
│   └── style.css          # design tokens partagés + styles mobile-first
├── js/
│   └── app.js             # logique applicative + moteur de simulation d'incident
└── assets/
    └── icons/              # icônes de l'application (192, 512, apple-touch-icon)
```

## Lancer l'application

1. Ouvrez `index.html` dans un navigateur mobile ou desktop (Chrome, Safari, Edge, Firefox).
2. Une connexion internet est nécessaire pour charger les polices (Google Fonts), la carte (tuiles OpenStreetMap) et la librairie Leaflet (CDN cdnjs).
3. Sur mobile, vous pouvez « Ajouter à l'écran d'accueil » pour une expérience plein écran proche d'une application native.

Pour tester au plus près d'un téléphone réel, ouvrez les outils de développement de votre navigateur et activez l'émulation mobile (ex. iPhone 14), ou réduisez la largeur de la fenêtre sous 640px — l'application passe alors automatiquement en plein écran sans le cadre « téléphone » utilisé sur desktop.

## Ce qui est simulé

Cette application n'a pas de backend : après le clic sur « Vérifier », toute session est considérée authentifiée (n'importe quel code à 4 chiffres fonctionne, à des fins de démonstration). Lorsqu'une alerte est envoyée en formule payante, `js/app.js` fait progresser l'incident à travers un cycle de vie réaliste (recherche d'agent → agent assigné → en route avec position GPS animée sur la carte → sur place → résolu), avec des notifications à chaque étape, pour démontrer l'expérience complète sans nécessiter d'infrastructure réelle. En formule gratuite, c'est le moteur d'escalade communautaire (voir ci-dessous) qui prend le relais. Pour que les démonstrations restent regardables, les délais réels (60 s, 3 min) sont compressés dans le temps de simulation (×5) — en conditions réelles, les délais annoncés à l'utilisateur restent bien 60 secondes et 3 minutes.

## Formule gratuite vs payante

Un sélecteur **Formule** dans l'onglet Profil (section « Formule ») permet de basculer l'application entre les deux expériences, afin de démontrer les deux dans la même instance :

- **Payant** : les 3 niveaux d'alerte restent disponibles (Assistance / Alerte sécurité / Urgence critique), avec intervention par un agent de sécurité professionnel et suivi en direct sur la carte, comme décrit ci-dessus. Le partage de localisation est réglable par l'utilisateur.
- **Gratuit** :
  - Seul le bouton rond « Alerte sécurité » (maintenir pour déclencher) est disponible sur l'écran d'accueil ; les niveaux Assistance et Urgence critique sont réservés à la formule payante (un lien « Passer à la formule payante » est proposé).
  - Le partage de localisation est **partagé en permanence par défaut** et ne peut pas être désactivé (le commutateur correspondant est verrouillé dans le profil).
  - Au déclenchement, seuls les **contacts d'urgence enregistrés dans le profil** sont alertés en premier (limité à 5 contacts maximum en formule gratuite — au-delà, l'ajout d'un nouveau contact est bloqué avec un message explicite).
  - Si personne n'indique avoir répondu dans l'app **après 60 secondes**, l'alerte est élargie à tous les détenteurs de l'application situés dans un rayon de **100 m**, à condition qu'ils résident dans la **même résidence/zone** (basé sur leur géolocalisation permanente) — les personnes plus proches géographiquement mais enregistrées dans une autre résidence ne sont **jamais notifiées** (l'écran affiche explicitement un bloc « Jamais notifiés » listant ces cas pour rendre la règle visible).
  - Si toujours aucune réponse après **3 minutes**, l'alerte est élargie une seconde fois aux détenteurs de l'application de la même zone situés **au-delà de 100 m**.
  - L'écran d'alerte communautaire montre la progression en direct des 3 paliers, avec un bouton « Aperçu — côté destinataire » qui simule ce qu'un contact/voisin recevrait sur son téléphone à l'instant de la notification : sonnerie et vibration explicites et continues (décrites textuellement, l'app n'ayant qu'un seul appareil de démonstration), écran affichant automatiquement la localisation de l'émetteur et les détails de l'alerte (nom, résidence, position en direct partagée).
  - Le résident peut à tout moment annuler via « Je suis en sécurité », ce qui clôt l'alerte (marquée « Résolue » dans l'historique) — comme pour la formule payante, cette annulation nécessite désormais la saisie d'un code (voir ci-dessous).

## Code de détresse (annulation sous contrainte)

Annuler une alerte active — formule payante ou gratuite — demande maintenant de saisir un code à 4 chiffres, comme le désarmement d'une centrale d'alarme classique. Deux codes sont configurables dans Profil → Sécurité :

- **Code de sécurité** : confirme une annulation réelle, parce que le résident est effectivement en sécurité.
- **Code de détresse** : à saisir à la place si le résident est forcé par une tierce personne à annuler l'alerte. L'écran affiche alors exactement la même confirmation qu'une annulation normale — même texte, même transition, aucun signe distinctif — pour ne rien laisser paraître à quiconque l'observerait. En coulisses, l'incident est marqué comme relevant du protocole de contrainte et transmis avec une consigne d'intervention discrète (sans sirène ni gyrophare, approche non annoncée), exactement comme le ferait une centrale de télésurveillance professionnelle.

Puisqu'aucun signe n'apparaît sur le moment (c'est tout l'intérêt du protocole), l'historique du résident permet de retrouver après coup les alertes annulées avec le code de détresse (badge dédié) et d'ouvrir un aperçu de ce que le Control Center aurait affiché à cet instant — pour rendre la fonctionnalité démontrable malgré l'absence de backend partagé entre les deux applications. Le comportement symétrique côté dispatcher est documenté dans le README de `control-center/`.

## Faible connectivité — mode SMS de secours

Le Sénégal illustre bien un cas répandu dans le secteur : une couverture réseau GSM quasi universelle (91 % des connexions mobiles supportent la 3G/4G) mais une part significative de la population sans donnée mobile active à un instant donné (environ 39 % encore hors ligne fin 2025, principalement pour des raisons de coût plutôt que d'absence de réseau — source DataReportal, Digital 2026 Senegal). Une application de sécurité qui ne fonctionne qu'avec une connexion data stable exclut donc une partie réelle de ses utilisateurs, souvent au moment où ils en ont le plus besoin. Deux inspirations concrètes ont guidé la conception : **Ushahidi**, plateforme de signalement de crise conçue dès l'origine autour du SMS comme canal principal (près de 40 000 signalements reçus par SMS lors du séisme en Haïti, sans aucun accès internet), et le **USSD** déjà utilisé quotidiennement au Sénégal par Orange Money et Wave pour des opérations sensibles sans données mobiles.

Trois niveaux de dégradation, du plus complet au plus minimal :

- **L'application reste utilisable hors-ligne** — `sw.js` met en cache l'app elle-même (HTML, CSS, JS, icônes) via un service worker : l'écran d'accueil et le bouton d'alerte s'ouvrent même à zéro réseau, au lieu d'un écran blanc. Les ressources externes (polices, tuiles de carte) continuent de nécessiter une connexion, mais ne bloquent jamais l'ouverture de l'app.
- **Bascule automatique en SMS** — la connectivité réelle est surveillée en continu (écoute des événements `online`/`offline` du navigateur, complétée par une vérification active périodique — `navigator.onLine` seul ne reflète que l'état de l'interface réseau, pas une vraie joignabilité). Dès qu'aucune connexion data n'est détectée, un bandeau explicite apparaît sur l'accueil et déclencher une alerte (n'importe lequel des 3 niveaux, formule payante ou gratuite) ouvre l'application SMS native du téléphone avec un message pré-rempli et déjà adressé au centre de sécurité — le résident n'a plus qu'à l'envoyer. Fonctionne avec n'importe quel forfait, tant qu'il reste du crédit SMS.
- **Raccourci USSD en dernier recours** — si même le SMS ne passe pas, un lien compose directement un code USSD de démonstration (`*144*7#`, sur le modèle d'Orange Money) via le clavier téléphone natif.

Pour rendre la fonctionnalité démontrable sans dépendre d'une vraie coupure réseau, Profil → Connectivité propose un commutateur « Simuler une connexion faible » — la détection réelle (`navigator.onLine`, événements réseau) reste active en parallèle et prend le relais dans un vrai déploiement.

## Mode données économes

Même avec une connexion active, encore faut-il qu'elle coûte peu à utiliser : c'est le principe des systèmes d'**alerte publique par diffusion cellulaire** (Cell Broadcast / Wireless Emergency Alerts, obligatoires dans l'Union européenne depuis 2022, utilisés aussi aux États-Unis et au Japon) qui envoient un message d'alerte à toute une zone en une seule transmission radio, sans donnée mobile ni liste d'abonnés — l'inverse absolu d'une app qui téléchargerait des polices, des tuiles de carte ou des scripts à chaque ouverture. Wallu applique la même logique de sobriété côté résident, activable dans Profil → Données :

- **Aucune police ni carte interactive chargée** — en mode données économes, l'application ne télécharge ni les polices web (Google Fonts) ni la librairie de carte Leaflet et ses tuiles OpenStreetMap : ce choix est fait avant même le premier octet de ces ressources, dans un script exécuté en tête de page, pas après coup.
- **Suivi en direct toujours disponible, sous une forme allégée** — l'écran de suivi d'une intervention affiche à la place une piste de progression en HTML/SVG (résident ↔ agent, avec la même estimation de progression que la carte réelle) : aucune tuile, aucune requête réseau supplémentaire, mais l'information essentielle — l'agent avance-t-il, est-il encore loin — reste visible.
- **Suggestion automatique** — quand le navigateur signale une connexion économe en données ou de type 2G (API Network Information), l'application le propose spontanément plutôt que d'attendre que le résident aille chercher le réglage.
- **Dégrade sans jamais casser** — l'application tolérait déjà l'absence de la carte (Leaflet indisponible, tuiles non chargées) en repliant silencieusement l'écran de suivi ; le mode données économes réutilise exactement ce même filet de sécurité, volontairement, au lieu d'un chemin de code séparé.

## Cohérence avec le Control Center

Cette application partage l'identité visuelle (couleurs, typographies, iconographie) et l'univers narratif (résidence, résident, agents) de l'application `control-center/` : une alerte envoyée ici correspond exactement à ce qu'un dispatcher verrait apparaître dans le Control Center. Une troisième application, `agent-app/`, montre le même incident du point de vue de l'agent de sécurité qui le reçoit et intervient sur le terrain.
