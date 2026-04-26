import { IHttpClient } from '../types';
import { WEBSITE_CHECK_TIMEOUT_MS } from '../constants';

// Per-domain check result: liveness flag and redirect destination (if any).
interface DomainCheckResult {
  isAlive: boolean;
  redirectsTo: string | null;
}

// Validates a list of domains for a single company: probes liveness and detects
// intra-list redirects. Both checks are opt-in via constructor flags.
export class WebsiteDomainValidator {
  private readonly httpClient: IHttpClient;
  private readonly checkLiveness: boolean;
  private readonly checkRedirects: boolean;
  private readonly timeoutMs: number;

  constructor(
    httpClient: IHttpClient,
    checkLiveness: boolean,
    checkRedirects: boolean,
    timeoutMs: number = WEBSITE_CHECK_TIMEOUT_MS,
  ) {
    this.httpClient = httpClient;
    this.checkLiveness = checkLiveness;
    this.checkRedirects = checkRedirects;
    this.timeoutMs = timeoutMs;
  }

  // Returns the subset of domains that survive liveness and redirect filters.
  // Probes run in parallel; callers are responsible for outer concurrency limits.
  public async filterDomains(domains: string[]): Promise<string[]> {
    const results = await Promise.all(domains.map(domain => this.checkDomain(domain)));
    let surviving = domains.map((domain, index) => ({ domain, result: results[index] }));

    if (this.checkLiveness) {
      surviving = surviving.filter(({ result }) => result.isAlive);
    }

    if (this.checkRedirects) {
      const survivingNormalized = new Set(surviving.map(({ domain }) => this.normalizeDomain(domain)));
      surviving = surviving.filter(({ result }) => {
        if (!result.redirectsTo) return true;
        return !survivingNormalized.has(this.normalizeDomain(result.redirectsTo));
      });
    }

    return surviving.map(({ domain }) => domain);
  }

  // Probes https:// then http://; returns the first scheme that responds.
  // A network/timeout error on both schemes means the domain is dead.
  private async checkDomain(domain: string): Promise<DomainCheckResult> {
    for (const scheme of ['https', 'http']) {
      const url = `${scheme}://${domain}`;
      try {
        const { status, location } = await this.httpClient.checkUrl(url, this.timeoutMs);
        const isRedirect = status >= 300 && status < 400;
        const redirectsTo = isRedirect ? this.extractDomain(location) : null;
        return { isAlive: true, redirectsTo };
      } catch {
        // Network/timeout error on this scheme; try the next one.
      }
    }
    return { isAlive: false, redirectsTo: null };
  }

  // Extracts the bare hostname from a Location header value, stripping www.
  private extractDomain(location: string | null): string | null {
    if (!location) return null;
    try {
      return new URL(location).hostname.replace(/^www\./, '');
    } catch {
      return null;
    }
  }

  // Strips www. for case-insensitive domain comparison.
  private normalizeDomain(domain: string): string {
    return domain.toLowerCase().replace(/^www\./, '');
  }
}
