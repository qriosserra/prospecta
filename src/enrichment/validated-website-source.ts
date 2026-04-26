import { Company, CompanyContactInfo, IWebsiteSource } from '../types';
import { WebsiteDomainValidator } from './website-domain-validator';

const SITES_WEB_SEPARATOR = '; ';

// Decorator: wraps any IWebsiteSource and prunes dead/aliased domains from sites_web.
// Returns null when no domains survive (signals the WebsiteEnricher to try the next source).
export class ValidatedWebsiteSource implements IWebsiteSource {
  public readonly name: string;
  private readonly inner: IWebsiteSource;
  private readonly validator: WebsiteDomainValidator;

  constructor(inner: IWebsiteSource, validator: WebsiteDomainValidator) {
    this.inner = inner;
    this.validator = validator;
    this.name = inner.name;
  }

  public async fetchWebsite(company: Company): Promise<CompanyContactInfo | null> {
    const result = await this.inner.fetchWebsite(company);
    if (!result || !result.sites_web) return result;

    const domains = result.sites_web.split(SITES_WEB_SEPARATOR).filter(Boolean);
    const surviving = await this.validator.filterDomains(domains);

    if (surviving.length === 0) return { ...result, sites_web: null };
    return { ...result, sites_web: surviving.join(SITES_WEB_SEPARATOR) };
  }

  public async close(): Promise<void> {
    await this.inner.close?.();
  }
}
