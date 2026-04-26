'use strict';

const axios = require('axios');
const cheerio = require('cheerio');
const fs = require('fs');

// ─── Constants ────────────────────────────────────────────────────────────────

const API_BASE_URL = 'https://recherche-entreprises.api.gouv.fr/search';
const ANNUAIRE_BASE_URL = 'https://annuaire-entreprises.data.gouv.fr/entreprise';
const SOCIETE_COM_BASE_URL = 'https://www.societe.com/societe';
const PER_PAGE = 25;
const DEFAULT_DELAY_MS = 300;
const SOCIETE_COM_DELAY_MS = 600;
const DUCKDUCKGO_DELAY_MS = 1000;
const DUCKDUCKGO_LITE_URL = 'https://lite.duckduckgo.com/lite/';
const STATUS_OPEN = 'Ouvert';
const STATUS_CLOSED = 'Fermé';

// Maps CLI/config status values to SIRENE etat_administratif codes
const STATUS_GOUV_CODE_MAP = {
  ouvert: 'A',
  ouv: 'A',
  '0': 'A',
  fermé: 'C',
  ferme: 'C',
  '99': 'C',
  a: 'A',
  c: 'C',
};

// Domains treated as business directories / social networks (not company websites)
const DIRECTORY_DOMAINS = [
  'annuaire-entreprises.data.gouv.fr', 'societe.com', 'pappers.fr',
  'lefigaro.fr', 'kompass.com', 'dnb.com', 'hoodspot.fr',
  'mon-informaticien.com', 'procedurecollective.fr', 'ac-franchise.com',
  'infogreffe.fr', 'verif.com', 'manageo.fr', 'corporama.com',
  'pages-jaunes.fr', 'pagesjaunes.fr', 'linkedin.com', 'facebook.com',
  'twitter.com', 'x.com', 'youtube.com', 'instagram.com', 'viadeo.com',
  'score3.fr', 'duckduckgo.com', 'google.com', 'bing.com',
  'info-entreprise.fr', 'nomination.fr', 'bodacc.fr', 'infonet.fr',
  'societe.ninja', 'play.google.com', 'apps.apple.com', 'kipoced.com',
  'observer.capital', 'impayes.com', 'getbunq.app', 'pennylane.com',
  'insee.fr', 'registre.entreprises.gouv.fr', 'twitter.com',
];

// Stop words excluded from company name token matching against domains
const COMPANY_NAME_STOP_WORDS = new Set([
  'SAS', 'SARL', 'SA', 'SCI', 'SNC', 'EURL', 'SCM', 'SEL',
  'DE', 'DU', 'LA', 'LE', 'LES', 'ET', 'EN', 'AU', 'AUX',
  'SERVICES', 'SOLUTIONS', 'TECHNOLOGIES', 'TECH', 'CONSULTING',
  'FRANCE', 'GROUPE', 'GROUP', 'DIGITAL', 'INFO', 'INFORMATIQUE',
]);

// Maps SIRENE etat_administratif codes to display labels
const STATUS_LABEL_MAP = { A: STATUS_OPEN, C: STATUS_CLOSED };
const ESTABLISHMENT_ACTIVE_CODE = 'A';

// Maps API NAF codes (with dot) to human-readable labels
const NAF_LABELS = {
  '62.01Z': 'Programmation informatique',
  '62.02A': 'Conseil en systèmes et logiciels informatiques',
  '62.02B': 'Tierce maintenance de systèmes et d\'applications informatiques',
  '62.03Z': 'Gestion d\'installations informatiques',
  '62.09Z': 'Autres activités informatiques',
  '63.11Z': 'Traitement de données, hébergement et activités connexes',
  '63.12Z': 'Portails Internet',
  '70.22Z': 'Conseil pour les affaires et autres conseils de gestion',
  '73.11Z': 'Activités des agences de publicité',
  '73.12Z': 'Régie publicitaire de médias',
};

