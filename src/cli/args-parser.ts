import { CliOptions } from '../types';

// Parses raw process.argv slice into a typed CliOptions structure.
export class ArgsParser {
  private readonly rawArgs: string[];

  constructor(rawArgs: string[]) {
    this.rawArgs = rawArgs;
  }

  public wantsHelp(): boolean {
    return this.rawArgs.includes('--help') || this.rawArgs.includes('-h');
  }

  public hasEnoughPositionalArgs(): boolean {
    return this.rawArgs.length >= 2;
  }

  public getPositional(index: number): string | undefined {
    return this.rawArgs[index];
  }

  public parse(): CliOptions {
    const options = this.createDefaultOptions();

    for (let i = 0; i < this.rawArgs.length; i++) {
      i = this.consumeFlag(this.rawArgs, i, options);
    }

    return options;
  }

  public static printUsage(): void {
    console.error('Usage: tsx src/index.ts <NAF_CODE> <CODE_POSTAL> [options]');
    console.error('       tsx src/index.ts --config <fichier.json> [options]');
    console.error('  --config <file>   Fichier JSON multi-recherche (NAF × codes postaux)');
    console.error('  --output <file>   Fichier CSV de sortie (défaut : stdout)');
    console.error('  --markdown             Active la génération d\'un fichier .md par entreprise (défaut : dossier "markdown")');
    console.error('  --markdown-dir <dir>   Surcharge le dossier de sortie Markdown (active aussi --markdown)');
    console.error('  --status <val>    Filtre statut : A/ouvert=Actif, C/fermé=Cessé, vide=tous (défaut : vide)');
    console.error('  --delay <ms>      Délai entre requêtes en ms (défaut : 300)');
    console.error('  --max-pages <n>        Limite de pages à scraper par combinaison (défaut : illimité)');
    console.error('  --employeeCounts <c>        Override tranches effectif entreprise, ex: "11,12,21,22"');
    console.error('                              Codes : NN (non renseigné), 00-03, 11-12, 21-22, 31-32, 41-42, 51-53');
    console.error('  --etab-employee-counts <c>  Filtre client sur la tranche effectif de l\'établissement retenu');
    console.error('  --debug-json <f>       Écrit le JSON brut de la 1ère réponse API dans <f>');
    console.error('  --enrich-activite      Active la récupération de l\'activité déclarée via societe.com');
    console.error('  --enrich-site          Active l\'enrichissement "sites_web" et contacts inline pendant la récupération');
    console.error('  --website-sources <l>  Ordre des sources sites_web (ex: "pappers,duckduckgo"). Défaut : pappers,duckduckgo');
    console.error('  --website-concurrency <n>  Nombre d\'enrichissements en parallèle (défaut : 3)');
    console.error('  --enrich-csv <f>       Mode 2e passe : enrichit un CSV existant avec "activite_declaree"');
    console.error('  --enrich-website <f>   Mode 2e passe : recherche le site web des entreprises sans "sites_web"');
    console.error('  --enrich-glassdoor     Active l\'enrichissement Glassdoor inline pendant la récupération');
    console.error('  --enrich-glassdoor-csv <f>  Mode 2e passe : enrichit un CSV existant avec note + nb d\'avis Glassdoor');
  }

  private createDefaultOptions(): CliOptions {
    return {
      config: null,
      output: null,
      generateMarkdown: false,
      markdownDir: null,
      status: null,
      delay: null,
      maxPages: Infinity,
      employeeCounts: null,
      employeeCountsEtab: null,
      enrichActiviteDeclaree: false,
      enrichSiteWeb: false,
      websiteSources: null,
      websiteConcurrency: null,
      enrichGlassdoor: false,
      enrichCsvPath: null,
      enrichWebsiteCsvPath: null,
      enrichGlassdoorCsvPath: null,
      debugJson: null,
    };
  }

  // Consumes flag at position `i`; returns the new cursor position.
  private consumeFlag(args: string[], i: number, options: CliOptions): number {
    const flag = args[i];
    switch (flag) {
      case '--config':
        options.config = args[++i];
        return i;
      case '--output':
        options.output = args[++i];
        return i;
      case '--markdown':
        options.generateMarkdown = true;
        return i;
      case '--markdown-dir':
        options.markdownDir = args[++i];
        options.generateMarkdown = true;
        return i;
      case '--status':
        options.status = args[++i];
        return i;
      case '--delay':
        options.delay = parseInt(args[++i], 10);
        return i;
      case '--max-pages':
        options.maxPages = parseInt(args[++i], 10);
        return i;
      case '--employeeCounts': {
        const { value, newIndex } = this.consumeOptionalListValue(args, i);
        options.employeeCounts = value;
        return newIndex;
      }
      case '--etab-employee-counts': {
        const { value, newIndex } = this.consumeOptionalListValue(args, i);
        options.employeeCountsEtab = value;
        return newIndex;
      }
      case '--debug-json':
        options.debugJson = args[++i];
        return i;
      case '--enrich-csv':
        options.enrichCsvPath = args[++i];
        return i;
      case '--enrich-website':
        options.enrichWebsiteCsvPath = args[++i];
        return i;
      case '--enrich-glassdoor-csv':
        options.enrichGlassdoorCsvPath = args[++i];
        return i;
      case '--enrich-activite':
        options.enrichActiviteDeclaree = true;
        return i;
      case '--enrich-site':
        options.enrichSiteWeb = true;
        return i;
      case '--enrich-glassdoor':
        options.enrichGlassdoor = true;
        return i;
      case '--website-sources':
        options.websiteSources = this.parseSourceList(args[++i]);
        return i;
      case '--website-concurrency':
        options.websiteConcurrency = parseInt(args[++i], 10);
        return i;
      default:
        return i;
    }
  }

  // Handles flags that accept an optional comma-separated list.
  private consumeOptionalListValue(
    args: string[],
    i: number,
  ): { value: string[]; newIndex: number } {
    const nextArg = args[i + 1];
    if (nextArg === undefined || nextArg.startsWith('--')) {
      return { value: [], newIndex: i };
    }
    const parsed = args[i + 1]
      .split(',')
      .map(segment => this.normalizeEmployeeCountCode(segment.trim()))
      .filter(Boolean);
    return { value: parsed, newIndex: i + 1 };
  }

  private normalizeEmployeeCountCode(code: string): string {
    const trimmed = String(code).trim();
    return trimmed.length === 1 && trimmed !== 'N' ? trimmed.padStart(2, '0') : trimmed;
  }

  private parseSourceList(raw: string | undefined): string[] {
    if (!raw) return [];
    return raw.split(',').map(name => name.trim().toLowerCase()).filter(Boolean);
  }
}
