import { Company, CompanyContactInfo, IWebsiteEnricher, IWebsiteSource } from '../types';
import { runWithConcurrency } from '../utils/concurrency-pool';

const SITES_WEB_ALREADY_PRESENT = (company: Company): boolean =>
  Boolean(company.sites_web && company.sites_web.trim());

// Tries each configured source in order until one returns contact info.
// Mutates `company` in place with every non-null field returned, then stops.
export class WebsiteEnricher implements IWebsiteEnricher {
  private readonly sources: readonly IWebsiteSource[];
  private readonly concurrency: number;

  constructor(sources: readonly IWebsiteSource[], concurrency: number) {
    this.sources = sources;
    this.concurrency = concurrency;
  }

  public async enrichBatch(companies: Company[]): Promise<void> {
    const targets = companies.filter(company => !SITES_WEB_ALREADY_PRESENT(company));
    if (targets.length === 0 || this.sources.length === 0) return;
    await runWithConcurrency(targets, this.concurrency, async company => {
      await this.enrichSingleCompany(company);
    });
  }

  public async close(): Promise<void> {
    for (const source of this.sources) {
      if (source.close) {
        await source.close().catch(() => undefined);
      }
    }
  }

  private async enrichSingleCompany(company: Company): Promise<void> {
    const attemptedSourceNames: string[] = [];
    for (const source of this.sources) {
      attemptedSourceNames.push(source.name);
      const contactInfo = await this.tryFetchFromSource(source, company);
      if (contactInfo) {
        this.applyContactInfo(company, contactInfo);
        const displayName = company.nom_raison_sociale || company.nom;
        const sitesLabel = contactInfo.sites_web ?? '∅';
        console.error(`  ${displayName} → ${sitesLabel} (${source.name})`);
        return;
      }
    }
    if (attemptedSourceNames.length > 0) {
      const displayName = company.nom_raison_sociale || company.nom;
      console.error(`  ${displayName} → ∅ (${attemptedSourceNames.join(', ')})`);
    }
  }

  // Copies every non-null field from `contactInfo` onto `company`. Null fields
  // are left untouched so an earlier-source value is never overwritten.
  private applyContactInfo(company: Company, contactInfo: CompanyContactInfo): void {
    if (contactInfo.sites_web !== null) company.sites_web = contactInfo.sites_web;
    if (contactInfo.telephone !== null) company.telephone = contactInfo.telephone;
    if (contactInfo.email !== null) company.email = contactInfo.email;
    if (contactInfo.linkedin_url !== null) company.linkedin_url = contactInfo.linkedin_url;
    if (contactInfo.facebook_url !== null) company.facebook_url = contactInfo.facebook_url;
    if (contactInfo.x_url !== null) company.x_url = contactInfo.x_url;
  }

  private async tryFetchFromSource(
    source: IWebsiteSource,
    company: Company,
  ): Promise<CompanyContactInfo | null> {
    try {
      return await source.fetchWebsite(company);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`  Avertissement ${source.name} : ${message}`);
      return null;
    }
  }
}
