import { chromium } from 'playwright-extra';
import StealthPlugin from 'puppeteer-extra-plugin-stealth';
import type { Browser, BrowserContext, Locator, Page } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { CompanyContactInfo, IPappersScraper } from '../types';
import { sleep } from '../utils/sleep';
import {
  PAPPERS_BASE_URL,
  PAPPERS_LOGIN_TIMEOUT_MS,
  PAPPERS_LOGIN_URL,
  PAPPERS_NAVIGATION_TIMEOUT_MS,
  PAPPERS_NETWORK_IDLE_TIMEOUT_MS,
} from '../constants';

const PAPPERS_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const PAPPERS_LOCALE = 'fr-FR';
const PAPPERS_VIEWPORT_WIDTH = 1366;
const PAPPERS_VIEWPORT_HEIGHT = 900;
const PAPPERS_SITE_LABEL_REGEX = /^sites?\s+(internet|web)\s*:?$/i;
const PAPPERS_EXTERNAL_LINK_SELECTOR = 'a[href^="http"]';
const PAPPERS_LABEL_ANCESTOR_MAX_DEPTH = 5;
// Joins multiple websites returned by Pappers into a single CSV field.
const PAPPERS_DOMAIN_SEPARATOR = '; ';
const PAPPERS_TELEPHONE_LINK_SELECTOR = 'a[href^="tel:"]';
const PAPPERS_EMAIL_LINK_SELECTOR = 'a[href^="mailto:"]';
const PAPPERS_LINKEDIN_DOMAIN = 'linkedin.com';
const PAPPERS_FACEBOOK_DOMAIN = 'facebook.com';
const PAPPERS_X_DOMAIN = 'x.com';
const PAPPERS_TWITTER_DOMAIN = 'twitter.com';
// Selector that only appears on the real Pappers company page (never on the
// Cloudflare interstitial). Used to detect that the actual page loaded.
const PAPPERS_CONTENT_SELECTOR = '#activite, #etablissements';
const PAPPERS_CONTENT_TIMEOUT_MS = 20000;
// Number of additional attempts after the first navigation if the Pappers
// content never appears (typically because Cloudflare blocks us).
const PAPPERS_CHALLENGE_RETRY_COUNT = 1;
const PAPPERS_CHALLENGE_RETRY_DELAY_MS = 3000;
const PAPPERS_DEBUG_DUMP_LIMIT = 3;
const PAPPERS_DEBUG_DUMP_DIR = 'debug';
const PAPPERS_DEBUG_FILE_PREFIX = 'pappers-';
const PAPPERS_EMAIL_ENV_VAR = 'PAPPERS_EMAIL';
const PAPPERS_PASSWORD_ENV_VAR = 'PAPPERS_PASSWORD';
const PAPPERS_EMAIL_INPUT_SELECTOR =
  'input[type="email"], input[name="email"], input[id*="email" i]';
const PAPPERS_PASSWORD_INPUT_SELECTOR = 'input[type="password"]';
const PAPPERS_CONTINUE_BUTTON_REGEX = /continuer/i;
const PAPPERS_SUBMIT_BUTTON_REGEX = /se\s*connecter|connexion|^\s*connecter\s*$/i;
const PAPPERS_MICROSOFT_BUTTON_REGEX = /microsoft/i;
const PAPPERS_INTERNAL_DOMAINS: readonly string[] = [
  'pappers.fr',
  'gouv.fr',
  'inpi.fr',
  'bodacc',
  'linkedin.com',
  'facebook.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'youtube.com',
  'google.com',
];
// Substrings that identify hrefs pointing to Pappers itself rather than the
// company being scraped (share buttons, Pappers' own social accounts). The
// single token 'pappers' covers `?u=https://www.pappers.fr/`, `get_pappers`,
// and `/company/pappers/`.
const PAPPERS_SOCIAL_FALSE_POSITIVE_SUBSTRINGS: readonly string[] = ['pappers'];

chromium.use(StealthPlugin());

// Scrapes pappers.fr behind Cloudflare via a single Playwright Chromium instance.
// The browser is launched lazily on the first call and must be closed explicitly via close().
export class PappersScraper implements IPappersScraper {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private contextInitPromise: Promise<BrowserContext> | null = null;
  private debugDumpsRemaining: number = PAPPERS_DEBUG_DUMP_LIMIT;
  private loginAttempted: boolean = false;
  private authenticated: boolean = false;

