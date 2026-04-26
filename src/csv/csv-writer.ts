import * as fs from 'fs';
import { Company, ICsvWriter } from '../types';

const COLUMN_SITES_WEB = 'sites_web';
const SITES_WEB_DOMAIN_SEPARATOR = '; ';
const HTTPS_SCHEME = 'https://';

// Writes the CSV header and appends company rows to a file or stdout.
// The set and order of columns is supplied by the caller (see ConfigLoader's
// `resolveEnabledColumns` and `DEFAULT_COLUMN_CONFIG`).
export class CsvWriter implements ICsvWriter {
  public writeHeader(outputPath: string | null, columns: readonly string[]): void {
    const headerLine = columns.join(',');
    this.write(outputPath, headerLine + '\n', /* append */ false);
  }

  public appendRows(outputPath: string | null, rows: string[]): void {
    if (rows.length === 0) return;
    const payload = rows.join('\n') + '\n';
    this.write(outputPath, payload, /* append */ true);
  }

  // Builds a deduplicated subset of companies, mutating seenSirens.
  // Returns the new rows + the count appended.
  public buildCompanyRows(
    companies: Company[],
    columns: readonly string[],
    seenSirens?: Set<string>,
  ): { rows: string[]; uniqueCount: number } {
    const newCompanies = this.filterUniqueBySiren(companies, seenSirens);
    const rows = newCompanies.map(company => this.buildCompanyRow(company, columns));
    return { rows, uniqueCount: newCompanies.length };
  }

  // Returns companies whose siren has not been seen before, mutating seenSirens.
  // When seenSirens is omitted, returns the input unchanged.
  public filterUniqueBySiren(companies: Company[], seenSirens?: Set<string>): Company[] {
    if (!seenSirens) return companies;
    return companies.filter(company => this.tryRegisterSiren(company, seenSirens));
  }

  // Re-encodes parsed CSV fields (string[]) to a CSV row.
  public buildRowFromFields(fields: string[]): string {
    return fields.map(field => this.escapeField(field)).join(',');
  }

  private tryRegisterSiren(company: Company, seenSirens: Set<string>): boolean {
    if (!company.siren || seenSirens.has(company.siren)) return false;
    seenSirens.add(company.siren);
    return true;
  }

  // Encodes a single company into a CSV row, using the caller-provided column
  // whitelist to drive which Company fields are emitted and in what order.
  public buildCompanyRow(company: Company, columns: readonly string[]): string {
    return columns
      .map(column => {
        const rawValue = (company as unknown as Record<string, unknown>)[column];
        const value = column === COLUMN_SITES_WEB
          ? this.prefixSitesWebDomains(String(rawValue ?? ''))
          : rawValue;
        return this.escapeField(value);
      })
      .join(',');
  }

  private prefixSitesWebDomains(sitesWeb: string): string {
    if (!sitesWeb) return sitesWeb;
    return sitesWeb
      .split(SITES_WEB_DOMAIN_SEPARATOR)
      .map(domain => `${HTTPS_SCHEME}${domain}`)
      .join(SITES_WEB_DOMAIN_SEPARATOR);
  }

  private escapeField(value: unknown): string {
    if (value === null || value === undefined) return '';
    const stringValue = String(value);
    if (stringValue.includes(',') || stringValue.includes('"') || stringValue.includes('\n')) {
      return '"' + stringValue.replace(/"/g, '""') + '"';
    }
    return stringValue;
  }

  private write(outputPath: string | null, payload: string, append: boolean): void {
    if (outputPath) {
      if (append) {
        fs.appendFileSync(outputPath, payload, 'utf8');
      } else {
        fs.writeFileSync(outputPath, payload, 'utf8');
      }
      return;
    }
    process.stdout.write(payload);
  }
}