// Maps SIRENE tranche_effectif_salarie codes to human-readable labels
const EMPLOYEE_COUNT_LABELS = {
  'NN': 'Non renseigné',
  '00': '0',
  '01': '1 – 2',
  '02': '3 – 5',
  '03': '6 – 9',
  '11': '10 – 19',
  '12': '20 – 49',
  '21': '50 – 99',
  '22': '100 – 199',
  '31': '200 – 249',
  '32': '250 – 499',
  '41': '500 – 999',
  '42': '1 000 – 1 999',
  '51': '2 000 – 4 999',
  '52': '5 000 – 9 999',
  '53': '10 000 et plus',
};

// ─── Entry point ──────────────────────────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2);

  if (args.includes('--help') || args.includes('-h')) {
    printUsage();
    process.exit(0);
  }

  const options = parseOptions(args);

  if (options.enrichCsvPath) {
    await runEnrichMode(options.enrichCsvPath);
    return;
  }

  if (options.enrichWebsiteCsvPath) {
    await runEnrichWebsiteMode(options.enrichWebsiteCsvPath);
    return;
  }

  if (options.config) {
    await runConfigMode(options);
    return;
  }

  if (args.length < 2) {
    printUsage();
    process.exit(1);
  }

  const nafCode = formatNafCodeForApi(args[0]);
  const postalCode = args[1];
  const status = resolveStatusCode(options.status ?? '');
  const delay = options.delay ?? DEFAULT_DELAY_MS;
  const effectiveOptions = { ...options, status, delay };

  console.error(`Scraping API gouv.fr : NAF=${nafCode}, CP=${postalCode}, statut="${status !== '' ? status : 'tous'}"`);

  writeCsvHeader(effectiveOptions.output);
  const { fetched, available } = await fetchAllPages(nafCode, postalCode, '', [], options.employeeCounts ?? [], effectiveOptions);

  printSummary(fetched, effectiveOptions.pagesScraped, available);
}

function printUsage() {
  console.error('Usage: node scraper-gouv.js <NAF_CODE> <CODE_POSTAL> [options]');
  console.error('       node scraper-gouv.js --config <fichier.json> [options]');
  console.error('  --config <file>   Fichier JSON multi-recherche (NAF × codes postaux)');
  console.error('  --output <file>   Fichier CSV de sortie (défaut : stdout)');
  console.error('  --status <val>    Filtre statut : A/ouvert=Actif, C/fermé=Cessé, vide=tous (défaut : vide)');
  console.error('  --delay <ms>      Délai entre requêtes en ms (défaut : 300)');
  console.error('  --max-pages <n>        Limite de pages à scraper par combinaison (défaut : illimité)');
  console.error('  --employeeCounts <c>        Override tranches effectif entreprise, ex: "11,12,21,22" (remplace la config)');
  console.error('                              Codes : NN (non renseigné), 00-03, 11-12, 21-22, 31-32, 41-42, 51-53');
  console.error('                              NN est exclu si un filtre est actif sans le mentionner explicitement');
  console.error('  --etab-employee-counts <c>  Filtre client sur la tranche effectif de l\'établissement retenu, ex: "11,12"');
  console.error('                              Mêmes codes que --employeeCounts ; filtre appliqué après réception API');
  console.error('  --debug-json <f>       Écrit le JSON brut de la 1ère réponse API dans <f> pour diagnostic');
  console.error('  --enrich-activite      Active la récupération de l\'activité déclarée via societe.com lors du scraping');
  console.error('  --enrich-csv <f>       Mode 2e passe : enrichit un CSV existant avec "activite_declaree" (societe.com)');
  console.error('  --enrich-website <f>   Mode 2e passe : recherche le site web des entreprises sans "site_web" (societe.com)');
}

// ─── Argument parsing ─────────────────────────────────────────────────────────

function normalizeEmployeeCountCode(code) {
  const s = String(code).trim();
  return s.length === 1 && s !== 'N' ? s.padStart(2, '0') : s;
}

function resolveStatusCode(status) {
  if (!status) return '';
  return STATUS_GOUV_CODE_MAP[status.toLowerCase()] ?? status.toUpperCase();
}

function formatNafCodeForApi(code) {
  const normalized = code.replace('.', '').toUpperCase();
  if (normalized.length >= 3) {
    return normalized.slice(0, 2) + '.' + normalized.slice(2);
  }
  return normalized;
}

