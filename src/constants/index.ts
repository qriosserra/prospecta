// Application-wide constants: URLs, delays, codes, maps, labels.

export const API_BASE_URL = 'https://recherche-entreprises.api.gouv.fr/search';
export const ANNUAIRE_BASE_URL = 'https://annuaire-entreprises.data.gouv.fr/entreprise';
export const SOCIETE_COM_BASE_URL = 'https://www.societe.com/societe';
export const DUCKDUCKGO_LITE_URL = 'https://lite.duckduckgo.com/lite/';
// Region code sent to DuckDuckGo Lite via the `kl` form parameter. `fr-fr`
// restricts results to French sources, biasing towards the French entity
// when the company name is ambiguous (e.g. EVIDENCE-IT FR vs UK).
export const DUCKDUCKGO_REGION = 'fr-fr';
export const PAPPERS_BASE_URL = 'https://www.pappers.fr/entreprise';
export const PAPPERS_LOGIN_URL = 'https://www.pappers.fr/connexion';
export const GLASSDOOR_BASE_URL = 'https://www.glassdoor.fr';
export const GLASSDOOR_AUTOSUGGEST_URL = 'https://www.glassdoor.fr/api-web/employer/find.htm';
// Slug-agnostic company page template: Glassdoor redirects to the canonical
// URL using only the `EI_IE{id}` suffix, so any placeholder slug works.
export const GLASSDOOR_COMPANY_URL_TEMPLATE = 'https://www.glassdoor.fr/Overview/Working-at-{slug}-EI_IE{id}.htm';
export const GLASSDOOR_MAX_AUTOCOMPLETE_RESULTS = 20;
export const GEOCODING_API_URL = 'https://api-adresse.data.gouv.fr/search/';

export const PER_PAGE = 25;
export const DEFAULT_DELAY_MS = 300;
export const SOCIETE_COM_DELAY_MS = 600;
export const DUCKDUCKGO_DELAY_MS = 1000;
// Cooldown applied when DuckDuckGo Lite responds with 403/429 (rate-limit).
// Larger than DUCKDUCKGO_DELAY_MS so the bucket has time to refill.
export const DUCKDUCKGO_BACKOFF_MS = 30000;
export const PAPPERS_DELAY_MS = 3000;
// Delay between consecutive geocoding requests (0 = no throttling).
// api-adresse.data.gouv.fr has no strict rate limit for low volumes.
export const GEOCODING_DELAY_MS = 0;

export const API_TIMEOUT_MS = 30000;
export const API_SHORT_TIMEOUT_MS = 10000;
export const SOCIETE_COM_TIMEOUT_MS = 10000;
export const DUCKDUCKGO_TIMEOUT_MS = 15000;
export const PAPPERS_NAVIGATION_TIMEOUT_MS = 30000;
export const PAPPERS_NETWORK_IDLE_TIMEOUT_MS = 15000;
export const PAPPERS_LOGIN_TIMEOUT_MS = 20000;
export const GLASSDOOR_NAVIGATION_TIMEOUT_MS = 30000;
export const GLASSDOOR_CONTENT_TIMEOUT_MS = 20000;
// Cloudflare interactive challenge ("Un instant…") is shown intermittently on
// employer pages even after manual login. We retry the navigation once: the
// challenge typically auto-resolves within a few seconds and a fresh page load
// clears the rest. Mirrors the Pappers retry pattern.
export const GLASSDOOR_CHALLENGE_RETRY_COUNT = 1;
export const GLASSDOOR_CHALLENGE_RETRY_DELAY_MS = 4000;
export const DEFAULT_GLASSDOOR_CONCURRENCY = 2;
export const GEOCODING_TIMEOUT_MS = 10000;
export const WEBSITE_CHECK_TIMEOUT_MS = 5000;

// GPS coordinate formatting: number of decimals kept in the CSV output.
export const GEOCODING_COORDINATE_DECIMALS = 4;

// Website enrichment defaults.
export const DEFAULT_WEBSITE_SOURCES: readonly string[] = ['pappers', 'duckduckgo'];
export const DEFAULT_WEBSITE_CONCURRENCY = 3;
export const SUPPORTED_WEBSITE_SOURCES: readonly string[] = ['pappers', 'duckduckgo'];

