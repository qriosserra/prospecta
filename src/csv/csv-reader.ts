import * as fs from 'fs';
import { ICsvReader } from '../types';

// Reads CSV files and parses lines while honoring quoted fields.
export class CsvReader implements ICsvReader {
  public readLines(path: string): string[] {
    if (!fs.existsSync(path)) {
      throw new Error(`Fichier introuvable : ${path}`);
    }
    const content = fs.readFileSync(path, 'utf8');
    return content.split('\n').filter(line => line.trim());
  }

  public parseLine(line: string): string[] {
    const fields: string[] = [];
    let cursor = 0;

    while (cursor < line.length) {
      if (line[cursor] === '"') {
        const { value, nextCursor } = this.consumeQuotedField(line, cursor);
        fields.push(value);
        cursor = this.skipDelimiter(line, nextCursor);
      } else {
        const { value, nextCursor } = this.consumeUnquotedField(line, cursor);
        fields.push(value);
        cursor = nextCursor;
      }
    }

    return fields;
  }

  private consumeQuotedField(line: string, startCursor: number): { value: string; nextCursor: number } {
    let cursor = startCursor + 1;
    let value = '';
    while (cursor < line.length) {
      if (line[cursor] === '"' && line[cursor + 1] === '"') {
        value += '"';
        cursor += 2;
        continue;
      }
      if (line[cursor] === '"') {
        cursor++;
        break;
      }
      value += line[cursor++];
    }
    return { value, nextCursor: cursor };
  }

  private consumeUnquotedField(line: string, startCursor: number): { value: string; nextCursor: number } {
    const commaIndex = line.indexOf(',', startCursor);
    if (commaIndex === -1) {
      return { value: line.slice(startCursor), nextCursor: line.length };
    }
    return { value: line.slice(startCursor, commaIndex), nextCursor: commaIndex + 1 };
  }

  private skipDelimiter(line: string, cursor: number): number {
    return line[cursor] === ',' ? cursor + 1 : cursor;
  }
}
