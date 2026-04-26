import * as cheerio from 'cheerio';
import { IHttpClient, IWebsiteSearcher } from '../types';
import { sleep } from '../utils/sleep';
import {
  COMPANY_NAME_STOP_WORDS,
  DIRECTORY_DOMAINS,
  DUCKDUCKGO_BACKOFF_MS,
  DUCKDUCKGO_DELAY_MS,
  DUCKDUCKGO_LITE_URL,
  DUCKDUCKGO_REGION,
  DUCKDUCKGO_TIMEOUT_MS,
} from '../constants';

const DUCKDUCKGO_RATE_LIMIT_STATUSES: readonly number[] = [403, 429];
const DUCKDUCKGO_MAX_RETRIES_ON_RATE_LIMIT = 1;

interface SearchOutcome {
  domain: string | null;
  rateLimited: boolean;
}

// Performs a DuckDuckGo Lite search to discover a company's website.
// Calls are serialized via a Promise-chained mutex and each lock holder sleeps
// DUCKDUCKGO_DELAY_MS (or DUCKDUCKGO_BACKOFF_MS after a 403/429) AFTER its
// HTTP response before releasing. This mirrors the original sequential
// scraper.js behaviour — which DuckDuckGo Lite tolerated — even when
// `websiteConcurrency` > 1 (Pappers still runs in parallel since the mutex
// is local to this class).
export class WebsiteSearcher implements IWebsiteSearcher {
  private readonly httpClient: IHttpClient;
  private requestMutex: Promise<void> = Promise.resolve();
  private loggingRateLimit: boolean = false;

  constructor(httpClient: IHttpClient) {
    this.httpClient = httpClient;
  }

  public async searchCompanyWebsite(nom: string, adresse: string, domaine: string): Promise<string | null> {
    const previous = this.requestMutex;
    let release!: () => void;
    this.requestMutex = new Promise<void>(resolve => { release = resolve; });
    let cooldownMs = DUCKDUCKGO_DELAY_MS;
    try {
      await previous;
      const outcome = await this.searchWithRetry(nom, adresse, domaine, DUCKDUCKGO_MAX_RETRIES_ON_RATE_LIMIT);
      if (outcome.rateLimited) cooldownMs = DUCKDUCKGO_BACKOFF_MS;
      return outcome.domain;
    } finally {
      setTimeout(release, cooldownMs);
    }
  }

  private async searchWithRetry(
    nom: string,
    adresse: string,
    domaine: string,
    retriesLeft: number,
  ): Promise<SearchOutcome> {
    const query = this.buildSearchQuery(nom, adresse, domaine);
    console.error(`  DuckDuckGo : recherche "${query}" (${DUCKDUCKGO_REGION})`);
    try {
      const body = `q=${encodeURIComponent(query)}&kl=${encodeURIComponent(DUCKDUCKGO_REGION)}`;
      const html = await this.httpClient.postForm(
        DUCKDUCKGO_LITE_URL,
        body,
        DUCKDUCKGO_TIMEOUT_MS,
      );
      return { domain: this.extractFirstMatchingDomain(html, nom), rateLimited: false };
    } catch (error) {
      if (this.isRateLimited(error)) {
        this.logRateLimitOnce();
        if (retriesLeft > 0) {
          await sleep(DUCKDUCKGO_BACKOFF_MS);
          return this.searchWithRetry(nom, adresse, domaine, retriesLeft - 1);
        }
        return { domain: null, rateLimited: true };
      }
      const message = error instanceof Error ? error.message : String(error);
      console.error(`  Avertissement DuckDuckGo : ${message}`);
      return { domain: null, rateLimited: false };
    }
  }

  private isRateLimited(error: unknown): boolean {
    const status = (error as { response?: { status?: number } })?.response?.status;
    return typeof status === 'number' && DUCKDUCKGO_RATE_LIMIT_STATUSES.includes(status);
  }

  // Emits the rate-limit warning once per backoff window. Several concurrent
  // callers can observe a 403 back-to-back; without this guard each would log
  // the same warning.
  private logRateLimitOnce(): void {
    if (this.loggingRateLimit) return;
    this.loggingRateLimit = true;
    setTimeout(() => { this.loggingRateLimit = false; }, DUCKDUCKGO_BACKOFF_MS);
    const seconds = Math.round(DUCKDUCKGO_BACKOFF_MS / 1000);
    console.error(`  Avertissement DuckDuckGo : rate-limit (HTTP 403/429), pause ${seconds}s avant retry.`);
  }

  // We search by company name only. Adding the city or the NAF description
  // matches verbatim the contents of business-directory pages (societe.com,
  // pappers.fr, kompass, pagesjaunes…), which all list those exact terms.
  // DuckDuckGo then ranks the directories above the company's actual site.
  // Keeping only the name lets the real site surface at #1 (confirmed on
  // LEARNY BOX, VITRINEMEDIA DIGITAL SERVICES, PLAYDIGIOUS, …).
  private buildSearchQuery(nom: string, _adresse: string, _domaine: string): string {
    return nom;
  }

  private extractFirstMatchingDomain(html: string, nom: string): string | null {
    const $ = cheerio.load(html);
    let found: string | null = null;
    $('a[href]').each((_index, element) => {
      if (found) return;
      const href = $(element).attr('href');
      if (!href || !href.startsWith('http') || this.isDirectoryUrl(href)) return;
      const domain = this.extractDomainFromUrl(href);
      if (domain && this.matchesCompanyName(domain, nom)) {
        found = domain;
      }
    });
    return found;
  }

  private isDirectoryUrl(url: string): boolean {
    return DIRECTORY_DOMAINS.some(directory => url.includes(directory));
  }

  private extractDomainFromUrl(url: string): string | null {
    try {
      return new URL(url).hostname.replace(/^www\./, '');
    } catch (_error) {
      return null;
    }
  }

  private matchesCompanyName(domain: string, nom: string): boolean {
    const tokens = nom.toUpperCase()
      .split(/[\s\-_().\/&+]+/)
      .filter(token => token.length > 2 && !COMPANY_NAME_STOP_WORDS.has(token));
    const domainRoot = domain.toUpperCase().replace(/\.[A-Z]+$/, '').replace(/\.[A-Z]+$/, '');
    return tokens.some(token => domainRoot.includes(token));
  }
}
