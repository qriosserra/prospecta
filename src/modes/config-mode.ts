import * as fs from 'fs';
import { ApiClient } from '../api/api-client';
import { formatNafCodeForApi } from '../api/response-parser';
import { ConfigLoader } from '../config/config-loader';
import { CsvWriter } from '../csv/csv-writer';
import { MarkdownWriter } from '../markdown/markdown-writer';
import { SearchRunner } from './search-runner';
import { sleep } from '../utils/sleep';
import { DEFAULT_MARKDOWN_DIR } from '../constants';
import {
  CliOptions,
  IGlassdoorEnricher,
  IWebsiteEnricher,
  SearchConfig,
  SearchRunOptions,
} from '../types';

// Builds a website enricher with the given ordered source names and concurrency.
// Returning null means "no enrichment for this run".
export type WebsiteEnricherFactory = (
  sources: string[],
  concurrency: number,
  checkLiveness?: boolean,
  checkRedirects?: boolean,
) => IWebsiteEnricher;

// Builds a Glassdoor enricher. Constructed only when enrichment is enabled.
export type GlassdoorEnricherFactory = () => IGlassdoorEnricher;

interface SearchCombination {
  naf: string;
  cp: string;
  kw: string;
}

// Multi-search mode: iterates over (NAF × postal codes × keywords) combinations.
export class ConfigMode {
  private readonly configLoader: ConfigLoader;
  private readonly apiClient: ApiClient;
  private readonly csvWriter: CsvWriter;
  private readonly searchRunner: SearchRunner;
  private readonly websiteEnricherFactory: WebsiteEnricherFactory;
  private readonly glassdoorEnricherFactory: GlassdoorEnricherFactory;

  constructor(
    configLoader: ConfigLoader,
    apiClient: ApiClient,
    csvWriter: CsvWriter,
    searchRunner: SearchRunner,
    websiteEnricherFactory: WebsiteEnricherFactory,
    glassdoorEnricherFactory: GlassdoorEnricherFactory,
  ) {
    this.configLoader = configLoader;
    this.apiClient = apiClient;
    this.csvWriter = csvWriter;
    this.searchRunner = searchRunner;
    this.websiteEnricherFactory = websiteEnricherFactory;
    this.glassdoorEnricherFactory = glassdoorEnricherFactory;
  }

  public async run(cliOptions: CliOptions): Promise<void> {
    if (!cliOptions.config) {
      throw new Error('Aucun fichier de config fourni.');
    }

    const config = this.configLoader.load(cliOptions.config, cliOptions);
    const nafCodes = config.nafCodes.map(formatNafCodeForApi);
    config.nafCodes = nafCodes;

    if (nafCodes.length === 0) {
      throw new Error('Aucun code NAF trouvé. Vérifiez "nafCodes" dans le fichier de config.');
    }

    const keywords = config.keywords.length > 0 ? config.keywords : [''];
    const combinations = this.buildCombinations(nafCodes, config.postalCodes, keywords);

    this.logSearchPlan(nafCodes, config, keywords, combinations.length);

    config.legalForms = await this.apiClient.validateAndFilterLegalForms(config.legalForms);
    this.logFiltersSummary(config, cliOptions);

    this.csvWriter.writeHeader(config.output, config.columns);

    const websiteEnricher = this.maybeBuildWebsiteEnricher(config);
    const glassdoorEnricher = this.maybeBuildGlassdoorEnricher(config);
    const markdownWriter = this.maybeBuildMarkdownWriter(config);
    if (websiteEnricher) this.searchRunner.setWebsiteEnricher(websiteEnricher);
    if (glassdoorEnricher) this.searchRunner.setGlassdoorEnricher(glassdoorEnricher);
    if (markdownWriter) this.searchRunner.setMarkdownWriter(markdownWriter);
    try {
      await this.runAllCombinations(combinations, config);
    } finally {
      if (websiteEnricher) {
        await websiteEnricher.close();
        this.searchRunner.setWebsiteEnricher(null);
      }
      if (glassdoorEnricher) {
        await glassdoorEnricher.close();
        this.searchRunner.setGlassdoorEnricher(null);
      }
      if (markdownWriter) {
        this.searchRunner.setMarkdownWriter(null);
      }
    }
  }

