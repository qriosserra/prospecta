import * as fs from 'fs';
import { CsvReader } from '../csv/csv-reader';
import { CsvWriter } from '../csv/csv-writer';
import { Company, IGlassdoorEnricher } from '../types';

const COLUMN_GLASSDOOR_URL = 'glassdoor_url';
const COLUMN_GLASSDOOR_RATING = 'glassdoor_rating';
const COLUMN_GLASSDOOR_REVIEWS_COUNT = 'glassdoor_reviews_count';
const COLUMN_NOM = 'nom';
const COLUMN_NOM_RAISON_SOCIALE = 'nom_raison_sociale';

interface ColumnIndexes {
  glassdoorUrl: number;
  glassdoorRating: number;
  glassdoorReviewsCount: number;
  nom: number;
  nomRaisonSociale: number;
}

// Second-pass enrichment: looks up Glassdoor data for every CSV row that
// does not already have a `glassdoor_url`. Mirrors the structure of
// `EnrichWebsiteMode` so the operational story stays consistent.
export class EnrichGlassdoorMode {
  private readonly csvReader: CsvReader;
  private readonly csvWriter: CsvWriter;
  private readonly glassdoorEnricher: IGlassdoorEnricher;

  constructor(
    csvReader: CsvReader,
    csvWriter: CsvWriter,
    glassdoorEnricher: IGlassdoorEnricher,
  ) {
    this.csvReader = csvReader;
    this.csvWriter = csvWriter;
    this.glassdoorEnricher = glassdoorEnricher;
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

    console.error(
      `\nEnrichissement Glassdoor : ${rowsToEnrich.length} entreprise(s) sans glassdoor_url.`,
    );

    try {
      const { processed, found } = await this.enrichAllRows(allRows, indexes);
      this.persistAllRows(csvPath, headerLine, allRows);
      console.error(
        `\nEnrichissement Glassdoor terminé : ${found} note(s) trouvée(s) sur ${processed} entreprise(s) dans ${csvPath}`,
      );
    } finally {
      await this.glassdoorEnricher.close();
    }
  }

  private resolveColumnIndexes(headers: string[]): ColumnIndexes {
    const glassdoorUrl = headers.indexOf(COLUMN_GLASSDOOR_URL);
    const glassdoorRating = headers.indexOf(COLUMN_GLASSDOOR_RATING);
    const glassdoorReviewsCount = headers.indexOf(COLUMN_GLASSDOOR_REVIEWS_COUNT);
    const nom = headers.indexOf(COLUMN_NOM);
    if (glassdoorUrl === -1 || glassdoorRating === -1 || glassdoorReviewsCount === -1) {
      throw new Error(
        'Le CSV doit contenir les colonnes "glassdoor_url", "glassdoor_rating" et "glassdoor_reviews_count".',
      );
    }
    if (nom === -1) {
      throw new Error('Le CSV doit contenir la colonne "nom".');
    }
    return {
      glassdoorUrl,
      glassdoorRating,
      glassdoorReviewsCount,
      nom,
      nomRaisonSociale: headers.indexOf(COLUMN_NOM_RAISON_SOCIALE),
    };
  }

  private needsEnrichment(fields: string[], indexes: ColumnIndexes): boolean {
    return !fields[indexes.glassdoorUrl];
  }

  private async enrichAllRows(
    allRows: string[][],
    indexes: ColumnIndexes,
  ): Promise<{ processed: number; found: number }> {
    const targets = allRows.filter(fields => this.needsEnrichment(fields, indexes));
    const companies = targets.map(fields => this.buildCompanyFromFields(fields, indexes));

    await this.glassdoorEnricher.enrichBatch(companies);

    let found = 0;
    targets.forEach((fields, index) => {
      const company = companies[index];
      if (company.glassdoor_url) found++;
      this.writeGlassdoorFieldsBack(fields, indexes, company);
    });
    return { processed: targets.length, found };
  }

  private writeGlassdoorFieldsBack(
    fields: string[],
    indexes: ColumnIndexes,
    company: Company,
  ): void {
    fields[indexes.glassdoorUrl] = company.glassdoor_url;
    fields[indexes.glassdoorRating] = company.glassdoor_rating;
    fields[indexes.glassdoorReviewsCount] = company.glassdoor_reviews_count;
  }

  private buildCompanyFromFields(fields: string[], indexes: ColumnIndexes): Company {
    const nom = this.readField(fields, indexes.nom);
    const nomRaisonSociale = this.readField(fields, indexes.nomRaisonSociale) || nom;
    return {
      siren: '',
      nom,
      nom_raison_sociale: nomRaisonSociale,
      code_naf_entreprise: '',
      description_naf_entreprise: '',
      code_naf_etablissement: '',
      description_naf_etablissement: '',
      activite_declaree: '',
      adresse_etablissement: '',
      commune_entreprise: '',
      coordonnees_gps: '',
      est_siege_social: '',
      nombre_etablissement: 0,
      tranche_effectif_entreprise: '',
      tranche_effectif_etablissement: '',
      annee_tranche_effectif_entreprise: '',
      annee_tranche_effectif_etablissement: '',
      dirigeants: '',
      annuaire_entreprises_url: '',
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

  private persistAllRows(csvPath: string, headerLine: string, allRows: string[][]): void {
    const updatedContent =
      [headerLine, ...allRows.map(fields => this.csvWriter.buildRowFromFields(fields))].join('\n') +
      '\n';
    fs.writeFileSync(csvPath, updatedContent, 'utf8');
  }
}
