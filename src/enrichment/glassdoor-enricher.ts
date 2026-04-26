import { Company, GlassdoorInfo, IGlassdoorEnricher, IGlassdoorScraper } from '../types';
import { runWithConcurrency } from '../utils/concurrency-pool';

const GLASSDOOR_URL_ALREADY_PRESENT = (company: Company): boolean =>
  Boolean(company.glassdoor_url && company.glassdoor_url.trim());

// Applies a single GlassdoorScraper across a batch of companies with a
// configurable concurrency. Mutates each company in place with the rating,
// review count, and Glassdoor URL when found. Companies that already have
// `glassdoor_url` populated are skipped to keep the enrichment idempotent.
export class GlassdoorEnricher implements IGlassdoorEnricher {
  private readonly scraper: IGlassdoorScraper;
  private readonly concurrency: number;

  constructor(scraper: IGlassdoorScraper, concurrency: number) {
    this.scraper = scraper;
    this.concurrency = concurrency;
  }

  public async enrichBatch(companies: Company[]): Promise<void> {
    const targets = companies.filter(company => !GLASSDOOR_URL_ALREADY_PRESENT(company));
    if (targets.length === 0) return;
    await runWithConcurrency(targets, this.concurrency, async company => {
      await this.enrichSingleCompany(company);
    });
  }

  public async close(): Promise<void> {
    await this.scraper.close().catch(() => undefined);
  }

  private async enrichSingleCompany(company: Company): Promise<void> {
    const displayName = company.nom_raison_sociale || company.nom;
    if (!displayName) return;
    const info = await this.tryFetchInfo(displayName);
    if (!info) {
      console.error(`  ${displayName} → ∅ (glassdoor)`);
      return;
    }
    this.applyGlassdoorInfo(company, info);
    const ratingLabel = info.rating || '∅';
    const reviewsLabel = info.reviews_count || '∅';
    console.error(`  ${displayName} → ${ratingLabel} (${reviewsLabel} avis) (glassdoor)`);
  }

  private async tryFetchInfo(nom: string): Promise<GlassdoorInfo | null> {
    try {
      return await this.scraper.fetchGlassdoorInfo(nom);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`  Avertissement glassdoor : ${message}`);
      return null;
    }
  }

  private applyGlassdoorInfo(company: Company, info: GlassdoorInfo): void {
    company.glassdoor_url = info.url;
    company.glassdoor_rating = info.rating;
    company.glassdoor_reviews_count = info.reviews_count;
  }
}
