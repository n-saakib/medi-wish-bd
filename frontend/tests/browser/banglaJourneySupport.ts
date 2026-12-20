import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { captureDirectory } from './guestPasswordEmailSupport';
import { capturedMessages, parseCapturedMessage, type CapturedMessage } from './notificationStatus';
import { banglaCopy, comparableNumber, readHtmlLang, type Locale } from './localeSupport';

/**
 * Ticket 65 shared steps for the Bangla journey, default, sweep and sanity specs: catalog-driven locators (never a
 * Bangla literal), the Bangla sign-in, the language switch and the money readers. Not a spec.
 */

/** A catalog message with its `{name}` arguments filled in (plain arguments only; ICU plurals are not used here). */
export function filled(template: string, values: Record<string, string>): string {
  return Object.entries(values).reduce((text, [name, value]) => text.replaceAll(`{${name}}`, value), template);
}

/** The one language switch: a button that shows the **other** language (`English` while in `bn`, `বাংলা` while in `en`). */
export function languageSwitch(page: Page, shownIn: Locale): Locator {
  const name = banglaCopy('language', shownIn === 'bn' ? 'switchToEnglish' : 'switchToBangla');
  return page.getByRole('button', { name, exact: true });
}

/** Signs in through the Bangla sign-in form and waits until the session has left `/sign-in`. */
export async function signInBangla(page: Page, identifier: string, password: string): Promise<void> {
  await page.goto('/sign-in');
  await page.getByLabel(banglaCopy('signIn', 'identifier'), { exact: true }).fill(identifier);
  await page.getByLabel(banglaCopy('signIn', 'password'), { exact: true }).fill(password);
  await page.getByRole('button', { name: banglaCopy('signIn', 'submit'), exact: true }).click();
}

export async function signInBanglaAndLand(page: Page, identifier: string, password: string): Promise<void> {
  await signInBangla(page, identifier, password);
  await page.waitForURL((url) => url.pathname !== '/sign-in');
}

/**
 * Checks the page declares Bangla, its title is the catalog title or `<page title> · <catalog title>` (the layout's title
 * template), and the page shows Bengali script. `metadata.title` is a brand the two catalogs share, so the Bangla proof is
 * the visible text, not the title.
 */
export async function expectBanglaPage(page: Page): Promise<void> {
  expect(await readHtmlLang(page), 'html lang').toBe('bn');
  const brand = banglaCopy('metadata', 'title').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  await expect(page, 'the title is the brand or ends with it').toHaveTitle(new RegExp(`^(.+ · )?${brand}$`));
  // Polled: a staff page that restores its session first shows only the header for a moment, then fills in.
  await expect.poll(async () => hasBengali(await page.locator('body').innerText()), 'the page shows Bengali script')
    .toBe(true);
}

/** Every `৳` amount in `text`, as comparable Latin numbers (`৳১,০৪০.০০` → `1040.00`), in reading order. */
export function shownAmounts(text: string): { raw: string; value: string }[] {
  return [...text.matchAll(/৳\s?[0-9\u09E6-\u09EF,]+\.[0-9\u09E6-\u09EF]{2}/g)]
    .map(([raw]) => ({ raw, value: comparableNumber(raw) }));
}

export const trackingNumberText = /MW-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}/;
export const guestPasswordText = /^\s*[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){2}\s*$/;

/* ------------------------------------------------------------------ shopping steps (Bangla locators, catalog copy) */

/** Types `text` into the header search box and submits it (the box is the `combobox` named `search.label`). */
export async function searchBangla(page: Page, text: string): Promise<void> {
  const form = page.getByRole('search');
  const input = form.getByRole('combobox', { name: banglaCopy('search', 'label'), exact: true });
  await expect(input, 'the Bangla header search box').toBeVisible();
  await input.click();
  await input.pressSequentially(text);
  await form.getByRole('button', { name: banglaCopy('search', 'submit'), exact: true }).click();
}