// Default directory used when Markdown generation is enabled but no path is
// provided in the config or CLI. Created on demand by the writer wiring.
export const DEFAULT_MARKDOWN_DIR = 'markdown';

export const STATUS_OPEN = 'Ouvert';
export const STATUS_CLOSED = 'Fermé';
export const ESTABLISHMENT_ACTIVE_CODE = 'A';

// Maps CLI/config status values to SIRENE etat_administratif codes.
export const STATUS_GOUV_CODE_MAP: Record<string, string> = {
  ouvert: 'A',
  ouv: 'A',
  '0': 'A',
  fermé: 'C',
  ferme: 'C',
  '99': 'C',
  a: 'A',
  c: 'C',
};

// Maps SIRENE etat_administratif codes to display labels.
export const STATUS_LABEL_MAP: Record<string, string> = {
  A: STATUS_OPEN,
  C: STATUS_CLOSED,
};

// Maps API NAF codes (with dot) to human-readable labels.
export const NAF_LABELS: Record<string, string> = {
  '62.01Z': 'Programmation informatique',
  '62.02A': 'Conseil en systèmes et logiciels informatiques',
  '62.02B': "Tierce maintenance de systèmes et d'applications informatiques",
  '62.03Z': "Gestion d'installations informatiques",
  '62.09Z': 'Autres activités informatiques',
  '63.11Z': 'Traitement de données, hébergement et activités connexes',
  '63.12Z': 'Portails Internet',
  '70.22Z': 'Conseil pour les affaires et autres conseils de gestion',
  '73.11Z': 'Activités des agences de publicité',
  '73.12Z': 'Régie publicitaire de médias',
  '58.29C': 'Édition de logiciels applicatifs',
};

// Maps SIRENE tranche_effectif_salarie codes to human-readable labels.
export const EMPLOYEE_COUNT_LABELS: Record<string, string> = {
  NN: 'Non renseigné',
  '00': '0',
  '01': '1 – 2',
  '02': '3 – 5',
  '03': '6 – 9',
  '11': '10 – 19',
  '12': '20 – 49',
  '21': '50 – 99',
  '22': '100 – 199',
  '31': '200 – 249',
  '32': '250 – 499',
  '41': '500 – 999',
  '42': '1 000 – 1 999',
  '51': '2 000 – 4 999',
  '52': '5 000 – 9 999',
  '53': '10 000 et plus',
};

// Domains treated as business directories / social networks (not company websites).
export const DIRECTORY_DOMAINS: readonly string[] = [
  'annuaire-entreprises.data.gouv.fr', 'societe.com', 'pappers.fr',
  'lefigaro.fr', 'kompass.com', 'dnb.com', 'hoodspot.fr',
  'mon-informaticien.com', 'procedurecollective.fr', 'ac-franchise.com',
  'infogreffe.fr', 'verif.com', 'manageo.fr', 'corporama.com',
  'pages-jaunes.fr', 'pagesjaunes.fr', 'linkedin.com', 'facebook.com',
  'twitter.com', 'x.com', 'youtube.com', 'instagram.com', 'viadeo.com',
  'score3.fr', 'duckduckgo.com', 'google.com', 'bing.com',
  'info-entreprise.fr', 'nomination.fr', 'bodacc.fr', 'infonet.fr',
  'societe.ninja', 'play.google.com', 'apps.apple.com', 'kipoced.com',
  'observer.capital', 'impayes.com', 'getbunq.app', 'pennylane.com',
  'insee.fr', 'registre.entreprises.gouv.fr',
];

// Stop words excluded from company name token matching against domains.
export const COMPANY_NAME_STOP_WORDS: ReadonlySet<string> = new Set([
  'SAS', 'SARL', 'SA', 'SCI', 'SNC', 'EURL', 'SCM', 'SEL',
  'DE', 'DU', 'LA', 'LE', 'LES', 'ET', 'EN', 'AU', 'AUX',
  'SERVICES', 'SOLUTIONS', 'TECHNOLOGIES', 'TECH', 'CONSULTING',
  'FRANCE', 'GROUPE', 'GROUP', 'DIGITAL', 'INFO', 'INFORMATIQUE',
]);
