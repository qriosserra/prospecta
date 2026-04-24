# Prospecta

Outil en ligne de commande Node.js pour rechercher des entreprises françaises via l'[API Recherche Entreprises](https://recherche-entreprises.api.gouv.fr) (données SIRENE / data.gouv.fr), avec filtrage multi-critères et export CSV.

L'enrichissement optionnel de la colonne `activite_declaree` s'effectue par scraping de [societe.com](https://www.societe.com).

## Prérequis

- Node.js ≥ 18
- npm

## Installation

```bash
npm install
```

## Modes d'utilisation

### Mode simple

Recherche sur un seul code NAF et un seul code postal.

```bash
node scraper.js <CODE_NAF> <CODE_POSTAL> [options]
```

**Exemple :**

```bash
node scraper.js 6201Z 34000 --output csv/resultats.csv --status ouvert
```

---

### Mode config (recommandé)

Recherche croisée : plusieurs codes NAF × plusieurs codes postaux × mots-clés optionnels.

```bash
node scraper.js --config config.json [options]
```

Le fichier de configuration pilote tous les filtres. Les options CLI surchargent les valeurs du fichier. Voir [Configuration](#configuration) ci-dessous.

---

### Mode enrichissement (2ᵉ passe)

Complète la colonne `activite_declaree` d'un CSV déjà produit en scrappant societe.com pour chaque ligne manquante.

```bash
node scraper.js --enrich-csv csv/resultats.csv
```

Le fichier est mis à jour sur place. Seules les lignes sans `activite_declaree` sont traitées.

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
| `--enrich-csv <fichier.csv>` | Mode 2ᵉ passe : enrichit un CSV existant | — |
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
  "enrichActiviteDeclaree": false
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

La référence complète des codes (NAF, formes juridiques, tranches d'effectif) est disponible dans [`docs/codes-reference.md`](docs/codes-reference.md).

---

## Colonnes du CSV produit

| Colonne | Description |
|---|---|
| `nom` | Nom complet de l'entreprise |
| `code_naf` | Code NAF (activité principale) |
| `naf_description` | Libellé du code NAF |
| `activite_declaree` | Activité déclarée scrappée sur societe.com (vide si non enrichi) |
| `adresse` | Adresse de l'établissement retenu |
| `est_siege_social` | `Oui` / `Non` |
| `nombre_etablissement` | Nombre d'établissements actifs correspondants |
| `tranche_effectif_entreprise` | Tranche effectif de l'entreprise (SIRENE) |
| `tranche_effectif_etablissement` | Tranche effectif de l'établissement retenu |
| `url` | Lien Annuaire Entreprises (data.gouv.fr) |
| `societe_url` | Lien societe.com |
| `site_web` | Site web (non rempli automatiquement) |

Les doublons sont dédupliqués par SIREN en mode config.

---

## Notes

- **Limite de débit** : l'API publique peut renvoyer une erreur HTTP 429. Augmenter `--delay` ou `delay` dans la config (≥ 1 500 ms recommandé pour les grosses séries).
- **societe.com** : le scraping est soumis aux conditions d'utilisation du site. Un délai de 600 ms est appliqué entre chaque requête.
- **`nafPrefixes` et `communes`** : ces clés du fichier de configuration sont ignorées ; utiliser respectivement `nafCodes` et `postalCodes`.