  // Returns a MarkdownWriter when `generateMarkdown` is enabled, mutating
  // `config.markdownDir` to the resolved path so downstream `SearchRunOptions`
  // pick up the same default. Creates the directory recursively to keep
  // individual file writes from racing on first use.
  private maybeBuildMarkdownWriter(config: SearchConfig): MarkdownWriter | null {
    if (!config.generateMarkdown) return null;
    const resolvedDir = config.markdownDir ?? DEFAULT_MARKDOWN_DIR;
    config.markdownDir = resolvedDir;
    fs.mkdirSync(resolvedDir, { recursive: true });
    console.error(`  Génération Markdown : ${resolvedDir}`);
    return new MarkdownWriter();
  }

  private maybeBuildWebsiteEnricher(config: SearchConfig): IWebsiteEnricher | null {
    if (!config.enrichSiteWeb) return null;
    console.error(
      `  Enrichissement site_web : sources=[${config.websiteSources.join(', ')}] concurrence=${config.websiteConcurrency}`,
    );
    return this.websiteEnricherFactory(
      config.websiteSources,
      config.websiteConcurrency,
      config.checkWebsiteLiveness,
      config.checkWebsiteRedirects,
    );
  }

  private maybeBuildGlassdoorEnricher(config: SearchConfig): IGlassdoorEnricher | null {
    if (!config.enrichGlassdoor) return null;
    console.error('  Enrichissement Glassdoor activé.');
    return this.glassdoorEnricherFactory();
  }

  private buildCombinations(nafCodes: string[], postalCodes: string[], keywords: string[]): SearchCombination[] {
    return nafCodes.flatMap(naf =>
      postalCodes.flatMap(cp =>
        keywords.map(kw => ({ naf, cp, kw })),
      ),
    );
  }

  private logSearchPlan(nafCodes: string[], config: SearchConfig, keywords: string[], totalCombinations: number): void {
    const dimensionParts = [
      `${nafCodes.length} NAF`,
      `${config.postalCodes.length} code(s) postal`,
      config.keywords.length > 0 ? `${keywords.length} mot(s)-clé` : null,
    ].filter(Boolean);
    console.error(`\nMode multi-recherche : ${dimensionParts.join(' × ')} = ${totalCombinations} recherche(s).`);
  }

  private logFiltersSummary(config: SearchConfig, cliOptions: CliOptions): void {
    if (config.legalForms.length > 0) {
      console.error(`  Formes juridiques : ${config.legalForms.join(', ')} (filtre API unique)`);
    }
    if (config.employeeCounts.length > 0) {
      console.error(`  Tranches effectif entreprise : ${config.employeeCounts.join(', ')} (filtre API)`);
    } else if (cliOptions.employeeCounts !== null) {
      console.error('  Tranches effectif entreprise : aucun filtre (override CLI)');
    }
    if (config.employeeCountsEtab.length > 0) {
      console.error(`  Tranches effectif établissement : ${config.employeeCountsEtab.join(', ')} (filtre client)`);
    }
  }

  private async runAllCombinations(combinations: SearchCombination[], config: SearchConfig): Promise<void> {
    const seenSirens = new Set<string>();
    let grandTotal = 0;
    let grandTotalAvailable = 0;

    for (let i = 0; i < combinations.length; i++) {
      const { naf, cp, kw } = combinations[i];
      const kwLabel = kw ? ` kw="${kw}"` : '';
      console.error(`\n[${i + 1}/${combinations.length}] NAF=${naf} CP=${cp}${kwLabel}...`);

      const runOptions = this.buildRunOptions(config, kw);
      try {
        const { fetched, available } = await this.searchRunner.fetchAllPages(
          naf, cp, kw, config.legalForms, config.employeeCounts, runOptions, seenSirens,
        );
        grandTotal += fetched;
        if (available !== null) grandTotalAvailable += available;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`  Avertissement : recherche ignorée — ${message}`);
      }
      if (i < combinations.length - 1) {
        await sleep(config.delay);
      }
    }

    console.error(`\nTerminé : ${grandTotal} récupérée(s) / ${grandTotalAvailable} disponible(s) sur ${combinations.length} recherche(s).`);
  }

  private buildRunOptions(config: SearchConfig, _keyword: string): SearchRunOptions {
    return {
      status: config.status,
      delay: config.delay,
      maxPages: config.maxPages,
      employeeCountsEtab: config.employeeCountsEtab,
      allowedNafCodes: config.nafCodes,
      enrichActiviteDeclaree: config.enrichActiviteDeclaree,
      enrichSiteWeb: config.enrichSiteWeb,
      enrichGlassdoor: config.enrichGlassdoor,
      output: config.output,
      generateMarkdown: config.generateMarkdown,
      markdownDir: config.markdownDir,
      debugJson: config.debugJson,
      columns: config.columns,
    };
  }
}