/** Opens the Product whose card name is `name` from the search results page. */
export async function openResultBangla(page: Page, name: string): Promise<void> {
  const link = page.getByRole('main').getByRole('article').getByRole('link', { name, exact: true }).first();
  await expect(link, 'the Product card in the Bangla results').toBeVisible();
  await link.click();
  await expect(page.getByRole('main').getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
}

/** Sets the quantity (when not 1) and presses the Product page's **Add to cart** once React has claimed the form. */
export async function addToCartBangla(page: Page, count = 1): Promise<void> {
  const main = page.getByRole('main');
  const quantity = main.getByLabel(banglaCopy('cart', 'quantity'), { exact: true });
  await expect(quantity, 'the Product page quantity field').toBeVisible();
  await expect.poll(() => quantity.evaluate((node) => Object.keys(node).some((key) => key.startsWith('__reactFiber$'))),
    'React hydrated the form').toBe(true);
  if (count !== 1) await quantity.fill(String(count));
  await main.getByRole('button', { name: banglaCopy('cart', 'addToCart'), exact: true }).click();
}

/** The header cart link (the cart page is the one `href="/cart"` in the banner). */
export function cartLink(page: Page): Locator {
  return page.getByRole('banner').locator('a[href="/cart"]');
}

/** The cart page's heading, from the catalog. */
export function cartHeading(page: Page): Locator {
  return page.getByRole('main').getByRole('heading', { level: 1, name: banglaCopy('cart', 'title'), exact: true });
}

/** The text in the cart line named `name`. */
export function cartLine(page: Page, name: string): Locator {
  return page.getByRole('main').locator('.line-item').filter({ hasText: name });
}

/* ------------------------------------------------------------------ guest tracking and digit rules */

/** Looks an Order up on `/track` through the Bangla form and waits for `/track/order`. */
export async function lookUpGuestOrder(page: Page, trackingNumber: string, password: string): Promise<void> {
  await page.goto('/track');
  const main = page.getByRole('main');
  await main.getByLabel(banglaCopy('tracking', 'trackingNumberLabel'), { exact: true }).fill(trackingNumber);
  await main.getByLabel(banglaCopy('tracking', 'passwordLabel'), { exact: true }).fill(password);
  await main.getByRole('button', { name: banglaCopy('tracking', 'submit'), exact: true }).click();
  await page.waitForURL((url) => url.pathname === '/track/order');
}

/**
 * Latin digit classes the plan keeps Latin in `bn` (section 2.1): Tracking Numbers, passwords, mobile numbers and their
 * format examples, UUIDs and the `YYYY-MM-DD` format example. Removed before a text is checked for stray Latin digits.
 */
const latinTokens: RegExp[] = [
  /MW-[0-9A-Z]{4}-[0-9A-Z]{4}/g,
  /\b[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}\b/g,
  /(?:\+?88)?01[0-9X]{9}/g,
  /\+880 1[0-9X]{3}-[0-9X]{6}/g, // a mobile as the staff guest-order list shows it
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
  /\b[0-9]{4}-[0-9]{2}-[0-9]{2}\b/g,
];

/**
 * A Latin-script run: a word with at least one letter and the words or numbers that follow it (`Napa 500`, `journey.9f3a1c`,
 * `rider.07`, `user@example.test`, `7b291482 snapshot`, `1 piece`: a run may start with a number when a word follows). Names, usernames and emails are data values and keep their ASCII digits in `bn`
 * (plan section 2.1); English chrome is caught by the sweep's leak check, not by the digit check.
 */
const latinRun = /(?:[0-9][A-Za-z0-9._@+'-]*[ \t]+)*[A-Za-z0-9._@+'-]*[A-Za-z][A-Za-z0-9._@+'-]*(?:[ \t]+[A-Za-z0-9][A-Za-z0-9._@+'-]*)*/g;

/**
 * Why `text` shows digits the plan does not allow in Bangla, or `null`: Latin digits left after the Latin classes, the
 * seeded `literals` (synthetic names, usernames) and any Latin-script data value are removed, or Bengali and Latin digits
 * together. A bare Latin number, or a Latin digit beside Bengali script or `৳`, is still reported. Pure.
 */
export function digitProblem(text: string, literals: string[]): string | null {
  let rest = text;
  for (const literal of literals) if (literal !== '') rest = rest.split(literal).join(' ');
  for (const token of latinTokens) rest = rest.replace(token, ' ');
  rest = rest.replace(latinRun, ' ');
  const latin = /[0-9]/.test(rest);
  const bengali = /[\u09E6-\u09EF]/.test(rest);
  if (latin && bengali) return 'mixes Latin and Bengali digits';
  if (latin) return 'shows Latin digits where Bengali digits belong';
  return null;
}

/** Roles whose accessible name the sweep requires. */
const namedRoles = ['button', 'link', 'textbox', 'combobox', 'checkbox', 'radio', 'switch', 'tab', 'searchbox', 'spinbutton',
  'slider', 'menuitem'];

/** The controls of an `ariaSnapshot` with their names (`''` when a control has none). Pure. */
export function snapshotControls(snapshot: string): { role: string; name: string }[] {
  const line = new RegExp(`^\\s*- (${namedRoles.join('|')})\\b(?: "((?:[^"\\\\]|\\\\.)*)")?`);
  return snapshot.split('\n').flatMap((text) => {
    const match = line.exec(text);
    return match ? [{ role: match[1], name: (match[2] ?? '').replace(/\\(.)/g, '$1').trim() }] : [];
  });
}

/** The amount shown after `label` in `text` (`মোট ৳২৭০.০০` → `270.00`), read through the digit map, or `null`. */
export function amountAfterLabel(text: string, label: string): string | null {
  const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`${escaped}\\s*(৳\\s?[0-9\\u09E6-\\u09EF,]+\\.[0-9\\u09E6-\\u09EF]{2})`).exec(text.replace(/\s+/g, ' '));
  return match ? comparableNumber(match[1]) : null;
}

