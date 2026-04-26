import * as fs from 'fs';
import { CsvReader } from '../csv/csv-reader';
import { CsvWriter } from '../csv/csv-writer';
import { SocieteClient } from '../enrichment/societe-client';
import { sleep } from '../utils/sleep';
import { SOCIETE_COM_DELAY_MS } from '../constants';

// Headers required for activity enrichment.
const COLUMN_ACTIVITE = 'activite_declaree';
const COLUMN_SOCIETE_URL = 'societe_url';
const COLUMN_NOM = 'nom';

// Second-pass enrichment: fills the "activite_declaree" column from societe.com.
export class EnrichMode {
  private readonly csvReader: CsvReader;
  private readonly csvWriter: CsvWriter;
  private readonly societeClient: SocieteClient;

  constructor(csvReader: CsvReader, csvWriter: CsvWriter, societeClient: SocieteClient) {
    this.csvReader = csvReader;
    this.csvWriter = csvWriter;
    this.societeClient = societeClient;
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

    console.error(`\nEnrichissement societe.com : ${rowsToEnrich.length} entreprise(s) à traiter.`);

    const enrichedCount = await this.enrichRows(allRows, rowsToEnrich.length, indexes);
    this.persistAllRows(csvPath, headerLine, allRows);

    console.error(`\nEnrichissement terminé : ${enrichedCount} ligne(s) mise(s) à jour dans ${csvPath}`);
  }

  private resolveColumnIndexes(headers: string[]): { activite: number; societeUrl: number; nom: number } {
    const activite = headers.indexOf(COLUMN_ACTIVITE);
    const societeUrl = headers.indexOf(COLUMN_SOCIETE_URL);
    const nom = headers.indexOf(COLUMN_NOM);
    if (activite === -1 || societeUrl === -1) {
      throw new Error('Le CSV doit contenir les colonnes "activite_declaree" et "societe_url".');
    }
    return { activite, societeUrl, nom };
  }

  private needsEnrichment(fields: string[], indexes: { activite: number; societeUrl: number }): boolean {
    return !fields[indexes.activite] && Boolean(fields[indexes.societeUrl]);
  }

  private async enrichRows(
    allRows: string[][],
    totalToEnrich: number,
    indexes: { activite: number; societeUrl: number; nom: number },
  ): Promise<number> {
    let processed = 0;
    for (const fields of allRows) {
      if (!this.needsEnrichment(fields, indexes)) continue;
      processed++;
      const url = fields[indexes.societeUrl];
      fields[indexes.activite] = await this.societeClient.fetchActiviteDeclareeFromUrl(url);
      const nom = indexes.nom !== -1 ? (fields[indexes.nom] ?? '') : '';
      console.error(`  [${processed}/${totalToEnrich}] ${nom} : ${fields[indexes.activite].slice(0, 60)}`);
      if (processed < totalToEnrich) {
        await sleep(SOCIETE_COM_DELAY_MS);
      }
    }
    return processed;
  }

  private persistAllRows(csvPath: string, headerLine: string, allRows: string[][]): void {
    const updatedContent = [headerLine, ...allRows.map(fields => this.csvWriter.buildRowFromFields(fields))].join('\n') + '\n';
    fs.writeFileSync(csvPath, updatedContent, 'utf8');
  }
}
