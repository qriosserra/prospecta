'use strict';

const axios = require('axios');
const fs = require('fs');

// ─── Constants ────────────────────────────────────────────────────────────────

const API_URL = 'https://www.societe.com/cgi-bin/finder-api?serp';
const SOCIETE_BASE_URL = 'https://www.societe.com';
const SEARCH_BASE_URL = 'https://www.societe.com/cgi-bin/search';
const AUTOCOMPLETE_ACTIVITIES_URL = 'https://www.societe.com/cgi-bin/ac-activities';
const DEFAULT_DELAY_MS = 1500;
const STATUS_OPEN = 'Ouvert';
const STATUS_CLOSED = 'Fermé';
const COMPANY_ITEM_CODE = 'c';
const STATUS_API_CODE_MAP = { ouvert: '0', fermé: '99', ferme: '99', ouv: '0' };

const HTML_REQUEST_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7',
  'Accept-Encoding': 'gzip, deflate, br',
  'Connection': 'keep-alive',
  'Upgrade-Insecure-Requests': '1',
};

const API_REQUEST_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/javascript, */*; q=0.01',
  'Accept-Language': 'fr-FR,fr;q=0.9,en-US;q=0.8,en;q=0.7',
  'Accept-Encoding': 'gzip, deflate, br',
  'Content-Type': 'application/x-www-form-urlencoded',
  'Connection': 'keep-alive',
  'X-Requested-With': 'XMLHttpRequest',
  'Origin': 'https://www.societe.com',
  'Sec-Fetch-Site': 'same-origin',
  'Sec-Fetch-Mode': 'cors',
  'Sec-Fetch-Dest': 'empty',
};

// ─── Entry point ──────────────────────────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2);

  if (args.includes('--help') || args.includes('-h')) {
    printUsage();
    process.exit(0);
  }

  const options = parseOptions(args);

  if (options.config) {
    await runConfigMode(options);
    return;
  }

  if (args.length < 2) {
    printUsage();
    process.exit(1);
  }

  const nafCode = normalizeNafCode(args[0]);
  const postalCode = args[1];
  const status = resolveStatusCode(options.status ?? '');
  const delay = options.delay ?? DEFAULT_DELAY_MS;
  const effectiveOptions = { ...options, status, delay };

  console.error(`Scraping societe.com : NAF=${nafCode}, CP=${postalCode}, statut="${status !== '' ? status : 'tous'}"`);

  const sessionCookie = await initSession(nafCode, postalCode, status);
  writeCsvHeader(effectiveOptions.output);
  const { fetched, available } = await scrapeAllPages(nafCode, postalCode, sessionCookie, effectiveOptions);

  printSummary(fetched, effectiveOptions.pagesScraped, available);
}

function printUsage() {
  console.error('Usage: node scraper.js <NAF_CODE> <CODE_POSTAL> [options]');
  console.error('       node scraper.js --config <fichier.json> [options]');
  console.error('  --config <file>   Fichier JSON multi-recherche (NAF × codes postaux)');
  console.error('  --output <file>   Fichier CSV de sortie (défaut : stdout)');
  console.error('  --status <val>    Filtre statut : 0=Ouvert, 99=Fermé, vide=tous (défaut : vide)');
  console.error('  --delay <ms>      Délai entre requêtes en ms (défaut : 1500)');
  console.error('  --max-pages <n>   Limite de pages à scraper (défaut : illimité)');
  console.error('  --debug-html <f>  Écrit le JSON brut de la 1ère réponse API dans <f> pour diagnostic');
}

// ─── Argument parsing ─────────────────────────────────────────────────────────

function resolveStatusCode(status) {
  if (!status) return '';
  return STATUS_API_CODE_MAP[status.toLowerCase()] ?? status;
}

function normalizeNafCode(code) {
  return code.replace('.', '').toUpperCase();
}

function parseOptions(args) {
  const options = {
    config: null,
    output: null,
    status: null,
    delay: null,
    maxPages: Infinity,
    pagesScraped: 0,
    debugHtml: null,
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
      case '--debug-html':
        options.debugHtml = args[++i];
        break;
    }
  }

  return options;
}

// ─── Config mode ──────────────────────────────────────────────────────────────

async function runConfigMode(cliOptions) {
  const config = loadConfig(cliOptions.config, cliOptions);
  const nafCodes = await resolveNafCodes(config);

  if (nafCodes.length === 0) {
    throw new Error('Aucun code NAF résolu. Vérifiez "nafCodes" et "nafPrefixes" dans le fichier de config.');
  }

  const locations = [...config.postalCodes, ...config.communes];
  const employeeCounts = config.employeeCounts.length > 0 ? config.employeeCounts : [''];
  const legalForms = config.legalForms.length > 0 ? ['', ...config.legalForms] : [''];
  const keywords = config.keywords.length > 0 ? config.keywords : [''];

  const combinations = nafCodes.flatMap(naf =>
    locations.flatMap(loc =>
      employeeCounts.flatMap(emp =>
        legalForms.flatMap(lf =>
          keywords.map(kw => ({ naf, loc, emp, lf, kw }))
        )
      )
    )
  );
  const totalCombinations = combinations.length;

  const dimensionSummary = [
    `${nafCodes.length} NAF`,
    `${locations.length} lieu(x)`,
    config.employeeCounts.length > 0 ? `${employeeCounts.length} tranche(s) d'effectif` : null,
    config.legalForms.length > 0 ? `${config.legalForms.length} forme(s) juridique (+ passe non filtrée)` : null,
    config.keywords.length > 0 ? `${keywords.length} mot(s)-clé` : null,
  ].filter(Boolean).join(' × ');
  console.error(`\nMode multi-recherche : ${dimensionSummary} = ${totalCombinations} recherche(s).`);

  const sessionCookie = await initSession(nafCodes[0], locations[0], config.status);
  writeCsvHeader(config.output);

  const seenSirens = new Set();
  let grandTotal = 0;
  let grandTotalAvailable = 0;
  for (let i = 0; i < combinations.length; i++) {
    const { naf, loc, emp, lf, kw } = combinations[i];
    const filterLabel = [emp && `eff=${emp}`, lf && `forme=${lf}`, kw && `kw="${kw}"`].filter(Boolean).join(' ');
    console.error(`\n[${i + 1}/${totalCombinations}] NAF=${naf} lieu=${loc}${filterLabel ? ' ' + filterLabel : ''}...`);
    const searchOptions = { ...config, employeeCount: emp, legalForm: lf, keyword: kw, pagesScraped: 0 };
    try {
      const { fetched, available } = await scrapeAllPages(naf, loc, sessionCookie, searchOptions, seenSirens);
      grandTotal += fetched;
      const availableIsRelevant = config.legalForms.length === 0 || lf !== '';
      if (available !== null && availableIsRelevant) grandTotalAvailable += available;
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

  const hasPostalCodes = rawConfig.postalCodes && rawConfig.postalCodes.length > 0;
  const hasCommunes = rawConfig.communes && rawConfig.communes.length > 0;
  if (!hasPostalCodes && !hasCommunes) {
    throw new Error('Le fichier de config doit contenir au moins un lieu dans "postalCodes" ou "communes".');
  }
  if ((!rawConfig.nafCodes || rawConfig.nafCodes.length === 0) && (!rawConfig.nafPrefixes || rawConfig.nafPrefixes.length === 0)) {
    throw new Error('Le fichier de config doit contenir au moins un code NAF dans "nafCodes" ou un préfixe dans "nafPrefixes".');
  }

  return {
    nafCodes: rawConfig.nafCodes || [],
    nafPrefixes: rawConfig.nafPrefixes || [],
    postalCodes: rawConfig.postalCodes || [],
    communes: rawConfig.communes || [],
    employeeCounts: rawConfig.employeeCounts || [],
    legalForms: rawConfig.legalForms || [],
    keywords: rawConfig.keywords || [],
    output: cliOptions.output ?? rawConfig.output ?? null,
    status: resolveStatusCode(cliOptions.status ?? rawConfig.status ?? ''),
    delay: cliOptions.delay ?? rawConfig.delay ?? DEFAULT_DELAY_MS,
    maxPages: cliOptions.maxPages,
    debugHtml: cliOptions.debugHtml,
    pagesScraped: 0,
  };
}

async function resolveNafCodes(config) {
  const explicitCodes = (config.nafCodes || []).map(normalizeNafCode);
  const codesFromPrefixes = await expandNafPrefixes(config.nafPrefixes || []);
  return [...new Set([...explicitCodes, ...codesFromPrefixes])];
}

async function expandNafPrefixes(prefixes) {
  const resolvedCodes = [];
  for (const prefix of prefixes) {
    const normalizedPrefix = normalizeNafCode(prefix);
    console.error(`  Résolution du préfixe NAF "${normalizedPrefix}"...`);
    try {
      const response = await axios.get(AUTOCOMPLETE_ACTIVITIES_URL, {
        params: { q: normalizedPrefix },
        headers: HTML_REQUEST_HEADERS,
        timeout: 10000,
      });
      const items = Array.isArray(response.data) ? response.data : [];
      const codes = items
        .map(item => item.value || item.code || item.id || '')
        .map(code => normalizeNafCode(String(code)))
        .filter(code => code.length > 0 && code.startsWith(normalizedPrefix));
      console.error(`    → ${codes.length} code(s) trouvé(s) pour "${normalizedPrefix}"`);
      resolvedCodes.push(...codes);
    } catch (error) {
      console.error(`    Avertissement : échec de la résolution du préfixe "${normalizedPrefix}" : ${error.message}`);
    }
  }
  return resolvedCodes;
}

// ─── Scraping loop ────────────────────────────────────────────────────────────

async function scrapeAllPages(nafCode, location, sessionCookie, options, seenSirens) {
  console.error(`  Page 1...`);

  const body = buildApiRequestBody(nafCode, location, options.status, options.employeeCount, options.keyword, options.legalForm);
  const referer = buildSearchReferer(nafCode, location, options.status, options.keyword);
  const responseData = await fetchApiResults(body, referer, sessionCookie, 0, options.delay);

  if (options.debugHtml) {
    fs.writeFileSync(options.debugHtml, JSON.stringify(responseData, null, 2), 'utf8');
    console.error(`  [debug] JSON brut écrit dans : ${options.debugHtml}`);
  }

  const available = responseData?.stats?.c ?? null;
  const companies = parseCompanies(responseData, 0);
  const clientSideForms = !options.legalForm ? options.legalForms : [];
  const legalFiltered = filterCompaniesByLegalForm(companies, clientSideForms);
  const fetched = appendCompaniesToCsv(legalFiltered, options.output, seenSirens);

  options.pagesScraped = 1;

  const availableLabel = available !== null ? ` sur ${available} disponible(s)` : '';
  console.error(`  → ${fetched} résultat(s) récupéré(s)${availableLabel}`);

  return { fetched, available };
}

function buildSearchReferer(nafCode, location, status, keyword) {
  const params = new URLSearchParams({ ftAnaf: nafCode, ftLplace: location, ftAstatus: status, q: keyword ?? '' });
  return `${SEARCH_BASE_URL}?${params.toString()}`;
}

function buildApiRequestBody(nafCode, location, status, employeeCount, keyword, legalForm) {
  const params = new URLSearchParams({ ftAnaf: nafCode, ftLplace: location, ftT: 'c', q: keyword ?? '' });
  if (status !== '') params.set('ftAstatus', status);
  if (employeeCount) params.set('ftAnbsalaries', employeeCount);
  if (legalForm) params.append('ftJlegal', legalForm);
  return params;
}

function buildApiUrl(offset) {
  return offset > 0 ? `${API_URL}&nbR=${offset}` : API_URL;
}

// ─── HTTP ─────────────────────────────────────────────────────────────────────

async function initSession(nafCode, postalCode, status) {
  const referer = buildSearchReferer(nafCode, postalCode, status);
  console.error('  Initialisation de la session...');
  try {
    const response = await axios.get(referer, { headers: HTML_REQUEST_HEADERS, timeout: 30000 });
    const rawCookies = response.headers['set-cookie'] || [];
    const cookieHeader = rawCookies.map(cookie => cookie.split(';')[0]).join('; ');
    console.error(`  Session obtenue (${rawCookies.length} cookie(s)).`);
    return cookieHeader;
  } catch (error) {
    console.error(`  Avertissement : impossible d'initialiser la session : ${error.message}`);
    return '';
  }
}

async function fetchApiResults(body, referer, sessionCookie, offset, currentDelay) {
  const url = buildApiUrl(offset);
  try {
    const headers = { ...API_REQUEST_HEADERS, 'Referer': referer };
    if (sessionCookie) headers['Cookie'] = sessionCookie;
    const response = await axios.post(url, body.toString(), {
      headers,
      timeout: 30000,
    });
    return response.data;
  } catch (error) {
    if (error.response) {
      const status = error.response.status;
      if (status === 429 || status === 503) {
        console.error(`Erreur ${status} : trop de requêtes. Augmentez --delay (actuellement ${currentDelay}ms).`);
      } else {
        const body = typeof error.response.data === 'object'
          ? JSON.stringify(error.response.data)
          : String(error.response.data).slice(0, 300);
        console.error(`Erreur HTTP ${status} lors de la requête : ${API_URL}`);
        console.error(`  Réponse serveur : ${body}`);
      }
    } else {
      console.error(`Erreur réseau : ${error.message}`);
    }
    throw error;
  }
}

// ─── JSON parsing ─────────────────────────────────────────────────────────────

function parseCompanies(responseData, positionOffset) {
  const items = responseData?.data?.companies ?? [];
  return items.map((item, index) => parseCompanyFromJson(item, positionOffset + index + 1));
}

function parseCompanyFromJson(item, position) {
  return {
    position,
    nom: item.label || '',
    siren: item.id || '',
    activite: item.activity || '',
    adresse: item.location || '',
    statut: resolveCompanyStatus(item),
    url: resolveCompanyUrl(item.url),
    legal: item.legal || '',
    site_web: '',
  };
}

function filterCompaniesByLegalForm(companies, legalForms) {
  if (!legalForms || legalForms.length === 0) return companies;
  return companies.filter(c => legalForms.includes(c.legal));
}

function resolveCompanyStatus(item) {
  if (item.status === 0) return STATUS_OPEN;
  if (item.proceeding) return item.proceeding;
  return STATUS_CLOSED;
}

function resolveCompanyUrl(rawUrl) {
  if (!rawUrl) return '';
  if (rawUrl.startsWith('http')) return rawUrl;
  return SOCIETE_BASE_URL + rawUrl;
}

// ─── CSV output ───────────────────────────────────────────────────────────────

const CSV_HEADER = 'position,nom,siren,activite,adresse,statut,url,site_web';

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
    company.position,
    escapeField(company.nom),
    company.siren,
    escapeField(company.activite),
    escapeField(company.adresse),
    escapeField(company.statut),
    escapeField(company.url),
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
