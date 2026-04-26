import 'dotenv/config';
import * as fs from 'fs';
import { ArgsParser } from './cli/args-parser';
import { ConfigLoader } from './config/config-loader';
import { HttpClient, ApiClient } from './api/api-client';
import { ResponseParser, formatNafCodeForApi } from './api/response-parser';
import { CsvReader } from './csv/csv-reader';
import { CsvWriter } from './csv/csv-writer';
import { MarkdownWriter } from './markdown/markdown-writer';
import { SocieteClient } from './enrichment/societe-client';
import { WebsiteSearcher } from './enrichment/website-searcher';
import { PappersScraper } from './enrichment/pappers-scraper';
import {
  DuckDuckGoWebsiteSource,
  DUCKDUCKGO_SOURCE_NAME,
} from './enrichment/duckduckgo-website-source';
import {
  PappersWebsiteSource,
  PAPPERS_SOURCE_NAME,
} from './enrichment/pappers-website-source';
import { WebsiteDomainValidator } from './enrichment/website-domain-validator';
import { ValidatedWebsiteSource } from './enrichment/validated-website-source';
import { WebsiteEnricher } from './enrichment/website-enricher';
import { GlassdoorScraper } from './enrichment/glassdoor-scraper';
import { GlassdoorEnricher } from './enrichment/glassdoor-enricher';
import { SearchRunner } from './modes/search-runner';
import {
  ConfigMode,
  GlassdoorEnricherFactory,
  WebsiteEnricherFactory,
} from './modes/config-mode';
import { EnrichMode } from './modes/enrich-mode';
import { EnrichWebsiteMode } from './modes/enrich-website-mode';
import { EnrichGlassdoorMode } from './modes/enrich-glassdoor-mode';
import { DEFAULT_COLUMN_CONFIG, resolveEnabledColumns } from './config/config-loader';
import {
  CliOptions,
  IGlassdoorEnricher,
  IWebsiteEnricher,
  IWebsiteSource,
  SearchRunOptions,
} from './types';
import {
  DEFAULT_DELAY_MS,
  DEFAULT_GLASSDOOR_CONCURRENCY,
  DEFAULT_MARKDOWN_DIR,
  DEFAULT_WEBSITE_CONCURRENCY,
  DEFAULT_WEBSITE_SOURCES,
  STATUS_GOUV_CODE_MAP,
  SUPPORTED_WEBSITE_SOURCES,
  WEBSITE_CHECK_TIMEOUT_MS,
} from './constants';

// Wires up all dependencies and dispatches to the appropriate mode.
async function main(): Promise<void> {
  const argsParser = new ArgsParser(process.argv.slice(2));

  if (argsParser.wantsHelp()) {
    ArgsParser.printUsage();
    process.exit(0);
  }

  const cliOptions = argsParser.parse();
  const dependencies = buildDependencies();

  if (cliOptions.enrichCsvPath) {
    await dependencies.enrichMode.run(cliOptions.enrichCsvPath);
    return;
  }

  if (cliOptions.enrichWebsiteCsvPath) {
    await runEnrichWebsiteMode(cliOptions, dependencies);
    return;
  }

  if (cliOptions.enrichGlassdoorCsvPath) {
    await runEnrichGlassdoorMode(cliOptions, dependencies);
    return;
  }

  if (cliOptions.config) {
    await dependencies.configMode.run(cliOptions);
    return;
  }

  if (!argsParser.hasEnoughPositionalArgs()) {
    ArgsParser.printUsage();
    process.exit(1);
  }

  await runSingleSearch(argsParser, cliOptions, dependencies);
}

interface Dependencies {
  apiClient: ApiClient;
  responseParser: ResponseParser;
  csvReader: CsvReader;
  csvWriter: CsvWriter;
  societeClient: SocieteClient;
  searchRunner: SearchRunner;
  configMode: ConfigMode;
  enrichMode: EnrichMode;
  websiteEnricherFactory: WebsiteEnricherFactory;
  glassdoorEnricherFactory: GlassdoorEnricherFactory;
}

