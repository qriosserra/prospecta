import * as fs from 'fs';
import { CliOptions, SearchConfig } from '../types';
import {
  DEFAULT_DELAY_MS,
  DEFAULT_WEBSITE_CONCURRENCY,
  DEFAULT_WEBSITE_SOURCES,
  STATUS_GOUV_CODE_MAP,
  SUPPORTED_WEBSITE_SOURCES,
} from '../constants';

// Raw shape of the JSON config file supplied via --config.
interface RawConfig {
  nafCodes?: string[];
  nafPrefixes?: string[];
  postalCodes?: string[];
  communes?: string[];
  employeeCounts?: string[];
  employeeCountsEtab?: string[];
  legalForms?: string[];
  keywords?: string[];
  output?: string;
  generateMarkdown?: boolean;
  markdownDir?: string;
  status?: string;
  delay?: number;
  enrichActiviteDeclaree?: boolean;
  enrichSiteWeb?: boolean;
  enrichGlassdoor?: boolean;
  websiteSources?: string[];
  websiteConcurrency?: number;
  checkWebsiteLiveness?: boolean;
  checkWebsiteRedirects?: boolean;
  columns?: Record<string, boolean>;
}

// Default per-column toggles when the config does not define `columns`.
// Insertion order defines the column order in the CSV output.
// `coordonnees_gps` is off by default to keep parity with the previous
// behaviour where GPS was opt-in.
export const DEFAULT_COLUMN_CONFIG: Record<string, boolean> = {
  nom: true,
  code_naf_entreprise: true,
  description_naf_entreprise: true,
  code_naf_etablissement: true,
  description_naf_etablissement: true,
  activite_declaree: true,
  adresse_etablissement: true,
  commune_entreprise: true,
  coordonnees_gps: false,
  est_siege_social: true,
  nombre_etablissement: true,
  tranche_effectif_entreprise: true,
  tranche_effectif_etablissement: true,
  annee_tranche_effectif_entreprise: false,
  annee_tranche_effectif_etablissement: false,
  dirigeants: false,
  annuaire_entreprises_url: true,
  societe_url: true,
  pappers_url: true,
  sites_web: true,
  telephone: true,
  email: true,
  linkedin_url: true,
  facebook_url: true,
  x_url: true,
  glassdoor_url: false,
  glassdoor_rating: false,
  glassdoor_reviews_count: false,
  markdown_url: false,
  note: true,
  domaine: true,
  commentaire: true,
};

// Returns the ordered list of column keys with `true` value, in insertion
// order. Unknown keys (not in DEFAULT_COLUMN_CONFIG) are ignored to keep the
// CSV schema bound to the application's known columns.
export function resolveEnabledColumns(raw: Record<string, boolean> | undefined): string[] {
  if (!raw) return Object.keys(DEFAULT_COLUMN_CONFIG).filter(key => DEFAULT_COLUMN_CONFIG[key]);
  return Object.keys(raw).filter(key => raw[key] === true && key in DEFAULT_COLUMN_CONFIG);
}

// Loads a JSON configuration file and merges it with CLI overrides.
export class ConfigLoader {
  public load(configPath: string, cliOptions: CliOptions): SearchConfig {
    const rawConfig = this.readAndParse(configPath);
    this.validateRequired(rawConfig);
    this.warnIgnoredFields(rawConfig);

    return this.merge(rawConfig, cliOptions);
  }