function parseOptions(args) {
  const options = {
    config: null,
    output: null,
    status: null,
    delay: null,
    maxPages: Infinity,
    employeeCounts: null,
    employeeCountsEtab: null,
    enrichActiviteDeclaree: false,
    enrichCsvPath: null,
    enrichWebsiteCsvPath: null,
    pagesScraped: 0,
    debugJson: null,
  };

  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case '--config':
        options.config = args[++i];
        break;
      case '--output':
        options.output = args[++i];
        break;
      case '--status':
        options.status = args[++i];
        break;
      case '--delay':
        options.delay = parseInt(args[++i], 10);
        break;
      case '--max-pages':
        options.maxPages = parseInt(args[++i], 10);
        break;
      case '--employeeCounts': {
        const nextArg = args[i + 1];
        if (nextArg === undefined || nextArg.startsWith('--')) {
          options.employeeCounts = [];
        } else {
          options.employeeCounts = args[++i].split(',').map(s => normalizeEmployeeCountCode(s.trim())).filter(Boolean);
        }
        break;
      }
      case '--debug-json':
        options.debugJson = args[++i];
        break;
      case '--enrich-csv':
        options.enrichCsvPath = args[++i];
        break;
      case '--enrich-website':
        options.enrichWebsiteCsvPath = args[++i];
        break;
      case '--etab-employee-counts': {
        const nextArg = args[i + 1];
        if (nextArg === undefined || nextArg.startsWith('--')) {
          options.employeeCountsEtab = [];
        } else {
          options.employeeCountsEtab = args[++i].split(',').map(s => normalizeEmployeeCountCode(s.trim())).filter(Boolean);
        }
        break;
      }
      case '--enrich-activite':
        options.enrichActiviteDeclaree = true;
        break;
    }
  }

  return options;
}

// ─── Enrich mode ────────────────────────────────────────────────────────────────

async function runEnrichMode(csvPath) {
  if (!fs.existsSync(csvPath)) {
    throw new Error(`Fichier introuvable : ${csvPath}`);
  }

  const content = fs.readFileSync(csvPath, 'utf8');
  const lines = content.split('\n').filter(l => l.trim());

  if (lines.length < 2) {
    console.error('Aucune donnée à enrichir.');
    return;
  }

  const headers = parseCsvLine(lines[0]);
  const activiteIdx = headers.indexOf('activite_declaree');
  const societeUrlIdx = headers.indexOf('societe_url');
  const nomIdx = headers.indexOf('nom');

  if (activiteIdx === -1 || societeUrlIdx === -1) {
    throw new Error('Le CSV doit contenir les colonnes "activite_declaree" et "societe_url".');
  }

  const allRows = lines.slice(1).map(parseCsvLine);
  const toEnrich = allRows.filter(fields => !fields[activiteIdx] && fields[societeUrlIdx]);

  console.error(`\nEnrichissement societe.com : ${toEnrich.length} entreprise(s) à traiter.`);

  let count = 0;
  for (let i = 0; i < allRows.length; i++) {
    const fields = allRows[i];
    if (!fields[activiteIdx] && fields[societeUrlIdx]) {
      count++;
      fields[activiteIdx] = await fetchActiviteDeclareeFromUrl(fields[societeUrlIdx]);
      console.error(`  [${count}/${toEnrich.length}] ${fields[nomIdx] ?? ''} : ${fields[activiteIdx].slice(0, 60)}`);
      if (count < toEnrich.length) await sleep(SOCIETE_COM_DELAY_MS);
    }
  }

  const updatedContent = [lines[0], ...allRows.map(buildCsvRowFromFields)].join('\n') + '\n';
  fs.writeFileSync(csvPath, updatedContent, 'utf8');
  console.error(`\nEnrichissement terminé : ${count} ligne(s) mise(s) à jour dans ${csvPath}`);
}

// ─── Enrich website mode ────────────────────────────────────────────────────────

