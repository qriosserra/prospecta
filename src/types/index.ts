// Shared types and interfaces for prospecta.

export interface Company {
  siren: string;
  nom: string;
  nom_raison_sociale: string;
  code_naf_entreprise: string;
  description_naf_entreprise: string;
  code_naf_etablissement: string;
  description_naf_etablissement: string;
  activite_declaree: string;
  adresse_etablissement: string;
  commune_entreprise: string;
  coordonnees_gps: string;
  est_siege_social: string;
  nombre_etablissement: number;
  tranche_effectif_entreprise: string;
  tranche_effectif_etablissement: string;
  annee_tranche_effectif_entreprise: string;
  annee_tranche_effectif_etablissement: string;
  dirigeants: string;
  annuaire_entreprises_url: string;
  societe_url: string;
  pappers_url: string;
  sites_web: string;
  telephone: string;
  email: string;
  linkedin_url: string;
  facebook_url: string;
  x_url: string;
  glassdoor_url: string;
  glassdoor_rating: string;
  glassdoor_reviews_count: string;
  markdown_url: string;
  note: string;
  domaine: string;
  commentaire: string;
}

// Information extracted from a Glassdoor company page.
// `rating` is a string (e.g. "4.2") and `reviews_count` is a string
// (e.g. "127") so we can preserve any locale-specific formatting and
// pass the values directly to the CSV without ambiguous numeric coercion.
export interface GlassdoorInfo {
  url: string;
  rating: string;
  reviews_count: string;
}

// Contact info extracted from a website source for a single company.
// Each field is optional: a source returns only what it could find, and
// `null` means "not provided by this source" (the enricher will skip it).
export interface CompanyContactInfo {
  sites_web: string | null;
  telephone: string | null;
  email: string | null;
  linkedin_url: string | null;
  facebook_url: string | null;
  x_url: string | null;
}

// Raw API shape from recherche-entreprises.api.gouv.fr (only fields we use).
export interface ApiMatchingEtablissement {
  etat_administratif?: string;
  est_siege?: boolean;
  adresse?: string;
  libelle_commune?: string;
  tranche_effectif_salarie?: string;
  annee_tranche_effectif_salarie?: string | null;
  activite_principale?: string;
  latitude?: string;
  longitude?: string;
}

// One entry from the API `dirigeants` array. Only the fields we render are
// declared. `personne morale` entries (commissaires aux comptes etc.) carry
// `denomination` instead of `nom`/`prenoms` and are filtered out at parse time.
export interface ApiDirigeant {
  nom?: string;
  prenoms?: string;
  qualite?: string;
}

export interface ApiResult {
  siren?: string;
  nom_complet?: string;
  nom_raison_sociale?: string;
  activite_principale?: string;
  tranche_effectif_salarie?: string;
  annee_tranche_effectif_salarie?: string | null;
  dirigeants?: ApiDirigeant[];
  siege?: ApiMatchingEtablissement;
  matching_etablissements?: ApiMatchingEtablissement[];
}

export interface ApiResponse {
  results?: ApiResult[];
  total_pages?: number;
  total_results?: number;
}

export interface ApiSearchParams {
  activite_principale: string;
  code_postal: string;
  per_page: number;
  page: number;
  q?: string;
  etat_administratif?: string;
  nature_juridique?: string;
  tranche_effectif_salarie?: string;
}

// Options parsed from the CLI.
export interface CliOptions {
  config: string | null;
  output: string | null;
  generateMarkdown: boolean;
  markdownDir: string | null;
  status: string | null;
  delay: number | null;
  maxPages: number;
  employeeCounts: string[] | null;
  employeeCountsEtab: string[] | null;
  enrichActiviteDeclaree: boolean;
  enrichSiteWeb: boolean;
  websiteSources: string[] | null;
  websiteConcurrency: number | null;
  enrichGlassdoor: boolean;
  enrichCsvPath: string | null;
  enrichWebsiteCsvPath: string | null;
  enrichGlassdoorCsvPath: string | null;
  debugJson: string | null;
}

// Options effectively used by a single search run (post-resolution).
export interface SearchRunOptions {
  status: string;
  delay: number;
  maxPages: number;
  employeeCountsEtab: string[];
  allowedNafCodes: string[];
  enrichActiviteDeclaree: boolean;
  enrichSiteWeb: boolean;
  enrichGlassdoor: boolean;
  output: string | null;
  generateMarkdown: boolean;
  markdownDir: string | null;
  debugJson: string | null;
  columns: readonly string[];
}

// Resolved configuration from the JSON config file (multi-search mode).
export interface SearchConfig {
  nafCodes: string[];
  postalCodes: string[];
  employeeCounts: string[];
  employeeCountsEtab: string[];
  legalForms: string[];
  keywords: string[];
  output: string | null;
  generateMarkdown: boolean;
  markdownDir: string | null;
  status: string;
  delay: number;
  maxPages: number;
  debugJson: string | null;
  enrichActiviteDeclaree: boolean;
  enrichSiteWeb: boolean;
  enrichGlassdoor: boolean;
  websiteSources: string[];
  websiteConcurrency: number;
  checkWebsiteLiveness: boolean;
  checkWebsiteRedirects: boolean;
  columns: readonly string[];
}

// Abstractions (SOLID: D + I).
export interface IHttpClient {
  get<T>(url: string, params: Record<string, unknown>, timeoutMs?: number): Promise<T>;
  postForm(url: string, body: string, timeoutMs?: number): Promise<string>;
  getHtml(url: string, timeoutMs?: number, encoding?: 'utf8' | 'latin1'): Promise<string>;
  checkUrl(url: string, timeoutMs: number): Promise<{ status: number; location: string | null }>;
}

export interface ICsvWriter {
  writeHeader(outputPath: string | null, columns: readonly string[]): void;
  appendRows(outputPath: string | null, rows: string[]): void;
}

export interface ICsvReader {
  readLines(path: string): string[];
  parseLine(line: string): string[];
}

export interface IActiviteEnricher {
  fetchActiviteDeclaree(nom: string, siren: string): Promise<string>;
  fetchActiviteDeclareeFromUrl(url: string): Promise<string>;
}

export interface IWebsiteSearcher {
  searchCompanyWebsite(nom: string, adresse: string, domaine: string): Promise<string | null>;
}

export interface IPappersScraper {
  fetchWebsite(nom: string, siren: string): Promise<CompanyContactInfo | null>;
  close(): Promise<void>;
}

export interface IGlassdoorScraper {
  fetchGlassdoorInfo(nom: string): Promise<GlassdoorInfo | null>;
  close(): Promise<void>;
}

export interface IGlassdoorEnricher {
  enrichBatch(companies: Company[]): Promise<void>;
  close(): Promise<void>;
}

export interface IWebsiteSource {
  readonly name: string;
  fetchWebsite(company: Company): Promise<CompanyContactInfo | null>;
  close?(): Promise<void>;
}

export interface IWebsiteEnricher {
  enrichBatch(companies: Company[]): Promise<void>;
  close(): Promise<void>;
}

export interface IGeocodingClient {
  geocode(address: string): Promise<string>;
}

export interface FetchPagesResult {
  fetched: number;
  available: number | null;
}
