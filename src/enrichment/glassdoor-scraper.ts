import { chromium } from 'playwright-extra';
import StealthPlugin from 'puppeteer-extra-plugin-stealth';
import type { Browser, BrowserContext, Page } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GlassdoorInfo, IGlassdoorScraper } from '../types';
import { sleep } from '../utils/sleep';
import {
  GLASSDOOR_AUTOSUGGEST_URL,
  GLASSDOOR_BASE_URL,
  GLASSDOOR_CHALLENGE_RETRY_COUNT,
  GLASSDOOR_CHALLENGE_RETRY_DELAY_MS,
  GLASSDOOR_COMPANY_URL_TEMPLATE,
  GLASSDOOR_CONTENT_TIMEOUT_MS,
  GLASSDOOR_MAX_AUTOCOMPLETE_RESULTS,
  GLASSDOOR_NAVIGATION_TIMEOUT_MS,
} from '../constants';

chromium.use(StealthPlugin());

const GLASSDOOR_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const GLASSDOOR_LOCALE = 'fr-FR';
const GLASSDOOR_VIEWPORT_WIDTH = 1366;
const GLASSDOOR_VIEWPORT_HEIGHT = 900;
// Threshold above which the autosuggest result is considered a match for
// the requested company name. 0 = empty intersection, 1 = full match.
const GLASSDOOR_NAME_MATCH_THRESHOLD = 0.5;
// Tokens stripped before comparing names — these add noise to matching and
// rarely appear inside Glassdoor's company labels.
const GLASSDOOR_NAME_STOP_WORDS: ReadonlySet<string> = new Set([
  'sas', 'sarl', 'sa', 'sci', 'snc', 'eurl', 'scm', 'sel', 'sasu',
  'de', 'du', 'la', 'le', 'les', 'et', 'en', 'au', 'aux', 'des',
  'group', 'groupe', 'france', 'holding',
]);
const GLASSDOOR_DEBUG_DUMP_LIMIT = 3;
const GLASSDOOR_DEBUG_DUMP_DIR = 'debug';
const GLASSDOOR_DEBUG_FILE_PREFIX = 'glassdoor-';
// Company-page selector that appears once Glassdoor finishes rendering the
// employer overview block. Used to wait for the page beyond the initial DOM
// and to detect that Cloudflare's interstitial has been replaced by the real
// content.
const GLASSDOOR_CONTENT_SELECTOR =
  '[data-test="employer-name"], [data-test="ei-rating"], h1[data-test="employer-header-name"]';
// Prompt shown to the user once the Chromium window is open, asking them to
// log in manually before the autosuggest + scraping loop begins. Using stderr
// keeps the prompt visible alongside the existing scraper logs.
const GLASSDOOR_MANUAL_LOGIN_PROMPT =
  '\n  Glassdoor : connectez-vous manuellement dans la fen\u00eatre Chromium ouverte,\n' +
  '             puis appuyez sur Entr\u00e9e pour d\u00e9marrer le scraping...\n';

interface AutosuggestMatch {
  url: string;
  label: string;
}

// Scrapes glassdoor.fr for a company's overall rating + reviews count.
// Strategy: hit the autosuggest endpoint to discover the employer page,
// then navigate to that URL and read structured data from the DOM.
// The browser is launched in headful mode (Cloudflare flags headless
// chromium with a high `cfBotScore` and returns 403 on the autosuggest API),
// and the user is prompted to log in manually before any scraping starts so
// authentication cookies are available to subsequent requests.
export class GlassdoorScraper implements IGlassdoorScraper {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private contextInitPromise: Promise<BrowserContext> | null = null;
  private debugDumpsRemaining: number = GLASSDOOR_DEBUG_DUMP_LIMIT;