  public async fetchWebsite(nom: string, siren: string): Promise<CompanyContactInfo | null> {
    if (!siren) return null;
    const url = this.buildPappersUrl(nom, siren);
    let page: Page | null = null;
    try {
      page = await this.openPage();
      await this.navigateAndWait(page, url);
      return await this.extractCompanyInfoFromPage(page, nom, siren);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`  Avertissement Pappers : ${message}`);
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
    this.loginAttempted = false;
    this.authenticated = false;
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

  // Launches the browser, creates the context, runs the login flow, then
  // publishes `this.context`. Runs at most once; concurrent callers await
  // the same promise so they all observe a fully-authenticated context.
  private async initializeContext(): Promise<BrowserContext> {
    this.browser = await chromium.launch({ headless: true });
    const context = await this.browser.newContext({
      userAgent: PAPPERS_USER_AGENT,
      locale: PAPPERS_LOCALE,
      viewport: { width: PAPPERS_VIEWPORT_WIDTH, height: PAPPERS_VIEWPORT_HEIGHT },
    });
    await this.loginIfCredentialsAvailable(context);
    this.context = context;
    return context;
  }

  private async loginIfCredentialsAvailable(context: BrowserContext): Promise<void> {
    if (this.loginAttempted) return;
    this.loginAttempted = true;
    const email = process.env[PAPPERS_EMAIL_ENV_VAR];
    const password = process.env[PAPPERS_PASSWORD_ENV_VAR];
    if (!email || !password) {
      console.error(
        `  Avertissement Pappers : ${PAPPERS_EMAIL_ENV_VAR}/${PAPPERS_PASSWORD_ENV_VAR} non définis — scraping anonyme (site web masqué par Pappers).`,
      );
      return;
    }
    const page = await context.newPage();
    try {
      await page.goto(PAPPERS_LOGIN_URL, {
        waitUntil: 'domcontentloaded',
        timeout: PAPPERS_NAVIGATION_TIMEOUT_MS,
      });
      const emailInput = page.locator(PAPPERS_EMAIL_INPUT_SELECTOR).first();
      await emailInput.fill(email, { timeout: PAPPERS_LOGIN_TIMEOUT_MS });
      await page
        .getByRole('button', { name: PAPPERS_CONTINUE_BUTTON_REGEX })
        .first()
        .click({ timeout: PAPPERS_LOGIN_TIMEOUT_MS });
      const passwordInput = page.locator(PAPPERS_PASSWORD_INPUT_SELECTOR).first();
      await passwordInput.waitFor({ state: 'visible', timeout: PAPPERS_LOGIN_TIMEOUT_MS });
      await passwordInput.fill(password, { timeout: PAPPERS_LOGIN_TIMEOUT_MS });
      await page
        .getByRole('button', { name: PAPPERS_SUBMIT_BUTTON_REGEX })
        .filter({ hasNotText: PAPPERS_MICROSOFT_BUTTON_REGEX })
        .first()
        .click({ timeout: PAPPERS_LOGIN_TIMEOUT_MS });
      await page.waitForURL(url => !url.toString().includes('/connexion'), {
        timeout: PAPPERS_LOGIN_TIMEOUT_MS,
      });
      this.authenticated = true;
      console.error('  Connexion Pappers réussie.');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(
        `  Avertissement Pappers : échec de la connexion — ${message} — scraping anonyme.`,
      );
      await this.dumpLoginPage(page);
    } finally {
      await page.close().catch(() => undefined);
    }
  }

  private async dumpLoginPage(page: Page): Promise<void> {
    const htmlPath = join(PAPPERS_DEBUG_DUMP_DIR, `${PAPPERS_DEBUG_FILE_PREFIX}login.html`);
    const screenshotPath = join(PAPPERS_DEBUG_DUMP_DIR, `${PAPPERS_DEBUG_FILE_PREFIX}login.png`);
    try {
      await mkdir(PAPPERS_DEBUG_DUMP_DIR, { recursive: true });
      const html = await page.content();
      await writeFile(htmlPath, html, 'utf8');
      await page.screenshot({ path: screenshotPath, fullPage: true });
      console.error(`  Pappers : dump du formulaire de connexion → ${htmlPath}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`  Avertissement Pappers : échec du dump login : ${message}`);
    }
  }

  // Navigates to `url`, then waits for the real Pappers content to appear.
  // If Cloudflare's interstitial blocks the page (no content in time), retries
  // a small number of times — most managed challenges auto-resolve via stealth
  // within a few seconds, but a fresh navigation often clears those that don't.
  private async navigateAndWait(page: Page, url: string): Promise<void> {
    for (let attempt = 0; attempt <= PAPPERS_CHALLENGE_RETRY_COUNT; attempt++) {
      await page.goto(url, {
        waitUntil: 'domcontentloaded',
        timeout: PAPPERS_NAVIGATION_TIMEOUT_MS,
      });
      if (await this.waitForPappersContent(page)) {
        if (attempt > 0) console.error(`  Pappers : challenge Cloudflare contourné pour ${url}.`);
        return;
      }
      if (attempt < PAPPERS_CHALLENGE_RETRY_COUNT) {
        console.error(`  Pappers : challenge Cloudflare détecté pour ${url} — nouvelle tentative...`);
        await sleep(PAPPERS_CHALLENGE_RETRY_DELAY_MS);
      } else {
        console.error(`  Avertissement Pappers : challenge Cloudflare non résolu pour ${url}.`);
      }
    }
  }

  // Resolves to true once the real Pappers company page is in the DOM, false
  // if the timeout elapses (typically while a Cloudflare challenge is shown).
  private async waitForPappersContent(page: Page): Promise<boolean> {
    try {
      await page.locator(PAPPERS_CONTENT_SELECTOR).first().waitFor({
        state: 'attached',
        timeout: PAPPERS_CONTENT_TIMEOUT_MS,
      });
      return true;
    } catch (_error) {
      return false;
    }
  }

  // Extracts every contact field we can find on the Pappers company page.
  // Returns null only when the page yielded no useful field at all (typically
  // because the page didn't load properly or doesn't expose any contact info).
  private async extractCompanyInfoFromPage(
    page: Page,
    nom: string,
    siren: string,
  ): Promise<CompanyContactInfo | null> {
    const sitesWeb = await this.extractSitesWeb(page);
    const telephone = await this.extractTelephone(page);
    const email = await this.extractEmail(page);
    const linkedinUrl = await this.extractSocialUrl(page, PAPPERS_LINKEDIN_DOMAIN);
    const facebookUrl = await this.extractSocialUrl(page, PAPPERS_FACEBOOK_DOMAIN);
    const xUrl = await this.extractXUrl(page);
    const hasAnyField =
      sitesWeb !== null ||
      telephone !== null ||
      email !== null ||
      linkedinUrl !== null ||
      facebookUrl !== null ||
      xUrl !== null;
    if (!hasAnyField) {
      await this.reportNoContactInfoFound(page, nom, siren);
      return null;
    }
    return {
      sites_web: sitesWeb,
      telephone,
      email,
      linkedin_url: linkedinUrl,
      facebook_url: facebookUrl,
      x_url: xUrl,
    };
  }

  private async extractSitesWeb(page: Page): Promise<string | null> {
    const labels = await page.getByText(PAPPERS_SITE_LABEL_REGEX).all();
    const uniqueDomains: string[] = [];
    const seenDomains = new Set<string>();
    for (const label of labels) {
      const hrefs = await this.findExternalLinksNearLabel(label);
      for (const href of hrefs) {
        const domain = this.normalizeDomain(href);
        if (domain && !seenDomains.has(domain)) {
          seenDomains.add(domain);
          uniqueDomains.push(domain);
        }
      }
    }
    if (uniqueDomains.length === 0) return null;
    return uniqueDomains.join(PAPPERS_DOMAIN_SEPARATOR);
  }

  // Returns the digits/+ of the first `tel:` link, or null if none.
  private async extractTelephone(page: Page): Promise<string | null> {
    const href = await this.firstHrefMatching(page, PAPPERS_TELEPHONE_LINK_SELECTOR);
    if (!href) return null;
    const raw = href.replace(/^tel:/i, '').trim();
    return raw === '' ? null : raw;
  }

  // Returns the address part of the first `mailto:` link, or null if none.
  private async extractEmail(page: Page): Promise<string | null> {
    const href = await this.firstHrefMatching(page, PAPPERS_EMAIL_LINK_SELECTOR);
    if (!href) return null;
    const withoutScheme = href.replace(/^mailto:/i, '').trim();
    const address = withoutScheme.split('?')[0];
    return address === '' ? null : address;
  }

  // Returns the href of the first `<a>` whose href contains `domain` and is
  // a real external profile link. Filters out non-http hrefs (e.g. `mailto:`
  // addresses that happen to contain the domain as a substring, like
  // `contact@learnybox.com` matching `x.com`) and hrefs pointing at Pappers
  // itself (share buttons, Pappers' own social accounts).
  private async extractSocialUrl(page: Page, domain: string): Promise<string | null> {
    const links = await page.locator(`a[href*="${domain}"]`).all();
    for (const link of links) {
      const href = await link.getAttribute('href');
      if (!href || href.trim() === '') continue;
      if (!href.startsWith('http')) continue;
      if (this.isSocialFalsePositive(href)) continue;
      return href;
    }
    return null;
  }

  private isSocialFalsePositive(href: string): boolean {
    const lowerHref = href.toLowerCase();
    return PAPPERS_SOCIAL_FALSE_POSITIVE_SUBSTRINGS.some(substring =>
      lowerHref.includes(substring),
    );
  }

  // X moved from twitter.com to x.com — accept either domain, prefer x.com.
  private async extractXUrl(page: Page): Promise<string | null> {
    const xHref = await this.extractSocialUrl(page, PAPPERS_X_DOMAIN);
    if (xHref) return xHref;
    return this.extractSocialUrl(page, PAPPERS_TWITTER_DOMAIN);
  }

  private async firstHrefMatching(page: Page, selector: string): Promise<string | null> {
    const link = page.locator(selector).first();
    if ((await link.count()) === 0) return null;
    const href = await link.getAttribute('href');
    return href && href.trim() !== '' ? href : null;
  }

  // Returns every external link found at the first ancestor depth that has
  // at least one. Stopping at the first fruitful depth avoids climbing up
  // to the whole page and capturing unrelated links.
  private async findExternalLinksNearLabel(label: Locator): Promise<string[]> {
    let ancestor: Locator = label;
    for (let depth = 0; depth < PAPPERS_LABEL_ANCESTOR_MAX_DEPTH; depth++) {
      const links = await ancestor.locator(PAPPERS_EXTERNAL_LINK_SELECTOR).all();
      const externalHrefs: string[] = [];
      for (const link of links) {
        const href = await link.getAttribute('href');
        if (href && !this.isInternalDomain(href)) externalHrefs.push(href);
      }
      if (externalHrefs.length > 0) return externalHrefs;
      ancestor = ancestor.locator('xpath=..');
    }
    return [];
  }

  private isInternalDomain(href: string): boolean {
    return PAPPERS_INTERNAL_DOMAINS.some(domain => href.includes(domain));
  }

  private async reportNoContactInfoFound(page: Page, nom: string, siren: string): Promise<void> {
    const authSuffix = this.authenticated ? '' : ' (non authentifié)';
    if (this.debugDumpsRemaining <= 0) {
      console.error(
        `  Avertissement Pappers : aucune info de contact trouvée pour ${nom} (${siren})${authSuffix}`,
      );
      return;
    }
    this.debugDumpsRemaining -= 1;
    const htmlPath = join(PAPPERS_DEBUG_DUMP_DIR, `${PAPPERS_DEBUG_FILE_PREFIX}${siren}.html`);
    const screenshotPath = join(PAPPERS_DEBUG_DUMP_DIR, `${PAPPERS_DEBUG_FILE_PREFIX}${siren}.png`);
    try {
      await mkdir(PAPPERS_DEBUG_DUMP_DIR, { recursive: true });
      const html = await page.content();
      await writeFile(htmlPath, html, 'utf8');
      await page.screenshot({ path: screenshotPath, fullPage: true });
      console.error(
        `  Avertissement Pappers : aucune info de contact trouvée pour ${nom} (${siren})${authSuffix} — dump → ${htmlPath}`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`  Avertissement Pappers : échec du dump diagnostic pour ${siren} : ${message}`);
    }
  }

  private normalizeDomain(url: string | null): string | null {
    if (!url) return null;
    try {
      return new URL(url).hostname.replace(/^www\./, '');
    } catch (_error) {
      return null;
    }
  }

  private buildPappersUrl(nom: string, siren: string): string {
    const slug = this.buildPappersSlug(nom);
    return `${PAPPERS_BASE_URL}/${slug}-${siren}`;
  }

  private buildPappersSlug(nom: string): string {
    return nom
      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-');
  }
}