/** The Bengali-script test: whether `text` has any character of the Bengali block. */
export const hasBengali = (text: string): boolean => /[\u0980-\u09FF]/.test(text);

/* ------------------------------------------------------------------ notifications stay English */

const backendMessages = path.join(import.meta.dirname, '../../../backend/src/main/resources/messages.properties');

/**
 * A regular expression for the backend template `key` (`messages.properties`, the English notification text): each
 * `{n}` matches any text. Reads the committed file, so a reworded template changes the test with it.
 */
export function notificationTemplate(key: string): RegExp {
  const line = readFileSync(backendMessages, 'utf8').split(/\r?\n/).find((entry) => entry.startsWith(`${key}=`));
  if (line === undefined) throw new Error(`No backend message ${key}`);
  const value = line.slice(key.length + 1).replace(/\\n/g, '\n').replace(/\\u([0-9a-fA-F]{4})/g,
    (_, hex: string) => String.fromCharCode(parseInt(hex, 16))).replace(/''/g, "'");
  const pieces = value.split(/\{\d+\}/).map((piece) => piece.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\n/g, '\\s+'));
  return new RegExp(`^${pieces.join('[\\s\\S]+?')}$`);
}

/** The captured messages that mention `trackingNumber`, once at least `minimum` exist (polls up to 30 s). */
export async function capturedFor(trackingNumber: string, minimum = 1): Promise<CapturedMessage[]> {
  const directory = captureDirectory();
  let found: CapturedMessage[] = [];
  await expect.poll(() => {
    found = capturedMessages(directory).filter((file) => file.text.includes(trackingNumber)).map(parseCapturedMessage);
    return found.length;
  }, { message: 'captured notifications for the Order', timeout: 30_000 }).toBeGreaterThanOrEqual(minimum);
  return found;
}