  private readAndParse(configPath: string): RawConfig {
    try {
      return JSON.parse(fs.readFileSync(configPath, 'utf8')) as RawConfig;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Impossible de lire le fichier de config "${configPath}" : ${message}`);
    }
  }

  private validateRequired(rawConfig: RawConfig): void {
    if (!rawConfig.postalCodes || rawConfig.postalCodes.length === 0) {
      throw new Error('Le fichier de config doit contenir au moins un code postal dans "postalCodes".');
    }
    if (!rawConfig.nafCodes || rawConfig.nafCodes.length === 0) {
      throw new Error('Le fichier de config doit contenir au moins un code NAF dans "nafCodes".');
    }
  }

  private warnIgnoredFields(rawConfig: RawConfig): void {
    if (rawConfig.communes && rawConfig.communes.length > 0) {
      console.error('  Avertissement : "communes" est ignoré — utilisez "postalCodes" uniquement.');
    }
    if (rawConfig.nafPrefixes && rawConfig.nafPrefixes.length > 0) {
      console.error('  Avertissement : "nafPrefixes" est ignoré — listez les codes NAF complets dans "nafCodes".');
    }
  }

  private merge(rawConfig: RawConfig, cliOptions: CliOptions): SearchConfig {
    const websiteSources = this.resolveWebsiteSources(cliOptions, rawConfig);
    return {
      nafCodes: rawConfig.nafCodes ?? [],
      postalCodes: rawConfig.postalCodes ?? [],
      employeeCounts: cliOptions.employeeCounts ?? (rawConfig.employeeCounts ?? []).map(this.normalizeEmployeeCountCode),
      employeeCountsEtab: cliOptions.employeeCountsEtab ?? (rawConfig.employeeCountsEtab ?? []).map(this.normalizeEmployeeCountCode),
      legalForms: rawConfig.legalForms ?? [],
      keywords: rawConfig.keywords ?? [],
      output: cliOptions.output ?? rawConfig.output ?? null,
      generateMarkdown: cliOptions.generateMarkdown || (rawConfig.generateMarkdown ?? false),
      markdownDir: cliOptions.markdownDir ?? rawConfig.markdownDir ?? null,
      status: this.resolveStatusCode(cliOptions.status ?? rawConfig.status ?? ''),
      delay: cliOptions.delay ?? rawConfig.delay ?? DEFAULT_DELAY_MS,
      maxPages: cliOptions.maxPages,
      debugJson: cliOptions.debugJson,
      enrichActiviteDeclaree: cliOptions.enrichActiviteDeclaree || (rawConfig.enrichActiviteDeclaree ?? false),
      enrichSiteWeb: cliOptions.enrichSiteWeb || (rawConfig.enrichSiteWeb ?? false),
      enrichGlassdoor: cliOptions.enrichGlassdoor || (rawConfig.enrichGlassdoor ?? false),
      websiteSources,
      websiteConcurrency:
        cliOptions.websiteConcurrency ?? rawConfig.websiteConcurrency ?? DEFAULT_WEBSITE_CONCURRENCY,
      checkWebsiteLiveness: rawConfig.checkWebsiteLiveness ?? false,
      checkWebsiteRedirects: rawConfig.checkWebsiteRedirects ?? false,
      columns: resolveEnabledColumns(rawConfig.columns),
    };
  }

  private resolveWebsiteSources(cliOptions: CliOptions, rawConfig: RawConfig): string[] {
    const requested = cliOptions.websiteSources ?? rawConfig.websiteSources ?? null;
    if (!requested || requested.length === 0) {
      return [...DEFAULT_WEBSITE_SOURCES];
    }
    const normalized = requested.map(name => name.trim().toLowerCase()).filter(Boolean);
    const unsupported = normalized.filter(name => !SUPPORTED_WEBSITE_SOURCES.includes(name));
    if (unsupported.length > 0) {
      throw new Error(
        `Source(s) site_web inconnue(s) : ${unsupported.join(', ')}. ` +
        `Sources supportées : ${SUPPORTED_WEBSITE_SOURCES.join(', ')}.`,
      );
    }
    return normalized;
  }

  private normalizeEmployeeCountCode(code: string): string {
    const trimmed = String(code).trim();
    return trimmed.length === 1 && trimmed !== 'N' ? trimmed.padStart(2, '0') : trimmed;
  }

  private resolveStatusCode(status: string): string {
    if (!status) return '';
    return STATUS_GOUV_CODE_MAP[status.toLowerCase()] ?? status.toUpperCase();
  }
}
