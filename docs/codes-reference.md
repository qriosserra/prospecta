# Référence des codes de filtrage societe.com

## Codes NAF (informatique / numérique)

| Code | Libellé |
| --- | --- |
| `5821Z` | Édition de jeux électroniques |
| `5829C` | Édition de logiciels applicatifs |
| `6201Z` | Programmation informatique |
| `6202A` | Conseil en systèmes et logiciels informatiques |
| `6202B` | Tierce maintenance de systèmes et d'applications informatiques |
| `6203Z` | Gestion d'installations informatiques |
| `6209Z` | Autres activités informatiques |
| `6311Z` | Traitement de données, hébergement et activités connexes |
| `6312Z` | Portails Internet |
| `6399Z` | Autres services d'information n.c.a. |
| `7022Z` | Conseil pour les affaires et autres conseils de gestion |
| `7219Z` | Recherche-développement en autres sciences physiques et naturelles |
| `7311Z` | Activités des agences de publicité |
| `7312Z` | Régie publicitaire de médias |

Paramètre API : `ftAnaf`

---

## Formes juridiques

Paramètre API : `ftAtype` (codes INSEE catégorie juridique)

| Code | Libellé |
| --- | --- |
| `1000` | Entrepreneur individuel (EI / micro-entreprise) |
| `2110` | Société en nom collectif (SNC) |
| `5306` | SA à conseil d'administration |
| `5307` | SA à directoire |
| `5308` | SA à conseil de surveillance |
| `5485` | EURL (SARL unipersonnelle) |
| `5499` | SARL |
| `5710` | SAS |
| `5720` | SASU |
| `5800` | Société européenne (SE) |
| `6316` | Coopérative (SCOP) |
| `9220` | Association loi 1901 |

---

## Tranches d'effectif

Paramètre API : `ftAnbsalaries` (societe.com) · `tranche_effectif_salarie` (recherche-entreprises API, codes INSEE)

| Code | Tranche |
| --- | --- |
| `NN` | Non renseigné (exclu des résultats si un filtre de tranche est actif sans `NN`) |
| `00` | 0 salarié |
| `01` | 1 – 2 salariés |
| `02` | 3 – 5 salariés |
| `03` | 6 – 9 salariés |
| `11` | 10 – 19 salariés |
| `12` | 20 – 49 salariés |
| `21` | 50 – 99 salariés |
| `22` | 100 – 199 salariés |
| `31` | 200 – 249 salariés |
| `32` | 250 – 499 salariés |
| `41` | 500 – 999 salariés |
| `42` | 1 000 – 1 999 salariés |
| `51` | 2 000 – 4 999 salariés |
| `52` | 5 000 – 9 999 salariés |
| `53` | 10 000 salariés et plus |

---

> **societe.com** : si un filtre est ignoré silencieusement, contrôler la valeur exacte via DevTools sur une recherche manuelle (onglet Réseau → requête `finder-api`).
>
> **recherche-entreprises API** : les codes `nature_juridique` et `tranche_effectif_salarie` non reconnus déclenchent une erreur HTTP 400. `scraper-gouv.js` valide les formes juridiques au démarrage et retire les codes invalides automatiquement.