async function runEnrichWebsiteMode(csvPath) {
  if (!fs.existsSync(csvPath)) {
    throw new Error(`Fichier introuvable : ${csvPath}`);
  }

  const content = fs.readFileSync(csvPath, 'utf8');
  const lines = content.split('\n').filter(l => l.trim());

  if (lines.length < 2) {
    console.error('Aucune donnée à enrichir.');
    return;
  }

  const headers = parseCsvLine(lines[0]);
  const siteWebIdx = headers.indexOf('site_web');
  const societeUrlIdx = headers.indexOf('societe_url');
  const nomIdx = headers.indexOf('nom');
  const adresseIdx = headers.indexOf('adresse');
  const domaineIdx = headers.indexOf('domaine');

  if (siteWebIdx === -1 || societeUrlIdx === -1) {
    throw new Error('Le CSV doit contenir les colonnes "site_web" et "societe_url".');
  }

  const allRows = lines.slice(1).map(parseCsvLine);
  const toEnrich = allRows.filter(fields => !fields[siteWebIdx] && fields[societeUrlIdx]);

  console.error(`\nRecherche sites web (DuckDuckGo) : ${toEnrich.length} entreprise(s) sans site_web.`);

  let found = 0;
  let count = 0;
  for (let i = 0; i < allRows.length; i++) {
    const fields = allRows[i];
    if (!fields[siteWebIdx] && fields[societeUrlIdx]) {
      count++;
      const nom = fields[nomIdx] ?? '';
      const adresse = adresseIdx !== -1 ? (fields[adresseIdx] ?? '') : '';
      const domaine = domaineIdx !== -1 ? (fields[domaineIdx] ?? '') : '';
      const siteWeb = await searchCompanyWebsite(nom, adresse, domaine);
      if (siteWeb) {
        fields[siteWebIdx] = siteWeb;
        found++;
        console.error(`  [${count}/${toEnrich.length}] ${nom} → ${siteWeb}`);
      } else {
        console.error(`  [${count}/${toEnrich.length}] ${nom} → non trouvé`);
      }
      if (count < toEnrich.length) await sleep(DUCKDUCKGO_DELAY_MS);
    }
  }

  const updatedContent = [lines[0], ...allRows.map(buildCsvRowFromFields)].join('\n') + '\n';
  fs.writeFileSync(csvPath, updatedContent, 'utf8');
  console.error(`\nEnrichissement terminé : ${found} site(s) trouvé(s) sur ${count} entreprise(s) dans ${csvPath}`);
}

// ─── Config mode ────────────────────────────────────────────────────────────────

async function runConfigMode(cliOptions) {
  const config = loadConfig(cliOptions.config, cliOptions);
  const nafCodes = config.nafCodes.map(formatNafCodeForApi);

  if (nafCodes.length === 0) {
    throw new Error('Aucun code NAF trouvé. Vérifiez "nafCodes" dans le fichier de config.');
  }

  const keywords = config.keywords.length > 0 ? config.keywords : [''];

  const combinations = nafCodes.flatMap(naf =>
    config.postalCodes.flatMap(cp =>
      keywords.map(kw => ({ naf, cp, kw }))
    )
  );
  const totalCombinations = combinations.length;

  const dimensionSummary = [
    `${nafCodes.length} NAF`,
    `${config.postalCodes.length} code(s) postal`,
    config.keywords.length > 0 ? `${keywords.length} mot(s)-clé` : null,
  ].filter(Boolean).join(' × ');
  console.error(`\nMode multi-recherche : ${dimensionSummary} = ${totalCombinations} recherche(s).`);

  config.legalForms = await validateAndFilterLegalForms(config.legalForms);

  if (config.legalForms.length > 0) {
    console.error(`  Formes juridiques : ${config.legalForms.join(', ')} (filtre API unique)`);
  }
  if (config.employeeCounts.length > 0) {
    console.error(`  Tranches effectif entreprise : ${config.employeeCounts.join(', ')} (filtre API)`);
  } else if (cliOptions.employeeCounts !== null) {
    console.error(`  Tranches effectif entreprise : aucun filtre (override CLI)`);
  }
  if (config.employeeCountsEtab.length > 0) {
    console.error(`  Tranches effectif établissement : ${config.employeeCountsEtab.join(', ')} (filtre client)`);
  }

  writeCsvHeader(config.output);

  const seenSirens = new Set();
  let grandTotal = 0;
  let grandTotalAvailable = 0;

  for (let i = 0; i < combinations.length; i++) {
    const { naf, cp, kw } = combinations[i];
    const kwLabel = kw ? ` kw="${kw}"` : '';
    console.error(`\n[${i + 1}/${totalCombinations}] NAF=${naf} CP=${cp}${kwLabel}...`);
    const searchOptions = { ...config, keyword: kw, pagesScraped: 0 };
    try {
      const { fetched, available } = await fetchAllPages(naf, cp, kw, config.legalForms, config.employeeCounts, searchOptions, seenSirens);
      grandTotal += fetched;
      if (available !== null) grandTotalAvailable += available;
    } catch (error) {
      console.error(`  Avertissement : recherche ignorée — ${error.message}`);
    }
    if (i < combinations.length - 1) {
      await sleep(config.delay);
    }
  }

  console.error(`\nTerminé : ${grandTotal} récupérée(s) / ${grandTotalAvailable} disponible(s) sur ${totalCombinations} recherche(s).`);
}

