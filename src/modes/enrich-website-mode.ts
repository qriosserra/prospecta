import * as fs from 'fs';
import { CsvReader } from '../csv/csv-reader';
import { CsvWriter } from '../csv/csv-writer';
import { Company, IWebsiteEnricher } from '../types';

const COLUMN_SITES_WEB = 'sites_web';
const SITES_WEB_DOMAIN_SEPARATOR = '; ';
const HTTPS_SCHEME = 'https://';
const COLUMN_SOCIETE_URL = 'societe_url';
const COLUMN_ANNUAIRE_URL = 'annuaire_entreprises_url';
const COLUMN_NOM = 'nom';
const COLUMN_ADRESSE_ETABLISSEMENT = 'adresse_etablissement';
const COLUMN_DESCRIPTION_NAF_ENTREPRISE = 'description_naf_entreprise';
const COLUMN_TELEPHONE = 'telephone';
const COLUMN_EMAIL = 'email';
const COLUMN_LINKEDIN_URL = 'linkedin_url';
const COLUMN_FACEBOOK_URL = 'facebook_url';
const COLUMN_X_URL = 'x_url';

interface ColumnIndexes {
  sitesWeb: number;
  societeUrl: number;
  annuaireUrl: number;
  nom: number;
  adresse: number;
  descriptionNafEntreprise: number;
  telephone: number;
  email: number;
  linkedinUrl: number;
  facebookUrl: number;
  xUrl: number;
}

// Second-pass enrichment: fills the "sites_web" column for rows lacking it,
// using a configurable WebsiteEnricher (same one used by inline enrichment).
// When the optional contact columns are present in the CSV, they are also
// populated from any non-empty data the enricher captured.
export class EnrichWebsiteMode {
  private readonly csvReader: CsvReader;
  private readonly csvWriter: CsvWriter;
  private readonly websiteEnricher: IWebsiteEnricher;

  constructor(
    csvReader: CsvReader,
    csvWriter: CsvWriter,
    websiteEnricher: IWebsiteEnricher,
  ) {
    this.csvReader = csvReader;
    this.csvWriter = csvWriter;
    this.websiteEnricher = websiteEnricher;
  }

  public async run(csvPath: string): Promise<void> {
    const lines = this.csvReader.readLines(csvPath);
    if (lines.length < 2) {
      console.error('Aucune donnée à enrichir.');
      return;
    }

    const headerLine = lines[0];
    const headers = this.csvReader.parseLine(headerLine);
    const indexes = this.resolveColumnIndexes(headers);

    const allRows = lines.slice(1).map(line => this.csvReader.parseLine(line));
    const rowsToEnrich = allRows.filter(fields => this.needsEnrichment(fields, indexes));

    console.error(`\nEnrichissement sites_web : ${rowsToEnrich.length} entreprise(s) sans sites_web.`);

    try {
      const { processed, found } = await this.enrichAllRows(allRows, indexes);
      this.persistAllRows(csvPath, headerLine, allRows);
      console.error(`\nEnrichissement terminé : ${found} site(s) trouvé(s) sur ${processed} entreprise(s) dans ${csvPath}`);
    } finally {
      await this.websiteEnricher.close();
    }
  }

  private resolveColumnIndexes(headers: string[]): ColumnIndexes {
    const sitesWeb = headers.indexOf(COLUMN_SITES_WEB);
    const societeUrl = headers.indexOf(COLUMN_SOCIETE_URL);
    if (sitesWeb === -1 || societeUrl === -1) {
      throw new Error('Le CSV doit contenir les colonnes "sites_web" et "societe_url".');
    }
    return {
      sitesWeb,
      societeUrl,
      annuaireUrl: headers.indexOf(COLUMN_ANNUAIRE_URL),
      nom: headers.indexOf(COLUMN_NOM),
      adresse: headers.indexOf(COLUMN_ADRESSE_ETABLISSEMENT),
      descriptionNafEntreprise: headers.indexOf(COLUMN_DESCRIPTION_NAF_ENTREPRISE),
      telephone: headers.indexOf(COLUMN_TELEPHONE),
      email: headers.indexOf(COLUMN_EMAIL),
      linkedinUrl: headers.indexOf(COLUMN_LINKEDIN_URL),
      facebookUrl: headers.indexOf(COLUMN_FACEBOOK_URL),
      xUrl: headers.indexOf(COLUMN_X_URL),
    };
  }

