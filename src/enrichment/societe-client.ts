import * as cheerio from 'cheerio';
import {
  Company,
  IActiviteEnricher,
  IHttpClient,
} from '../types';
import {
  SOCIETE_COM_BASE_URL,
  SOCIETE_COM_DELAY_MS,
  SOCIETE_COM_TIMEOUT_MS,
} from '../constants';
import { sleep } from '../utils/sleep';

// Scrapes societe.com for the "activité déclarée" field of a company.
export class SocieteClient implements IActiviteEnricher {
  private readonly httpClient: IHttpClient;

  constructor(httpClient: IHttpClient) {
    this.httpClient = httpClient;
  }

  public async fetchActiviteDeclaree(nom: string, siren: string): Promise<string> {
    const slug = this.buildSocieteComSlug(nom);
    return this.fetchActiviteDeclareeFromUrl(`${SOCIETE_COM_BASE_URL}/${slug}-${siren}.html`);
  }

  public async fetchActiviteDeclareeFromUrl(url: string): Promise<string> {
    try {
      const html = await this.httpClient.getHtml(url, SOCIETE_COM_TIMEOUT_MS, 'latin1');
      return this.extractActiviteDeclareeFromHtml(html);
    } catch (_error) {
      return '';
    }
  }

  // Iteratively enriches companies with delays between requests.
  public async enrichCompaniesWithActiviteDeclaree(companies: Company[]): Promise<void> {
    for (let i = 0; i < companies.length; i++) {
      const company = companies[i];
      company.activite_declaree = await this.fetchActiviteDeclaree(
        company.nom_raison_sociale || company.nom,
        company.siren,
      );
      if (i < companies.length - 1) {
        await sleep(SOCIETE_COM_DELAY_MS);
      }
    }
  }

  private extractActiviteDeclareeFromHtml(html: string): string {
    const $ = cheerio.load(html);
    let activite: string | null = null;
    $('dt').each((_index, dt) => {
      if (activite !== null) return;
      if (/activit.*d.clar/i.test($(dt).text())) {
        activite = $(dt)
          .next('dd')
          .clone()
          .find('template, button')
          .remove()
          .end()
          .text()
          .trim()
          .replace(/\s+/g, ' ');
      }
    });
    return activite ?? '';
  }

  private buildSocieteComSlug(nom: string): string {
    return nom
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-');
  }
}