function loadConfig(configPath, cliOptions) {
  let rawConfig;
  try {
    rawConfig = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch (error) {
    throw new Error(`Impossible de lire le fichier de config "${configPath}" : ${error.message}`);
  }

  if (!rawConfig.postalCodes || rawConfig.postalCodes.length === 0) {
    throw new Error('Le fichier de config doit contenir au moins un code postal dans "postalCodes".');
  }
  if (rawConfig.communes && rawConfig.communes.length > 0) {
    console.error('  Avertissement : "communes" est ignoré par scraper-gouv.js — utilisez "postalCodes" uniquement.');
  }
  if (!rawConfig.nafCodes || rawConfig.nafCodes.length === 0) {
    throw new Error('Le fichier de config doit contenir au moins un code NAF dans "nafCodes".');
  }
  if (rawConfig.nafPrefixes && rawConfig.nafPrefixes.length > 0) {
    console.error('  Avertissement : "nafPrefixes" est ignoré par scraper-gouv.js — listez les codes NAF complets dans "nafCodes".');
  }

  return {
    nafCodes: rawConfig.nafCodes,
    postalCodes: rawConfig.postalCodes,
    employeeCounts: cliOptions.employeeCounts ?? (rawConfig.employeeCounts || []).map(normalizeEmployeeCountCode),
    employeeCountsEtab: cliOptions.employeeCountsEtab ?? (rawConfig.employeeCountsEtab || []).map(normalizeEmployeeCountCode),
    legalForms: rawConfig.legalForms || [],
    keywords: rawConfig.keywords || [],
    output: cliOptions.output ?? rawConfig.output ?? null,
    status: resolveStatusCode(cliOptions.status ?? rawConfig.status ?? ''),
    delay: cliOptions.delay ?? rawConfig.delay ?? DEFAULT_DELAY_MS,
    maxPages: cliOptions.maxPages,
    debugJson: cliOptions.debugJson,
    enrichActiviteDeclaree: cliOptions.enrichActiviteDeclaree || rawConfig.enrichActiviteDeclaree || false,
    pagesScraped: 0,
  };
}

// ─── Pagination loop ───────────────────────────────────────────────────────────

async function fetchAllPages(nafCode, postalCode, keyword, legalForms, employeeCounts, options, seenSirens) {
  let page = 1;
  let totalPages = 1;
  let totalResults = null;
  let fetched = 0;

  do {
    console.error(`  Page ${page}...`);
    const responseData = await fetchApiPage(nafCode, postalCode, keyword, legalForms, employeeCounts, options.status, page);

    if (page === 1) {
      totalPages = responseData.total_pages ?? 1;
      totalResults = responseData.total_results ?? null;

      if (options.debugJson) {
        fs.writeFileSync(options.debugJson, JSON.stringify(responseData, null, 2), 'utf8');
        console.error(`  [debug] JSON brut écrit dans : ${options.debugJson}`);
      }

      const availableLabel = totalResults !== null ? ` / ${totalResults} disponible(s)` : '';
      console.error(`  → ${totalPages} page(s) disponible(s)${availableLabel}`);
    }

    const companies = parseCompaniesFromResponse(responseData, options.employeeCountsEtab ?? []);
    if (options.enrichActiviteDeclaree) {
      await enrichCompaniesWithActiviteDeclaree(companies);
    }
    const pageFetched = appendCompaniesToCsv(companies, options.output, seenSirens);
    fetched += pageFetched;
    options.pagesScraped = page;

    page++;
    if (page <= totalPages && page <= options.maxPages) {
      await sleep(options.delay);
    }
  } while (page <= totalPages && page <= options.maxPages);

  return { fetched, available: totalResults };
}

// ─── HTTP ─────────────────────────────────────────────────────────────────────

async function fetchApiPage(nafCode, postalCode, keyword, legalForms, employeeCounts, status, page) {
  return await executeApiGet(buildApiParams(nafCode, postalCode, keyword, legalForms, employeeCounts, status, page));
}

async function validateAndFilterLegalForms(legalForms) {
  if (legalForms.length === 0) return legalForms;
  try {
    await axios.get(API_BASE_URL, {
      params: { nature_juridique: legalForms.join(','), per_page: 1, page: 1 },
      timeout: 10000,
    });
    return legalForms;
  } catch (error) {
    if (error.response?.status === 400) {
      const validForms = filterValidLegalForms(legalForms, error.response.data);
      if (validForms !== null) {
        const removed = legalForms.filter(f => !validForms.includes(f));
        console.error(`  Avertissement : codes nature_juridique non reconnus dans le config, ignorés : ${removed.join(', ')}.`);
        return validForms;
      }
    }
    return legalForms;
  }
}

function filterValidLegalForms(submittedForms, errorResponseData) {
  const errorMessage = typeof errorResponseData === 'object'
    ? (errorResponseData.erreur ?? '')
    : String(errorResponseData);
  if (!errorMessage.includes('nature_juridique')) return null;
  const match = errorMessage.match(/\[([^\]]+)\]/);
  if (!match) return null;
  const validCodes = match[1].split(',').map(s => s.trim().replace(/'/g, ''));
  return submittedForms.filter(f => validCodes.includes(f));
}

async function executeApiGet(params) {
  try {
    const response = await axios.get(API_BASE_URL, { params, timeout: 30000 });
    return response.data;
  } catch (error) {
    if (error.response) {
      const httpStatus = error.response.status;
      if (httpStatus === 429) {
        console.error(`Erreur 429 : trop de requêtes. Augmentez --delay.`);
      } else {
        const responseBody = typeof error.response.data === 'object'
          ? JSON.stringify(error.response.data)
          : String(error.response.data).slice(0, 300);
        console.error(`Erreur HTTP ${httpStatus} lors de la requête : ${API_BASE_URL}`);
        console.error(`  Réponse serveur : ${responseBody}`);
      }
    } else {
      console.error(`Erreur réseau : ${error.message}`);
    }
    throw error;
  }
}

function buildApiParams(nafCode, postalCode, keyword, legalForms, employeeCounts, status, page) {
  const params = {
    activite_principale: nafCode,
    code_postal: postalCode,
    per_page: PER_PAGE,
    page,
  };
  if (keyword) params.q = keyword;
  if (status) params.etat_administratif = status;
  if (legalForms && legalForms.length > 0) params.nature_juridique = legalForms.join(',');
  if (employeeCounts && employeeCounts.length > 0) params.tranche_effectif_salarie = employeeCounts.join(',');
  return params;
}

// ─── Response parsing ─────────────────────────────────────────────────────────

function parseCompaniesFromResponse(responseData, employeeCountsEtab = []) {
  const results = responseData?.results ?? [];
  return results
    .map(result => parseCompanyFromResult(result, employeeCountsEtab))
    .filter(Boolean);
}

function parseCompanyFromResult(result, employeeCountsEtab = []) {
  const matchingEtabs = result.matching_etablissements ?? [];
  const openMatchingEtab = matchingEtabs.find(e => e.etat_administratif === ESTABLISHMENT_ACTIVE_CODE);

  if (matchingEtabs.length > 0 && !openMatchingEtab) {
    return null;
  }

  const displayEtab = openMatchingEtab ?? result.siege;
  const estSiege = displayEtab?.est_siege ?? true;
  const nafCode = result.activite_principale || '';
  const trancheCode = result.tranche_effectif_salarie ?? '';
  const etabTrancheCode = displayEtab?.tranche_effectif_salarie ?? '';

  if (employeeCountsEtab.length > 0 && !employeeCountsEtab.includes(etabTrancheCode)) {
    return null;
  }

  return {
    siren: result.siren || '',
    nom: result.nom_complet || result.nom_raison_sociale || '',
    nom_raison_sociale: result.nom_raison_sociale || result.nom_complet || '',
    code_naf: nafCode,
    naf_description: NAF_LABELS[nafCode] ?? '',
    activite_declaree: '',
    adresse: displayEtab?.adresse || '',
    est_siege_social: estSiege ? 'Oui' : 'Non',
    nombre_etablissement: matchingEtabs.filter(e => e.etat_administratif === ESTABLISHMENT_ACTIVE_CODE).length,
    tranche_effectif_entreprise: EMPLOYEE_COUNT_LABELS[trancheCode] ?? trancheCode,
    tranche_effectif_etablissement: EMPLOYEE_COUNT_LABELS[etabTrancheCode] ?? etabTrancheCode,
    url: result.siren ? `${ANNUAIRE_BASE_URL}/${result.siren}` : '',
    societe_url: result.siren ? `${SOCIETE_COM_BASE_URL}/${buildSocieteComSlug(result.nom_raison_sociale || result.nom_complet || '')}-${result.siren}.html` : '',
    site_web: '',
  };
}

// ─── CSV output ───────────────────────────────────────────────────────────────

const CSV_HEADER = 'nom,code_naf,naf_description,activite_declaree,adresse,est_siege_social,nombre_etablissement,tranche_effectif_entreprise,tranche_effectif_etablissement,url,societe_url,site_web';

function writeCsvHeader(outputPath) {
  if (outputPath) {
    fs.writeFileSync(outputPath, CSV_HEADER + '\n', 'utf8');
  } else {
    process.stdout.write(CSV_HEADER + '\n');
  }
}

function appendCompaniesToCsv(companies, outputPath, seenSirens) {
  const newCompanies = seenSirens
    ? companies.filter(c => {
        if (!c.siren || seenSirens.has(c.siren)) return false;
        seenSirens.add(c.siren);
        return true;
      })
    : companies;
  if (newCompanies.length === 0) return 0;
  const rows = newCompanies.map(buildCsvRow).join('\n') + '\n';
  if (outputPath) {
    fs.appendFileSync(outputPath, rows, 'utf8');
  } else {
    process.stdout.write(rows);
  }
  return newCompanies.length;
}

function buildCsvRow(company) {
  return [
    escapeField(company.nom),
    escapeField(company.code_naf),
    escapeField(company.naf_description),
    escapeField(company.activite_declaree),
    escapeField(company.adresse),
    escapeField(company.est_siege_social),
    escapeField(company.nombre_etablissement),
    escapeField(company.tranche_effectif_entreprise),
    escapeField(company.tranche_effectif_etablissement),
    escapeField(company.url),
    escapeField(company.societe_url),
    escapeField(company.site_web),
  ].join(',');
}

function escapeField(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return '"' + str.replace(/"/g, '""') + '"';
  }
  return str;
}

function buildCsvRowFromFields(fields) {
  return fields.map(escapeField).join(',');
}

function parseCsvLine(line) {
  const fields = [];
  let i = 0;
  while (i <= line.length) {
    if (i === line.length) break;
    if (line[i] === '"') {
      i++;
      let value = '';
      while (i < line.length) {
        if (line[i] === '"' && line[i + 1] === '"') {
          value += '"';
          i += 2;
        } else if (line[i] === '"') {
          i++;
          break;
        } else {
          value += line[i++];
        }
      }
      fields.push(value);
      if (line[i] === ',') i++;
    } else {
      const commaIdx = line.indexOf(',', i);
      if (commaIdx === -1) {
        fields.push(line.slice(i));
        break;
      }
      fields.push(line.slice(i, commaIdx));
      i = commaIdx + 1;
    }
  }
  return fields;
}

// ─── Societe.com enrichment ──────────────────────────────────────────────────

function buildSocieteComSlug(nom) {
  return nom
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-');
}

function isDirectoryUrl(url) {
  return DIRECTORY_DOMAINS.some(d => url.includes(d));
}

function extractDomainFromUrl(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch (_) {
    return null;
  }
}

function extractCityFromAdresse(adresse) {
  const match = adresse.match(/\d{5}\s+([A-Z][A-Z\s-]+)$/);
  if (!match) return '';
  return match[1].trim().split(/\s+/)[0];
}

function extractDomainKeywords(domaine) {
  return (domaine || '').split(/[\s,()]+/).slice(0, 4).join(' ');
}

function matchesCompanyName(domain, nom) {
  const tokens = nom.toUpperCase()
    .split(/[\s\-_().\/&+]+/)
    .filter(t => t.length > 2 && !COMPANY_NAME_STOP_WORDS.has(t));
  const domainRoot = domain.toUpperCase().replace(/\.[A-Z]+$/, '').replace(/\.[A-Z]+$/, '');
  return tokens.some(t => domainRoot.includes(t));
}

async function searchCompanyWebsite(nom, adresse, domaine) {
  const city = extractCityFromAdresse(adresse);
  const keywords = extractDomainKeywords(domaine);
  const query = [nom, city, keywords].filter(Boolean).join(' ');

  try {
    const res = await axios.post(DUCKDUCKGO_LITE_URL, `q=${encodeURIComponent(query)}`, {
      timeout: 15000,
      responseType: 'arraybuffer',
      headers: {
        'User-Agent': 'Mozilla/5.0',
        'Content-Type': 'application/x-www-form-urlencoded',
        'Accept-Language': 'fr-FR,fr;q=0.9',
      },
    });
    const html = Buffer.from(res.data).toString('utf8');
    const $ = cheerio.load(html);

    let found = null;
    $('a[href]').each((_, el) => {
      if (found) return;
      const href = $(el).attr('href');
      if (!href || !href.startsWith('http') || isDirectoryUrl(href)) return;
      const domain = extractDomainFromUrl(href);
      if (domain && matchesCompanyName(domain, nom)) {
        found = domain;
      }
    });
    return found;
  } catch (_) {
    return null;
  }
}

async function fetchActiviteDeclareeFromUrl(url) {
  try {
    const response = await axios.get(url, {
      timeout: 10000,
      responseType: 'arraybuffer',
      headers: { 'User-Agent': 'Mozilla/5.0', 'Accept-Language': 'fr-FR,fr;q=0.9' },
    });
    const html = Buffer.from(response.data).toString('latin1');
    const $ = cheerio.load(html);
    let activite = null;
    $('dt').each((_, dt) => {
      if (activite !== null) return;
      if (/activit.*d.clar/i.test($(dt).text())) {
        activite = $(dt).next('dd').clone().find('template, button').remove().end().text().trim().replace(/\s+/g, ' ');
      }
    });
    return activite ?? '';
  } catch (_) {
    return '';
  }
}

async function fetchActiviteDeclaree(nom, siren) {
  const slug = buildSocieteComSlug(nom);
  return fetchActiviteDeclareeFromUrl(`${SOCIETE_COM_BASE_URL}/${slug}-${siren}.html`);
}

async function enrichCompaniesWithActiviteDeclaree(companies) {
  for (let i = 0; i < companies.length; i++) {
    companies[i].activite_declaree = await fetchActiviteDeclaree(
      companies[i].nom_raison_sociale || companies[i].nom,
      companies[i].siren
    );
    if (i < companies.length - 1) {
      await sleep(SOCIETE_COM_DELAY_MS);
    }
  }
}

// ─── Utilities ────────────────────────────────────────────────────────────────

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function printSummary(count, pages, available) {
  const availableLabel = available !== null && available !== undefined ? ` (${available} disponible(s))` : '';
  console.error(`\nTerminé : ${count} entreprise(s) récupérée(s)${availableLabel} sur ${pages} page(s).`);
}

// ─── Run ──────────────────────────────────────────────────────────────────────

main().catch(error => {
  console.error('Erreur fatale :', error.message);
  process.exit(1);
});