function buildDependencies(): Dependencies {
  const httpClient = new HttpClient();
  const apiClient = new ApiClient(httpClient);
  const responseParser = new ResponseParser();
  const csvReader = new CsvReader();
  const csvWriter = new CsvWriter();
  const societeClient = new SocieteClient(httpClient);
  const websiteSearcher = new WebsiteSearcher(httpClient);
  const pappersScraper = new PappersScraper();
  const websiteEnricherFactory: WebsiteEnricherFactory = (sources, concurrency, checkLiveness = false, checkRedirects = false) => {
    const validator = new WebsiteDomainValidator(httpClient, checkLiveness, checkRedirects, WEBSITE_CHECK_TIMEOUT_MS);
    const wrapWithValidator = checkLiveness || checkRedirects;
    return new WebsiteEnricher(
      sources.map(name => buildWebsiteSource(name, websiteSearcher, pappersScraper, validator, wrapWithValidator)),
      concurrency,
    );
  };
  // Glassdoor scraper instances are short-lived (built per run, closed after)
  // so the factory always returns a fresh enricher backed by a fresh scraper.
  const glassdoorEnricherFactory: GlassdoorEnricherFactory = () =>
    new GlassdoorEnricher(new GlassdoorScraper(), DEFAULT_GLASSDOOR_CONCURRENCY);
  const searchRunner = new SearchRunner(
    apiClient,
    responseParser,
    csvWriter,
    societeClient,
  );
  const configLoader = new ConfigLoader();
  const configMode = new ConfigMode(
    configLoader,
    apiClient,
    csvWriter,
    searchRunner,
    websiteEnricherFactory,
    glassdoorEnricherFactory,
  );
  const enrichMode = new EnrichMode(csvReader, csvWriter, societeClient);

  return {
    apiClient,
    responseParser,
    csvReader,
    csvWriter,
    societeClient,
    searchRunner,
    configMode,
    enrichMode,
    websiteEnricherFactory,
    glassdoorEnricherFactory,
  };
}

function buildWebsiteSource(
  name: string,
  websiteSearcher: WebsiteSearcher,
  pappersScraper: PappersScraper,
  validator: WebsiteDomainValidator,
  wrapWithValidator: boolean,
): IWebsiteSource {
  switch (name) {
    case PAPPERS_SOURCE_NAME: {
      const source = new PappersWebsiteSource(pappersScraper);
      return wrapWithValidator ? new ValidatedWebsiteSource(source, validator) : source;
    }
    case DUCKDUCKGO_SOURCE_NAME:
      return new DuckDuckGoWebsiteSource(websiteSearcher);
    default:
      throw new Error(
        `Source site_web inconnue : ${name}. Sources supportées : ${SUPPORTED_WEBSITE_SOURCES.join(', ')}.`,
      );
  }
}

function resolveWebsiteSourceNames(cliOptions: CliOptions): string[] {
  if (!cliOptions.websiteSources || cliOptions.websiteSources.length === 0) {
    return [...DEFAULT_WEBSITE_SOURCES];
  }
  const unsupported = cliOptions.websiteSources.filter(
    name => !SUPPORTED_WEBSITE_SOURCES.includes(name),
  );
  if (unsupported.length > 0) {
    throw new Error(
      `Source(s) site_web inconnue(s) : ${unsupported.join(', ')}. ` +
      `Sources supportées : ${SUPPORTED_WEBSITE_SOURCES.join(', ')}.`,
    );
  }
  return cliOptions.websiteSources;
}

function maybeBuildInlineEnricher(
  cliOptions: CliOptions,
  dependencies: Dependencies,
): IWebsiteEnricher | null {
  if (!cliOptions.enrichSiteWeb) return null;
  const sources = resolveWebsiteSourceNames(cliOptions);
  const concurrency = cliOptions.websiteConcurrency ?? DEFAULT_WEBSITE_CONCURRENCY;
  console.error(
    `  Enrichissement site_web : sources=[${sources.join(', ')}] concurrence=${concurrency}`,
  );
  return dependencies.websiteEnricherFactory(sources, concurrency);
}

async function runEnrichWebsiteMode(
  cliOptions: CliOptions,
  dependencies: Dependencies,
): Promise<void> {
  const sources = resolveWebsiteSourceNames(cliOptions);
  const concurrency = cliOptions.websiteConcurrency ?? DEFAULT_WEBSITE_CONCURRENCY;
  console.error(
    `  Enrichissement site_web : sources=[${sources.join(', ')}] concurrence=${concurrency}`,
  );
  const enricher = dependencies.websiteEnricherFactory(sources, concurrency);
  const enrichWebsiteMode = new EnrichWebsiteMode(
    dependencies.csvReader,
    dependencies.csvWriter,
    enricher,
  );
  await enrichWebsiteMode.run(cliOptions.enrichWebsiteCsvPath!);
}

async function runEnrichGlassdoorMode(
  cliOptions: CliOptions,
  dependencies: Dependencies,
): Promise<void> {
  console.error('  Enrichissement Glassdoor (2e passe) activé.');
  const enricher = dependencies.glassdoorEnricherFactory();
  const enrichGlassdoorMode = new EnrichGlassdoorMode(
    dependencies.csvReader,
    dependencies.csvWriter,
    enricher,
  );
  await enrichGlassdoorMode.run(cliOptions.enrichGlassdoorCsvPath!);
}

