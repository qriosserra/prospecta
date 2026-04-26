import { Company, CompanyContactInfo, IPappersScraper, IWebsiteSource } from '../types';

export const PAPPERS_SOURCE_NAME = 'pappers';

// Wraps the Pappers Playwright scraper as an IWebsiteSource.
export class PappersWebsiteSource implements IWebsiteSource {
  public readonly name: string = PAPPERS_SOURCE_NAME;
  private readonly scraper: IPappersScraper;

  constructor(scraper: IPappersScraper) {
    this.scraper = scraper;
  }

  public async fetchWebsite(company: Company): Promise<CompanyContactInfo | null> {
    if (!company.siren) return null;
    const displayName = company.nom_raison_sociale || company.nom;
    return this.scraper.fetchWebsite(displayName, company.siren);
  }

  public async close(): Promise<void> {
    await this.scraper.close();
  }
}
