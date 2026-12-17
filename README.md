# Wallu — Plateforme de sécurité résidentielle

Wallu est une plateforme SaaS de gestion d'incidents et d'alertes de sécurité pour le Sénégal, construite en HTML / CSS / JavaScript. Le dépôt contient deux applications web indépendantes qui partagent la même identité visuelle et le même modèle de données :

| Application | Public | Dossier |
|---|---|---|
| **Résident** | Résidents des sites protégés — déclenchent une alerte et suivent l'intervention | [`resident-app/`](./resident-app) |
| **Control Center & Platform Admin** | Dispatchers, agents, gestionnaires de sites, et l'équipe Wallu (Platform Super Admin) | [`control-center/`](./control-center) |

Chaque application se lance indépendamment en ouvrant son `index.html` — voir le `README.md` de chaque dossier pour le détail.

## Pourquoi deux applications séparées

Le cahier des charges définit des rôles très différents dans leurs besoins :

- Le **résident** a besoin d'une expérience mobile, rapide, à très faible friction : un bouton d'alerte accessible en un geste, un suivi clair de l'intervention, rien d'autre. → `resident-app`, conçue mobile-first, inspirée des meilleures apps de sécurité personnelle et de VTC pour son écran de suivi en direct.
- Les équipes opérationnelles (**Dispatcher, Security Agent, Site Manager, Security Manager, Tenant Owner**) et l'équipe plateforme (**Platform Super Admin**) ont besoin d'une vue dense, temps réel, multi-résidence, avec des outils d'administration. → `control-center`, un tableau de bord desktop avec deux espaces de travail (Control Center / Platform Admin).

Les deux applications sont volontairement indépendantes (pas de build partagé, pas de framework commun) pour rester simples à héberger et à faire évoluer séparément, tout en partageant les mêmes tokens de design (couleurs, typographies Sora/Manrope/IBM Plex Mono, iconographie) afin que la marque Wallu reste cohérente d'un écran à l'autre.

## Rôles couverts (cahier des charges)

Platform Super Admin, Tenant Owner, Security Manager, Dispatcher, Security Agent, Site Manager et Resident — voir la page **Rôles & permissions** du Control Center (espace Platform Admin) pour la matrice complète des permissions.

## Fonctionnalités clés démontrées

- Alertes à 3 niveaux (Assistance / Alerte sécurité / Urgence critique) avec UX de déclenchement à confirmation (maintien du bouton) pour éviter les faux déclenchements.
- Géolocalisation et suivi cartographique en temps réel de l'agent assigné (OpenStreetMap/Leaflet côté résident, carte de zone stylisée côté Control Center).
- Cycle de vie complet de l'incident : Créé → Distribué → Accepté → En intervention → Sur place → Résolu / Fausse alerte.
- Distribution automatique à l'agent disponible le plus proche.
- Notifications multi-canal simulées (push, SMS, appel).
- Architecture SaaS multi-tenant avec plans d'abonnement (Starter / Business / Enterprise / Public Safety), facturation, monitoring plateforme.
- Thème clair / sombre / système sur les deux applications.
- Mentions de conformité à la loi sénégalaise n°2008-12 sur la protection des données personnelles.

## Ce qui est simulé, et pourquoi

Aucune des deux applications n'a de backend : il s'agit de prototypes haute-fidélité destinés à démontrer le produit. Chaque application fait tourner un moteur de simulation côté client (en JavaScript pur, sans dépendance à un serveur) qui génère des incidents, les fait progresser dans leur cycle de vie et alimente les journaux d'audit — afin que la démonstration reste vivante et réaliste sans nécessiter d'infrastructure. Le détail de chaque moteur de simulation est documenté dans le README de son application.

## Prérequis techniques

Aucune installation n'est nécessaire — ce sont des fichiers statiques (HTML/CSS/JS). Une connexion internet est utilisée uniquement pour charger, via CDN : les polices Google Fonts, Chart.js (Control Center) et Leaflet + tuiles OpenStreetMap (Résident). Tout le reste — état, logique métier, rendu — s'exécute entièrement dans le navigateur.

## Déploiement — pourquoi GitHub Pages

Les trois applications (`resident-app/`, `control-center/`, `agent-app/`) sont 100% statiques — aucune base de données, aucune API, aucun calcul serveur — et leur lien en direct (`shared/`, voir `ARCHITECTURE-PROPOSAL.md`) a seulement besoin que les trois soient servies depuis **la même origine**, peu importe laquelle. Un hébergeur de fichiers statiques gratuit suffit donc entièrement ; un VPS (Hetzner) ou un service pensé pour du calcul serveur (Render en mode "Web Service") n'apportent rien ici et coûteraient plus cher pour zéro bénéfice — ils prendront leur sens le jour où une vraie API/BDD sera construite (voir le « Palier 2 » d'`ARCHITECTURE-PROPOSAL.md`).

**GitHub Pages est le choix le plus simple et le moins cher (gratuit, sans compte supplémentaire à relier)** : il publie ce dépôt tel quel sur une URL `https://<utilisateur>.github.io/<dépôt>/`, avec HTTPS automatique et un domaine personnalisé possible plus tard sans frais. Pour l'activer :

1. Pousser ce dépôt sur GitHub (public ou privé, Pages fonctionne pour les deux sur un compte gratuit).
2. Dans le dépôt GitHub : **Settings → Pages → Build and deployment → Source : Deploy from a branch**, puis choisir la branche (`main`) et le dossier `/ (root)`.
3. GitHub publie en 1 à 2 minutes ; l'URL apparaît dans ce même écran.
4. Le fichier `.nojekyll` à la racine du dépôt est déjà présent — il empêche GitHub Pages de traiter le site avec Jekyll, qui ignorerait sinon certains dossiers/fichiers.

Une page d'accueil (`index.html` à la racine) a été ajoutée pour cette mise en ligne : elle liste les trois applications avec un lien direct vers chacune, pour que l'URL publiée ne soit pas un dossier nu.

Vercel (compte déjà disponible) héberge ce même dépôt tout aussi gratuitement, avec une interface de déploiement un peu plus soignée (aperçus automatiques par branche, domaines plus simples à configurer) — un choix équivalent en coût, à envisager seulement si cette interface compte plus que la simplicité de GitHub Pages.