  public async fetchGlassdoorInfo(nom: string): Promise<GlassdoorInfo | null> {
    if (!nom || nom.trim() === '') return null;
    let page: Page | null = null;
    try {
      page = await this.openPage();
      const match = await this.findCompanyMatch(page, nom);
      if (!match) return null;
      await this.navigateAndWait(page, match.url);
      return await this.extractGlassdoorInfoFromPage(page, match.url, nom);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`  Avertissement Glassdoor : ${message}`);
      return null;
    } finally {
      if (page) await page.close().catch(() => undefined);
    }
  }

  public async close(): Promise<void> {
    if (this.context) {
      await this.context.close().catch(() => undefined);
      this.context = null;
    }
    if (this.browser) {
      await this.browser.close().catch(() => undefined);
      this.browser = null;
    }
    this.contextInitPromise = null;
  }

  private async openPage(): Promise<Page> {
    const context = await this.ensureContext();
    return context.newPage();
  }

  private async ensureContext(): Promise<BrowserContext> {
    if (this.context) return this.context;
    if (!this.contextInitPromise) {
      this.contextInitPromise = this.initializeContext();
    }
    return this.contextInitPromise;
  }

  // Launches the browser headful and creates the context, then opens the
  // Glassdoor homepage and pauses until the user presses Enter in the
  // terminal. The pause window lets the user log in manually inside the
  // Chromium window so subsequent autosuggest + scraping calls inherit the
  // authenticated cookies. Runs at most once across concurrent callers.
  // Headful is required: Cloudflare flags headless chromium with
  // cfBotScore ≈ 96 and the autosuggest API returns 403 even with stealth.
  private async initializeContext(): Promise<BrowserContext> {
    this.browser = await chromium.launch({ headless: false });
    const context = await this.browser.newContext({
      userAgent: GLASSDOOR_USER_AGENT,
      locale: GLASSDOOR_LOCALE,
      viewport: { width: GLASSDOOR_VIEWPORT_WIDTH, height: GLASSDOOR_VIEWPORT_HEIGHT },
    });
    await this.openHomepageAndAwaitManualLogin(context);
    this.context = context;
    return context;
  }

  // Opens the Glassdoor homepage in a new tab so the user can log in there,
  // and blocks on stdin until they press Enter. The tab is then closed; the
  // context-level cookies (`cf_clearance`, session) survive in subsequent
  // pages, so authenticated requests work for the rest of the run.
  private async openHomepageAndAwaitManualLogin(context: BrowserContext): Promise<void> {
    const page = await context.newPage();
    try {
      await page.goto(`${GLASSDOOR_BASE_URL}/`, {
        waitUntil: 'domcontentloaded',
        timeout: GLASSDOOR_NAVIGATION_TIMEOUT_MS,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`  Avertissement Glassdoor : échec d'ouverture de la page d'accueil — ${message}`);
    }
    await this.waitForUserEnterKey();
    await page.close().catch(() => undefined);
  }

  // Resolves when the user presses Enter on stdin. Uses a one-shot listener
  // on the global stdin stream so we don't keep the process alive after the
  // resolution. Resumes/pauses stdin around the wait to avoid swallowing
  // unrelated input from later prompts.
  private async waitForUserEnterKey(): Promise<void> {
    process.stderr.write(GLASSDOOR_MANUAL_LOGIN_PROMPT);
    return new Promise<void>(resolve => {
      const onData = (): void => {
        process.stdin.removeListener('data', onData);
        process.stdin.pause();
        resolve();
      };
      process.stdin.resume();
      process.stdin.on('data', onData);
    });
  }

  // Calls the autosuggest endpoint from inside an active Glassdoor page so the
  // request inherits cookies (`cf_clearance`, session) and JS challenge state.
  // Calling the endpoint via `context.request.get` instead returns 403 because
  // Cloudflare flags it as out-of-band traffic.
  private async findCompanyMatch(page: Page, nom: string): Promise<AutosuggestMatch | null> {
    const autosuggestUrl = this.buildAutosuggestUrl(nom);
    const result = await this.fetchAutosuggestInPage(page, autosuggestUrl);
    if (!result.ok) {
      console.error(
        `  Avertissement Glassdoor : autosuggest HTTP ${result.status} pour "${nom}".`,
      );
      return null;
    }
    const candidates = this.parseAutosuggestCandidates(result.body);
    return this.selectBestMatch(candidates, nom);
  }

  // Ensures the page is on a Glassdoor URL (so cookies + CSP allow the call),
  // then performs an in-page `fetch` of the autosuggest endpoint. Returning a
  // plain object rather than a Response keeps the boundary serializable.
  private async fetchAutosuggestInPage(
    page: Page,
    autosuggestUrl: string,
  ): Promise<{ ok: boolean; status: number; body: string }> {
    if (!page.url().startsWith(GLASSDOOR_BASE_URL)) {
      try {
        await page.goto(`${GLASSDOOR_BASE_URL}/`, {
          waitUntil: 'domcontentloaded',
          timeout: GLASSDOOR_NAVIGATION_TIMEOUT_MS,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { ok: false, status: 0, body: message };
      }
    }
    try {
      return await page.evaluate(async (url: string) => {
        try {
          const response = await fetch(url, {
            method: 'GET',
            credentials: 'include',
            headers: { Accept: 'application/json, text/plain, */*' },
          });
          const body = await response.text();
          return { ok: response.ok, status: response.status, body };
        } catch (error) {
          return { ok: false, status: 0, body: String(error) };
        }
      }, autosuggestUrl);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, status: 0, body: message };
    }
  }

  // Glassdoor's public autocomplete endpoint: returns a JSON array of
  // `{ id, label, category, ... }` objects where `category === "company"`
  // indicates an employer result. URLs are not included; we build them from
  // the numeric id using `GLASSDOOR_COMPANY_URL_TEMPLATE` (Glassdoor resolves
  // the canonical URL by id and ignores the slug portion).
  private buildAutosuggestUrl(nom: string): string {
    const params = new URLSearchParams({
      autocomplete: 'true',
      maxEmployersForAutocomplete: String(GLASSDOOR_MAX_AUTOCOMPLETE_RESULTS),
      term: nom,
    });
    return `${GLASSDOOR_AUTOSUGGEST_URL}?${params.toString()}`;
  }

  // Parses the autocomplete JSON response. The endpoint returns either an
  // array of objects or an object with a `results`/`content` wrapper; we
  // support both shapes defensively.
  private parseAutosuggestCandidates(body: string): AutosuggestMatch[] {
    const trimmed = body.trim();
    if (trimmed === '') return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (_error) {
      return [];
    }
    const list = this.extractCandidateList(parsed);
    const matches: AutosuggestMatch[] = [];
    for (const item of list) {
      if (typeof item !== 'object' || item === null) continue;
      const match = this.buildMatchFromCandidate(item as Record<string, unknown>);
      if (match) matches.push(match);
    }
    return matches;
  }

  // The endpoint historically returns a bare array, but occasionally wraps
  // results under `results` / `content` / `employers` keys. Normalise all
  // shapes to a single array.
  private extractCandidateList(parsed: unknown): unknown[] {
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>;
      for (const key of ['results', 'content', 'employers', 'items']) {
        const value = record[key];
        if (Array.isArray(value)) return value;
      }
    }
    return [];
  }

  // A candidate is accepted when it exposes (a) a numeric id for URL
  // construction and (b) a readable label for name-similarity matching.
  // Items whose `category` is not "company" are filtered out so we never
  // return job titles or locations.
  private buildMatchFromCandidate(record: Record<string, unknown>): AutosuggestMatch | null {
    const category = this.firstStringField(record, ['category', 'type']);
    if (category && !category.toLowerCase().includes('company') && !category.toLowerCase().includes('employer')) {
      return null;
    }
    const id = this.coerceIdToString(record);
    const label = this.firstStringField(record, [
      'label', 'suggestion', 'name', 'employerName', 'employerShortName', 'text',
    ]);
    if (!id || !label) return null;
    return { url: this.buildCompanyUrl(label, id), label };
  }

  private coerceIdToString(record: Record<string, unknown>): string | null {
    for (const key of ['id', 'employerId', 'employerID']) {
      const value = record[key];
      if (typeof value === 'number' && Number.isFinite(value)) return String(value);
      if (typeof value === 'string' && value.trim() !== '') return value.trim();
    }
    return null;
  }

  private firstStringField(record: Record<string, unknown>, keys: readonly string[]): string | null {
    for (const key of keys) {
      const value = record[key];
      if (typeof value === 'string' && value.trim() !== '') return value;
    }
    return null;
  }

  // Builds the canonical company URL from a human-readable label and a
  // numeric id. Glassdoor redirects to the real slug using only the id, so
  // the slug portion is best-effort and kept ASCII-only.
  private buildCompanyUrl(label: string, id: string): string {
    return GLASSDOOR_COMPANY_URL_TEMPLATE
      .replace('{slug}', this.slugifyCompanyName(label))
      .replace('{id}', id);
  }

  private slugifyCompanyName(label: string): string {
    const slug = label
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    return slug === '' ? 'Company' : slug;
  }

  private selectBestMatch(candidates: readonly AutosuggestMatch[], nom: string): AutosuggestMatch | null {
    if (candidates.length === 0) return null;
    const targetTokens = this.tokenizeName(nom);
    if (targetTokens.size === 0) return candidates[0];
    let bestMatch: AutosuggestMatch | null = null;
    let bestScore = 0;
    for (const candidate of candidates) {
      const score = this.computeNameSimilarity(targetTokens, candidate.label);
      if (score > bestScore) {
        bestScore = score;
        bestMatch = candidate;
      }
    }
    if (bestMatch && bestScore >= GLASSDOOR_NAME_MATCH_THRESHOLD) return bestMatch;
    return null;
  }

  // Token Jaccard similarity between the target name and the candidate label.
  // 1.0 = identical token sets; 0.0 = disjoint token sets.
  private computeNameSimilarity(targetTokens: Set<string>, candidateLabel: string): number {
    const candidateTokens = this.tokenizeName(candidateLabel);
    if (candidateTokens.size === 0) return 0;
    let intersectionSize = 0;
    for (const token of candidateTokens) {
      if (targetTokens.has(token)) intersectionSize += 1;
    }
    const unionSize = targetTokens.size + candidateTokens.size - intersectionSize;
    if (unionSize === 0) return 0;
    return intersectionSize / unionSize;
  }

  private tokenizeName(name: string): Set<string> {
    const normalized = name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .trim();
    const tokens = normalized
      .split(/\s+/)
      .filter(token => token.length >= 2 && !GLASSDOOR_NAME_STOP_WORDS.has(token));
    return new Set(tokens);
  }

  // Navigates to the employer page and waits for the real content to render.
  // Cloudflare occasionally serves a "Un instant…" interactive challenge on
  // these pages even after manual login; the challenge auto-resolves within a
  // few seconds. We retry the whole navigation once if the content selector
  // never appears, which clears most stuck challenges.
  private async navigateAndWait(page: Page, url: string): Promise<void> {
    for (let attempt = 0; attempt <= GLASSDOOR_CHALLENGE_RETRY_COUNT; attempt++) {
      await page.goto(url, {
        waitUntil: 'domcontentloaded',
        timeout: GLASSDOOR_NAVIGATION_TIMEOUT_MS,
      });
      if (await this.waitForGlassdoorContent(page)) {
        if (attempt > 0) console.error(`  Glassdoor : challenge Cloudflare contourné pour ${url}.`);
        return;
      }
      if (attempt < GLASSDOOR_CHALLENGE_RETRY_COUNT) {
        console.error(`  Glassdoor : challenge Cloudflare détecté pour ${url} — nouvelle tentative...`);
        await sleep(GLASSDOOR_CHALLENGE_RETRY_DELAY_MS);
      } else {
        console.error(`  Avertissement Glassdoor : challenge Cloudflare non résolu pour ${url}.`);
      }
    }
  }

  // Resolves to true once the employer overview block is in the DOM, false
  // if the timeout elapses (typically while a Cloudflare challenge is shown).
  private async waitForGlassdoorContent(page: Page): Promise<boolean> {
    try {
      await page.locator(GLASSDOOR_CONTENT_SELECTOR).first().waitFor({
        state: 'attached',
        timeout: GLASSDOOR_CONTENT_TIMEOUT_MS,
      });
      return true;
    } catch (_error) {
      return false;
    }
  }

  // Extracts rating + reviews count using two complementary strategies:
  // 1. JSON-LD aggregateRating block (most stable, locale-agnostic).
  // 2. DOM data-test attributes as a fallback for pages without JSON-LD.
  private async extractGlassdoorInfoFromPage(
    page: Page,
    url: string,
    nom: string,
  ): Promise<GlassdoorInfo | null> {
    const fromJsonLd = await this.extractRatingFromJsonLd(page);
    const rating = fromJsonLd?.rating ?? (await this.extractRatingFromDom(page));
    const reviewsCount =
      fromJsonLd?.reviewsCount ?? (await this.extractReviewsCountFromDom(page));
    if (!rating && !reviewsCount) {
      await this.reportNoDataFound(page, nom);
      return null;
    }
    return {
      url,
      rating: rating ?? '',
      reviews_count: reviewsCount ?? '',
    };
  }

  private async extractRatingFromJsonLd(
    page: Page,
  ): Promise<{ rating: string | null; reviewsCount: string | null } | null> {
    const blocks = await page.locator('script[type="application/ld+json"]').allTextContents();
    for (const block of blocks) {
      const parsed = this.tryParseJson(block);
      const aggregate = this.findAggregateRating(parsed);
      if (!aggregate) continue;
      const rating = this.coerceToString(aggregate.ratingValue);
      const reviewsCount =
        this.coerceToString(aggregate.reviewCount) ?? this.coerceToString(aggregate.ratingCount);
      if (rating || reviewsCount) {
        return { rating, reviewsCount };
      }
    }
    return null;
  }

  private tryParseJson(raw: string): unknown {
    try {
      return JSON.parse(raw);
    } catch (_error) {
      return null;
    }
  }

  // Walks an arbitrary JSON-LD payload (object, array, or @graph wrapper) and
  // returns the first `aggregateRating` object it finds.
  private findAggregateRating(node: unknown): {
    ratingValue?: unknown;
    reviewCount?: unknown;
    ratingCount?: unknown;
  } | null {
    if (!node || typeof node !== 'object') return null;
    if (Array.isArray(node)) {
      for (const item of node) {
        const found = this.findAggregateRating(item);
        if (found) return found;
      }
      return null;
    }
    const record = node as Record<string, unknown>;
    if (record.aggregateRating && typeof record.aggregateRating === 'object') {
      return record.aggregateRating as {
        ratingValue?: unknown;
        reviewCount?: unknown;
        ratingCount?: unknown;
      };
    }
    for (const value of Object.values(record)) {
      const found = this.findAggregateRating(value);
      if (found) return found;
    }
    return null;
  }

  private coerceToString(value: unknown): string | null {
    if (value === null || value === undefined) return null;
    const stringValue = String(value).trim();
    return stringValue === '' ? null : stringValue;
  }

  private async extractRatingFromDom(page: Page): Promise<string | null> {
    const locator = page.locator('[data-test="rating"], [data-test="ei-rating"]').first();
    if ((await locator.count()) === 0) return null;
    const text = (await locator.textContent())?.trim() ?? '';
    const match = text.match(/([0-9]+[.,][0-9]+)/);
    if (!match) return null;
    return match[1].replace(',', '.');
  }

  private async extractReviewsCountFromDom(page: Page): Promise<string | null> {
    const locator = page
      .locator('[data-test="ei-rating-count"], [data-test="reviewCount"], a[href*="Reviews"]')
      .first();
    if ((await locator.count()) === 0) return null;
    const text = (await locator.textContent())?.trim() ?? '';
    const match = text.match(/([0-9][0-9.\s\u00a0]*)/);
    if (!match) return null;
    const digits = match[1].replace(/[^0-9]/g, '');
    return digits === '' ? null : digits;
  }

  private async reportNoDataFound(page: Page, nom: string): Promise<void> {
    if (this.debugDumpsRemaining <= 0) {
      console.error(`  Avertissement Glassdoor : aucune note trouvée pour "${nom}".`);
      return;
    }
    this.debugDumpsRemaining -= 1;
    const slug = this.buildDebugSlug(nom);
    const htmlPath = join(GLASSDOOR_DEBUG_DUMP_DIR, `${GLASSDOOR_DEBUG_FILE_PREFIX}${slug}.html`);
    const screenshotPath = join(
      GLASSDOOR_DEBUG_DUMP_DIR,
      `${GLASSDOOR_DEBUG_FILE_PREFIX}${slug}.png`,
    );
    try {
      await mkdir(GLASSDOOR_DEBUG_DUMP_DIR, { recursive: true });
      const html = await page.content();
      await writeFile(htmlPath, html, 'utf8');
      await page.screenshot({ path: screenshotPath, fullPage: true });
      console.error(
        `  Avertissement Glassdoor : aucune note trouvée pour "${nom}" — dump → ${htmlPath}`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`  Avertissement Glassdoor : échec du dump diagnostic pour "${nom}" : ${message}`);
    }
  }

  private buildDebugSlug(nom: string): string {
    return nom
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'unknown';
  }
}
