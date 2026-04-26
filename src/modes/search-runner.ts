import * as fs from 'fs';
import { ApiClient } from '../api/api-client';
import { ResponseParser } from '../api/response-parser';
import { CsvWriter } from '../csv/csv-writer';
import { SocieteClient } from '../enrichment/societe-client';
import { MarkdownWriter } from '../markdown/markdown-writer';
import { sleep } from '../utils/sleep';
import {
  Company,
  FetchPagesResult,
  IGlassdoorEnricher,
  IWebsiteEnricher,
  SearchRunOptions,
} from '../types';

// Drives the per-search pagination loop, deduplication, and CSV output.
// When `enrichSiteWeb` is enabled and a `WebsiteEnricher` is provided, the
// enrichment of page N runs concurrently with the API fetch of page N+1.
export class SearchRunner {
  private readonly apiClient: ApiClient;
  private readonly responseParser: ResponseParser;
  private readonly csvWriter: CsvWriter;
  private readonly societeClient: SocieteClient;
  private websiteEnricher: IWebsiteEnricher | null = null;
  private glassdoorEnricher: IGlassdoorEnricher | null = null;
  private markdownWriter: MarkdownWriter | null = null;

  constructor(
    apiClient: ApiClient,
    responseParser: ResponseParser,
    csvWriter: CsvWriter,
    societeClient: SocieteClient,
  ) {
    this.apiClient = apiClient;
    this.responseParser = responseParser;
    this.csvWriter = csvWriter;
    this.societeClient = societeClient;
  }

  // Sets (or clears) the website enricher used between page fetches.
  // ConfigMode swaps this in after loading its JSON config; single-search mode
  // wires it once at startup.
  public setWebsiteEnricher(enricher: IWebsiteEnricher | null): void {
    this.websiteEnricher = enricher;
  }

  // Same lifecycle as `setWebsiteEnricher`, for the optional Glassdoor enricher.
  public setGlassdoorEnricher(enricher: IGlassdoorEnricher | null): void {
    this.glassdoorEnricher = enricher;
  }

  // Same lifecycle as `setWebsiteEnricher`. When set, each enriched company is
  // also persisted as an individual Markdown file in `options.markdownDir`.
  public setMarkdownWriter(writer: MarkdownWriter | null): void {
    this.markdownWriter = writer;
  }

  public async fetchAllPages(
    nafCode: string,
    postalCode: string,
    keyword: string,
    legalForms: string[],
    employeeCounts: string[],
    options: SearchRunOptions,
    seenSirens?: Set<string>,
  ): Promise<FetchPagesResult> {
    let page = 1;
    let totalPages = 1;
    let totalResults: number | null = null;
    let fetched = 0;
    let pendingBatch: Promise<void> = Promise.resolve();

    do {
      console.error(`  Page ${page}...`);
      const responseData = await this.apiClient.fetchPage(
        nafCode, postalCode, keyword, legalForms, employeeCounts, options.status, page,
      );

      if (page === 1) {
        totalPages = responseData.total_pages ?? 1;
        totalResults = responseData.total_results ?? null;

        this.maybeWriteDebugJson(responseData, options.debugJson);
        this.logFirstPageSummary(totalPages, totalResults);
      }

      const companies = this.responseParser.parseCompanies(
        responseData, options.employeeCountsEtab, options.allowedNafCodes,
      );
      if (options.enrichActiviteDeclaree) {
        await this.societeClient.enrichCompaniesWithActiviteDeclaree(companies);
      }

      const newCompanies = this.csvWriter.filterUniqueBySiren(companies, seenSirens);
      fetched += newCompanies.length;

      // Wait for the previous page's enrichment+write to finish before starting
      // this one (preserves CSV order and bounds the in-flight memory).
      await pendingBatch;
      pendingBatch = this.enrichAndWriteBatch(newCompanies, options);

      page++;
      if (page <= totalPages && page <= options.maxPages) {
        await sleep(options.delay);
      }
    } while (page <= totalPages && page <= options.maxPages);

    await pendingBatch;
    return { fetched, available: totalResults };
  }

  private async enrichAndWriteBatch(companies: Company[], options: SearchRunOptions): Promise<void> {
    if (options.enrichSiteWeb && this.websiteEnricher) {
      await this.websiteEnricher.enrichBatch(companies);
    }
    if (options.enrichGlassdoor && this.glassdoorEnricher) {
      await this.glassdoorEnricher.enrichBatch(companies);
    }
    this.maybeWriteMarkdownFiles(companies, options);
    const rows = companies.map(company => this.csvWriter.buildCompanyRow(company, options.columns));
    this.csvWriter.appendRows(options.output, rows);
  }

  private maybeWriteMarkdownFiles(companies: Company[], options: SearchRunOptions): void {
    if (this.markdownWriter === null || options.markdownDir === null) return;
    for (const company of companies) {
      const filePath = this.markdownWriter.writeCompany(company, options.markdownDir);
      if (filePath !== null) company.markdown_url = filePath;
    }
  }

  private maybeWriteDebugJson(responseData: unknown, debugJsonPath: string | null): void {
    if (!debugJsonPath) return;
    fs.writeFileSync(debugJsonPath, JSON.stringify(responseData, null, 2), 'utf8');
    console.error(`  [debug] JSON brut écrit dans : ${debugJsonPath}`);
  }

  private logFirstPageSummary(totalPages: number, totalResults: number | null): void {
    const availableLabel = totalResults !== null ? ` / ${totalResults} disponible(s)` : '';
    console.error(`  → ${totalPages} page(s) disponible(s)${availableLabel}`);
  }
}
