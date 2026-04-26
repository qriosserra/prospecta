# Prospecta

Outil en ligne de commande TypeScript pour rechercher des entreprises françaises via l'[API Recherche Entreprises](https://recherche-entreprises.api.gouv.fr) (données SIRENE / data.gouv.fr), avec filtrage multi-critères et export CSV.

L'enrichissement optionnel des colonnes `activite_declaree`, `sites_web`, `telephone`, `email`, `linkedin_url`, `facebook_url`, `x_url`, `glassdoor_url`, `glassdoor_rating` et `glassdoor_reviews_count` s'effectue par scraping de [societe.com](https://www.societe.com), [pappers.fr](https://www.pappers.fr), [glassdoor.fr](https://www.glassdoor.fr) (via Playwright) et recherche DuckDuckGo.

## Prérequis

- Node.js ≥ 18
- npm

## Installation

```bash
npm install
npx playwright install chromium
```

Le navigateur Chromium est requis par le mode `--enrich-website` pour scraper Pappers derrière Cloudflare.

## Modes d'utilisation

### Mode simple

Recherche sur un seul code NAF et un seul code postal.

```bash
npm start -- <CODE_NAF> <CODE_POSTAL> [options]
```

**Exemple :**

```bash
npm start -- 6201Z 34000 --output csv/resultats.csv --status ouvert
```

---

### Mode config (recommandé)

Recherche croisée : plusieurs codes NAF × plusieurs codes postaux × mots-clés optionnels.

```bash
npm start -- --config config.json [options]
```

Le fichier de configuration pilote tous les filtres. Les options CLI surchargent les valeurs du fichier. Voir [Configuration](#configuration) ci-dessous.

---

### Mode enrichissement activité (2ᵉ passe)

Complète la colonne `activite_declaree` d'un CSV déjà produit en scrappant societe.com pour chaque ligne manquante.

```bash
npm start -- --enrich-csv csv/resultats.csv
```

Le fichier est mis à jour sur place. Seules les lignes sans `activite_declaree` sont traitées.

---

### Mode enrichissement site web (2ᵉ passe)

Complète la colonne `sites_web` (et, si présentes dans le CSV, `telephone`, `email`, `linkedin_url`, `facebook_url`, `x_url`) d'un CSV déjà produit. Pour chaque ligne sans site web :

1. Pappers.fr est interrogé en priorité via Playwright (un navigateur Chromium « stealth » contourne Cloudflare et lit le champ « Site internet », le téléphone, l'email et les liens vers les réseaux sociaux de la fiche).
2. Si Pappers ne retourne rien, une recherche DuckDuckGo Lite est utilisée en repli (uniquement le site web).

Le SIREN est extrait du dernier segment de la colonne `annuaire_entreprises_url`.

```bash
npm start -- --enrich-website csv/resultats.csv
```

Le fichier est mis à jour sur place. Seules les lignes sans `sites_web` sont traitées. La source ayant trouvé le domaine (`pappers.fr` ou `duckduckgo`) est indiquée dans les logs.

---

### Mode enrichissement Glassdoor (2ᵉ passe)

Complète les colonnes `glassdoor_url`, `glassdoor_rating` et `glassdoor_reviews_count` d'un CSV déjà produit. Pour chaque ligne sans `glassdoor_url`, le scraper :

1. Interroge l'autocomplete Glassdoor (`/api-web/employer/find.htm`) pour trouver la fiche entreprise correspondant au `nom`.
2. Compare le nom retourné par Glassdoor avec celui du CSV (similarité de Jaccard) pour éviter les faux positifs.
3. Navigue sur la fiche et lit la note globale et le nombre d'avis depuis le bloc JSON-LD `aggregateRating` (avec un repli DOM). Le challenge Cloudflare « Un instant… » est détecté et la navigation est retentée si la page entreprise n'apparaît pas dans le délai imparti.

```bash
npm start -- --enrich-glassdoor-csv csv/resultats.csv
```

**Connexion manuelle obligatoire.** Cloudflare bloque les flux de login automatisés ; au démarrage, le scraper ouvre une fenêtre Chromium sur la page d'accueil Glassdoor et affiche un prompt :

```text
  Glassdoor : connectez-vous manuellement dans la fenêtre Chromium ouverte,
              puis appuyez sur Entrée pour démarrer le scraping...
```

Connecte-toi normalement dans la fenêtre, reviens dans le terminal et appuie sur Entrée. Les cookies de session sont partagés avec les onglets ouverts ensuite par le scraper. Sans connexion, certaines fiches restent inaccessibles (Glassdoor masque la note pour les visiteurs anonymes).

Les colonnes Glassdoor doivent être présentes dans le CSV (ajouter `glassdoor_url`, `glassdoor_rating`, `glassdoor_reviews_count` à `columns` dans la config).

---

## Scripts npm

| Commande | Description |
|---|---|
| `npm start` | Lance l'outil principal (`tsx src/index.ts`) |
| `npm run build` | Compile TypeScript vers JavaScript |
| `npm run typecheck` | Vérifie les types sans compiler |
| `npm run start:legacy` | Lance l'ancien `scraper.js` (compatibilité) |

---

## Options CLI

| Option | Description | Défaut |
|---|---|---|
| `--config <fichier.json>` | Fichier de configuration multi-recherche | — |
| `--output <fichier.csv>` | Fichier CSV de sortie (sinon : stdout) | stdout |
| `--status <valeur>` | Filtre statut : `A` / `ouvert`, `C` / `fermé`, vide = tous | tous |
| `--delay <ms>` | Délai entre requêtes (ms) | `300` |
| `--max-pages <n>` | Limite de pages par combinaison | illimité |
| `--employeeCounts <codes>` | Tranches effectif **entreprise** (codes INSEE séparés par virgule), ex : `11,12,21` | config |
| `--etab-employee-counts <codes>` | Filtre client sur la tranche effectif de l'**établissement** retenu | config |
| `--enrich-activite` | Active le scraping de `activite_declaree` sur societe.com à la volée | désactivé |
| `--enrich-csv <fichier.csv>` | Mode 2ᵉ passe : enrichit `activite_declaree` sur un CSV existant | — |
| `--enrich-website <fichier.csv>` | Mode 2ᵉ passe : enrichit `sites_web` et contacts sur un CSV existant | — |
| `--enrich-glassdoor` | Active l'enrichissement Glassdoor inline (note + nombre d'avis) pendant la récupération | désactivé |
| `--enrich-glassdoor-csv <fichier.csv>` | Mode 2ᵉ passe : enrichit la note et le nombre d'avis Glassdoor sur un CSV existant | — |
| `--debug-json <fichier.json>` | Écrit le JSON brut de la 1ʳᵉ réponse API dans un fichier | — |
| `-h`, `--help` | Affiche l'aide | — |

---

## Configuration

Copier `config.example.json` en `config.json` et adapter les valeurs.

```json
{
  "nafCodes":            ["6201Z", "6202A", "6202B"],
  "postalCodes":         ["34000", "34070", "34080"],
  "employeeCounts":      ["11", "12", "21", "22"],
  "employeeCountsEtab":  [],
  "legalForms":          ["5710", "5499", "5308"],
  "keywords":            ["digital", "web"],
  "status":              "ouvert",
  "output":              "csv/resultats.csv",
  "delay":               1500,
  "enrichActiviteDeclaree": false,
  "columns": {
    "coordonnees_gps":    false,
    "commune_entreprise": true
  }
}
```

| Clé | Description |
|---|---|
| `nafCodes` | Codes NAF complets (ex : `6201Z`). `nafPrefixes` est ignoré. |
| `postalCodes` | Codes postaux à interroger. `communes` est ignoré. |
| `employeeCounts` | Tranches effectif salarié de l'entreprise (filtre API). |
| `employeeCountsEtab` | Tranches effectif de l'établissement retenu (filtre client, post-réponse). |
| `legalForms` | Codes INSEE de catégorie juridique. Les codes invalides sont retirés automatiquement au démarrage. |
| `keywords` | Mots-clés de recherche textuelle. Si vide, aucun mot-clé n'est appliqué. |
| `status` | Statut administratif : `ouvert`, `fermé`, ou vide pour tous. |
| `output` | Chemin du CSV de sortie. |
| `delay` | Délai en ms entre deux requêtes API (recommandé ≥ 1000 en config multi). |
| `enrichActiviteDeclaree` | `true` pour scraper l'activité déclarée sur societe.com à la volée. |
| `enrichSiteWeb` | `true` pour activer l'enrichissement `sites_web` et contacts inline pendant la recherche. |
| `enrichGlassdoor` | `true` pour activer l'enrichissement Glassdoor (note + nombre d'avis) inline pendant la recherche. |
| `columns.commune_entreprise` | Remplit la colonne `commune_entreprise` (libelle commune du siège). Défaut : `true`. |
| `columns.coordonnees_gps` | Géocode l'`adresse_etablissement` via `api-adresse.data.gouv.fr` et remplit `coordonnees_gps` (`lat,lon`). Défaut : `false`. |
| `columns.glassdoor_url` / `columns.glassdoor_rating` / `columns.glassdoor_reviews_count` | Active les colonnes Glassdoor dans le CSV. Défaut : `false`. |

La référence complète des codes (NAF, formes juridiques, tranches d'effectif) est disponible dans [`docs/codes-reference.md`](docs/codes-reference.md).

---

## Colonnes du CSV produit

| Colonne | Description |
|---|---|
| `nom` | Nom complet de l'entreprise |
| `code_naf_entreprise` | Code NAF de l'entreprise (siège social) |
| `description_naf_entreprise` | Libellé du code NAF de l'entreprise |
| `code_naf_etablissement` | Code NAF de l'établissement retenu dans la zone |
| `description_naf_etablissement` | Libellé du code NAF de l'établissement retenu |
| `activite_declaree` | Activité déclarée scrappée sur societe.com (vide si non enrichi) |
| `adresse_etablissement` | Adresse postale de l'établissement retenu |
| `commune_entreprise` | Libellé de la commune du siège (togglable via `columns.commune_entreprise`) |
| `coordonnees_gps` | Latitude,longitude de l'adresse (togglable via `columns.coordonnees_gps`, géocodage BAN data.gouv.fr) |
| `est_siege_social` | `Oui` / `Non` |
| `nombre_etablissement` | Nombre d'établissements actifs correspondants au filtre NAF |
| `tranche_effectif_entreprise` | Tranche effectif de l'entreprise (SIRENE) |
| `tranche_effectif_etablissement` | Tranche effectif de l'établissement retenu |
| `annuaire_entreprises_url` | Lien Annuaire Entreprises (data.gouv.fr) |
| `societe_url` | Lien societe.com |
| `pappers_url` | Lien pappers.fr |
| `sites_web` | Site(s) web de l'entreprise (rempli via `--enrich-website` ou `--enrich-activite`) |
| `telephone` | Téléphone (rempli via Pappers uniquement) |
| `email` | Email (rempli via Pappers uniquement) |
| `linkedin_url` | URL LinkedIn (rempli via Pappers uniquement) |
| `facebook_url` | URL Facebook (rempli via Pappers uniquement) |
| `x_url` | URL X / Twitter (rempli via Pappers uniquement) |
| `glassdoor_url` | URL de la fiche Glassdoor (rempli via `--enrich-glassdoor` ou `--enrich-glassdoor-csv`) |
| `glassdoor_rating` | Note globale Glassdoor (ex. `4.2`) |
| `glassdoor_reviews_count` | Nombre d'avis Glassdoor (ex. `127`) |
| `note` | Champ libre (non rempli automatiquement) |
| `domaine` | Champ libre (non rempli automatiquement) |
| `commentaire` | Champ libre (non rempli automatiquement) |

Les doublons sont dédupliqués par SIREN en mode config.

---

## Architecture

Le code source est organisé dans `src/` selon les principes SOLID :

```
src/
  types/         Interfaces et types partagés (ScraperOptions, Company, IHttpClient…)
  constants/     Constantes globales (URLs, codes NAF, effectifs, stop words…)
  cli/           Parsing des arguments CLI (ArgsParser)
  config/        Chargement et validation du fichier JSON (ConfigLoader)
  api/           Client HTTP API gouv.fr (ApiClient) et parsing des réponses (ResponseParser)
  csv/           Écriture (CsvWriter) et lecture (CsvReader) des fichiers CSV
  enrichment/    Scraping societe.com (SocieteClient), pappers.fr via Playwright (PappersScraper), glassdoor.fr via Playwright (GlassdoorScraper) et recherche DuckDuckGo (WebsiteSearcher)
  modes/         Orchestration : SearchRunner, ConfigMode, EnrichMode, EnrichWebsiteMode, EnrichGlassdoorMode
  utils/         Utilitaires partagés (sleep)
  index.ts       Point d'entrée – câblage des dépendances et dispatch
```

---

## Notes

- **Limite de débit** : l'API publique peut renvoyer une erreur HTTP 429. Augmenter `--delay` ou `delay` dans la config (≥ 1 500 ms recommandé pour les grosses séries).
- **societe.com** : le scraping est soumis aux conditions d'utilisation du site. Un délai est appliqué entre chaque requête.
- **`nafPrefixes` et `communes`** : ces clés du fichier de configuration sont ignorées ; utiliser respectivement `nafCodes` et `postalCodes`.
