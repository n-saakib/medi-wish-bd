import { randomBytes, randomInt } from 'node:crypto';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { readAnswerCopies } from './bodyReads';
import { apiUrl, grantRole, makeSuperAdmin } from './testApi';

export type Customer = { username: string; mobile: string; email: string; password: string };

/** A new synthetic Customer, unique to one test run; `username` replaces the generated one when a test needs a pattern. */
export function syntheticCustomer(username?: string): Customer {
  const suffix = randomBytes(4).toString('hex');
  return {
    username: username ?? `journey.${suffix}`,
    mobile: `017${randomInt(10_000_000, 100_000_000)}`,
    email: `journey.${suffix}@example.test`,
    password: `Synthetic-${randomBytes(8).toString('hex')}`,
  };
}

/** Registers through the form, with `readAnswerCopies` as in `signIn`; this signs the Customer in and opens `/account`. */
export async function register(page: Page, customer: Customer): Promise<void> {
  await page.addInitScript(readAnswerCopies);
  await page.goto('/register');
  await page.getByLabel('Username').fill(customer.username);
  await page.getByLabel('Mobile').fill(customer.mobile);
  await page.getByLabel('Email').fill(customer.email);
  await page.getByLabel('Password').fill(customer.password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL('/account');
}

/** The console line Chromium writes for a request the API answered with 401 (the API sends no reason phrase). */
export function unauthorizedLine(path: string): string {
  return `${path} Failed to load resource: the server responded with a status of 401 ()`;
}

/**
 * Records what a page writes to the developer console and what it is answered: console errors as `path text`, and as
 * `status METHOD path` every API response (CORS preflights left out) plus any other response with status 400 or
 * higher. `expectSeen` waits until exactly the expected entries were recorded, then clears them for the next step.
 *
 * Responses whose path satisfies `apart` are kept in their own list, compared with `expected.apart` (none when
 * omitted). Use it for a request that runs beside the ones under test, so its position among them is not fixed.
 */
export function watchPage(page: Page, apart: (path: string) => boolean = () => false) {
  const consoleErrors: string[] = [];
  const responses: string[] = [];
  const aside: string[] = [];
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const { url } = message.location();
    consoleErrors.push(`${url ? new URL(url).pathname : ''} ${message.text()}`.trim());
  });
  page.on('response', (response) => {
    const method = response.request().method();
    if (method === 'OPTIONS' || (!response.url().startsWith(apiUrl) && response.status() < 400)) return;
    const path = new URL(response.url()).pathname;
    (apart(path) ? aside : responses).push(`${response.status()} ${method} ${path}`);
  });
  return {
    async expectSeen(expected: { consoleErrors: string[]; responses: string[]; apart?: string[] }): Promise<void> {
      await expect.poll(() => ({ consoleErrors, responses, apart: aside })).toEqual({ apart: [], ...expected });
      consoleErrors.length = 0;
      responses.length = 0;
      aside.length = 0;
    },
  };
}

/**
 * Signs in through the sign-in form; the caller checks where the session lands. A recorder that starts later on this
 * page, without another page load, still needs every answer finished, so `readAnswerCopies` runs from here on.
 */
export async function signIn(page: Page, identifier: string, password: string): Promise<void> {
  await page.addInitScript(readAnswerCopies);
  await page.goto('/sign-in');
  await page.getByLabel('Mobile, email or username').fill(identifier);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

/** Registers through the API, as the shortest way to an existing User; registration opens no session. */
export async function registerThroughApi(request: APIRequestContext, customer = syntheticCustomer()): Promise<Customer> {
  const { username, mobile, email, password } = customer;
  expect((await request.post(`${apiUrl}/api/auth/register`, { data: { username, mobile, email, password } })).status())
    .toBe(201);
  return customer;
}

/** Registers through the API and grants ADMIN as an operator would. */
export async function registeredAdmin(page: Page): Promise<Customer> {
  const admin = await registerThroughApi(page.request);
  grantRole(admin.username, 'ADMIN');
  return admin;
}

/** Signs a staff member in with the password and waits for the staff page, where staff sign-in lands. */
export async function signInStaff(page: Page, member: Customer): Promise<void> {
  await signIn(page, member.username, member.password);
  await expect(page).toHaveURL('/staff');
  await expect(page.getByRole('heading', { name: 'Staff access verified' })).toBeVisible();
}

/** A Moderator granted in SQL and signed in through the pages; `page` ends on `/staff`. */
export async function signedInModerator(page: Page): Promise<Customer> {
  const moderator = await registerThroughApi(page.request);
  grantRole(moderator.username, 'MODERATOR');
  await signInStaff(page, moderator);
  return moderator;
}

/** An ordinary Admin (not the Super Admin) granted in SQL and signed in through the pages; `page` ends on `/staff`. */
export async function signedInAdmin(page: Page): Promise<Customer> {
  const admin = await registeredAdmin(page);
  await signInStaff(page, admin);
  return admin;
}

/**
 * A new Super Admin signed in through the pages; `page` ends on `/staff`. `makeSuperAdmin` moves the run's single
 * Super Admin to this User, so any earlier one becomes an ordinary Admin.
 */
export async function signedInSuperAdmin(page: Page): Promise<Customer> {
  const owner = await registerThroughApi(page.request);
  makeSuperAdmin(owner.username);
  await signInStaff(page, owner);
  return owner;
}