function maybeBuildInlineGlassdoorEnricher(
  cliOptions: CliOptions,
  dependencies: Dependencies,
): IGlassdoorEnricher | null {
  if (!cliOptions.enrichGlassdoor) return null;
  console.error('  Enrichissement Glassdoor activé.');
  return dependencies.glassdoorEnricherFactory();
}

async function runSingleSearch(
  argsParser: ArgsParser,
  cliOptions: CliOptions,
  dependencies: Dependencies,
): Promise<void> {
  const nafCode = formatNafCodeForApi(argsParser.getPositional(0) ?? '');
  const postalCode = argsParser.getPositional(1) ?? '';
  const status = resolveStatusCode(cliOptions.status ?? '');
  const delay = cliOptions.delay ?? DEFAULT_DELAY_MS;
  const columns = resolveEnabledColumns(DEFAULT_COLUMN_CONFIG);

  const runOptions: SearchRunOptions = {
    status,
    delay,
    maxPages: cliOptions.maxPages,
    employeeCountsEtab: cliOptions.employeeCountsEtab ?? [],
    allowedNafCodes: nafCode ? [nafCode] : [],
    enrichActiviteDeclaree: cliOptions.enrichActiviteDeclaree,
    enrichSiteWeb: cliOptions.enrichSiteWeb,
    enrichGlassdoor: cliOptions.enrichGlassdoor,
    output: cliOptions.output,
    generateMarkdown: cliOptions.generateMarkdown,
    markdownDir: cliOptions.markdownDir,
    debugJson: cliOptions.debugJson,
    columns,
  };

  console.error(`Scraping API gouv.fr : NAF=${nafCode}, CP=${postalCode}, statut="${status !== '' ? status : 'tous'}"`);

  dependencies.csvWriter.writeHeader(runOptions.output, runOptions.columns);

  const websiteEnricher = maybeBuildInlineEnricher(cliOptions, dependencies);
  const glassdoorEnricher = maybeBuildInlineGlassdoorEnricher(cliOptions, dependencies);
  const markdownWriter = maybeBuildInlineMarkdownWriter(cliOptions, runOptions);
  if (websiteEnricher) dependencies.searchRunner.setWebsiteEnricher(websiteEnricher);
  if (glassdoorEnricher) dependencies.searchRunner.setGlassdoorEnricher(glassdoorEnricher);
  if (markdownWriter) dependencies.searchRunner.setMarkdownWriter(markdownWriter);
  try {
    const { fetched, available } = await dependencies.searchRunner.fetchAllPages(
      nafCode,
      postalCode,
      '',
      [],
      cliOptions.employeeCounts ?? [],
      runOptions,
    );
    printSummary(fetched, available);
  } finally {
    if (websiteEnricher) {
      await websiteEnricher.close();
      dependencies.searchRunner.setWebsiteEnricher(null);
    }
    if (glassdoorEnricher) {
      await glassdoorEnricher.close();
      dependencies.searchRunner.setGlassdoorEnricher(null);
    }
    if (markdownWriter) {
      dependencies.searchRunner.setMarkdownWriter(null);
    }
  }
}

// Builds a MarkdownWriter when `--markdown` (or `--markdown-dir`) is set,
// mutating `runOptions.markdownDir` to the resolved path so downstream batch
// writes use the same default. The directory is created recursively to keep
// individual file writes from racing on first use.
function maybeBuildInlineMarkdownWriter(
  cliOptions: CliOptions,
  runOptions: SearchRunOptions,
): MarkdownWriter | null {
  if (!cliOptions.generateMarkdown) return null;
  const resolvedDir = cliOptions.markdownDir ?? DEFAULT_MARKDOWN_DIR;
  runOptions.markdownDir = resolvedDir;
  fs.mkdirSync(resolvedDir, { recursive: true });
  console.error(`  Génération Markdown : ${resolvedDir}`);
  return new MarkdownWriter();
}

function resolveStatusCode(status: string): string {
  if (!status) return '';
  return STATUS_GOUV_CODE_MAP[status.toLowerCase()] ?? status.toUpperCase();
}

function printSummary(count: number, available: number | null): void {
  const availableLabel = available !== null && available !== undefined ? ` (${available} disponible(s))` : '';
  console.error(`\nTerminé : ${count} entreprise(s) récupérée(s)${availableLabel}.`);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error('Erreur fatale :', message);
  process.exit(1);
});