  private needsEnrichment(fields: string[], indexes: ColumnIndexes): boolean {
    return !fields[indexes.sitesWeb] && Boolean(fields[indexes.societeUrl]);
  }

  private async enrichAllRows(
    allRows: string[][],
    indexes: ColumnIndexes,
  ): Promise<{ processed: number; found: number }> {
    const targets = allRows.filter(fields => this.needsEnrichment(fields, indexes));
    const companies = targets.map(fields => this.buildCompanyFromFields(fields, indexes));

    await this.websiteEnricher.enrichBatch(companies);

    let found = 0;
    targets.forEach((fields, index) => {
      const company = companies[index];
      if (company.sites_web) found++;
      this.writeContactFieldsBack(fields, indexes, company);
    });
    return { processed: targets.length, found };
  }

  // Writes every populated contact field on `company` back into `fields` when
  // the corresponding column exists in the CSV. Empty values are skipped to
  // preserve any pre-existing data the user may have entered.
  private writeContactFieldsBack(
    fields: string[],
    indexes: ColumnIndexes,
    company: Company,
  ): void {
    this.writeFieldIfPresent(fields, indexes.sitesWeb, this.prefixSitesWebDomains(company.sites_web));
    this.writeFieldIfPresent(fields, indexes.telephone, company.telephone);
    this.writeFieldIfPresent(fields, indexes.email, company.email);
    this.writeFieldIfPresent(fields, indexes.linkedinUrl, company.linkedin_url);
    this.writeFieldIfPresent(fields, indexes.facebookUrl, company.facebook_url);
    this.writeFieldIfPresent(fields, indexes.xUrl, company.x_url);
  }

  private prefixSitesWebDomains(sitesWeb: string): string {
    if (!sitesWeb) return sitesWeb;
    return sitesWeb
      .split(SITES_WEB_DOMAIN_SEPARATOR)
      .map(domain => `${HTTPS_SCHEME}${domain}`)
      .join(SITES_WEB_DOMAIN_SEPARATOR);
  }

  private writeFieldIfPresent(fields: string[], index: number, value: string): void {
    if (index === -1 || !value) return;
    fields[index] = value;
  }

  private buildCompanyFromFields(fields: string[], indexes: ColumnIndexes): Company {
    const nom = this.readField(fields, indexes.nom);
    const annuaireUrl = this.readField(fields, indexes.annuaireUrl);
    return {
      siren: this.extractSirenFromUrl(annuaireUrl),
      nom,
      nom_raison_sociale: nom,
      code_naf_entreprise: '',
      description_naf_entreprise: this.readField(fields, indexes.descriptionNafEntreprise),
      code_naf_etablissement: '',
      description_naf_etablissement: '',
      activite_declaree: '',
      adresse_etablissement: this.readField(fields, indexes.adresse),
      commune_entreprise: '',
      coordonnees_gps: '',
      est_siege_social: '',
      nombre_etablissement: 0,
      tranche_effectif_entreprise: '',
      tranche_effectif_etablissement: '',
      annee_tranche_effectif_entreprise: '',
      annee_tranche_effectif_etablissement: '',
      dirigeants: '',
      annuaire_entreprises_url: annuaireUrl,
      societe_url: '',
      pappers_url: '',
      sites_web: '',
      telephone: '',
      email: '',
      linkedin_url: '',
      facebook_url: '',
      x_url: '',
      glassdoor_url: '',
      glassdoor_rating: '',
      glassdoor_reviews_count: '',
      markdown_url: '',
      note: '',
      domaine: '',
      commentaire: '',
    };
  }

  private readField(fields: string[], index: number): string {
    if (index === -1) return '';
    return fields[index] ?? '';
  }

  private extractSirenFromUrl(url: string): string {
    if (!url) return '';
    const trimmed = url.trim().replace(/\/+$/, '');
    const lastSegment = trimmed.split('/').pop() ?? '';
    return /^\d{9}$/.test(lastSegment) ? lastSegment : '';
  }

  private persistAllRows(csvPath: string, headerLine: string, allRows: string[][]): void {
    const updatedContent = [headerLine, ...allRows.map(fields => this.csvWriter.buildRowFromFields(fields))].join('\n') + '\n';
    fs.writeFileSync(csvPath, updatedContent, 'utf8');
  }
}
