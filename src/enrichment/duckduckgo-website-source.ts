import { Company, CompanyContactInfo, IWebsiteSearcher, IWebsiteSource } from '../types';

export const DUCKDUCKGO_SOURCE_NAME = 'duckduckgo';

// Wraps the DuckDuckGo Lite searcher as an IWebsiteSource.
// DuckDuckGo can only resolve a website domain, so all other contact fields
// are returned as null.
export class DuckDuckGoWebsiteSource implements IWebsiteSource {
  public readonly name: string = DUCKDUCKGO_SOURCE_NAME;
  private readonly searcher: IWebsiteSearcher;

  constructor(searcher: IWebsiteSearcher) {
    this.searcher = searcher;
  }

  public async fetchWebsite(company: Company): Promise<CompanyContactInfo | null> {
    const displayName = company.nom_raison_sociale || company.nom;
    const domain = await this.searcher.searchCompanyWebsite(
      displayName,
      company.adresse_etablissement,
      company.description_naf_entreprise,
    );
    if (!domain) return null;
    return {
      sites_web: domain,
      telephone: null,
      email: null,
      linkedin_url: null,
      facebook_url: null,
      x_url: null,
    };
  }
}
