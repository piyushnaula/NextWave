import { Browser, BrowserContext, expect, Page } from '@playwright/test';
import { E2E } from '../playwright.config';

/** Seeded test password (apps/api/prisma/seed.ts DEMO_PASSWORD) — test data only. */
export const PASSWORD = 'Nextwave@2026';

export const PEOPLE = {
  piyush: 'piyushnaula.230111547@gehu.ac.in',
  meera: 'meera.joshi@gehu.ac.in',
};

export async function newPerson(browser: Browser): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext();
  return { context, page: await context.newPage() };
}

export async function signIn(page: Page, email: string, password = PASSWORD) {
  await page.goto('/login');
  await page.getByLabel('University email').fill(email);
  await page.locator('input[type="password"]').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

/** The newest sign-up code Mailpit received for `email` after `since`. */
export async function otpFor(email: string, since: Date): Promise<string> {
  for (let i = 0; i < 40; i++) {
    const r = await fetch(
      `${E2E.mailpit}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`,
    );
    const body = (await r.json()) as { messages: { Subject: string; Created: string }[] };
    const hit = body.messages.find(
      (m) =>
        new Date(m.Created) >= new Date(since.getTime() - 2000) && /code: \d{6}/.test(m.Subject),
    );
    if (hit) return /code: (\d{6})/.exec(hit.Subject)![1]!;
    await new Promise((res) => setTimeout(res, 500));
  }
  throw new Error(`No code email for ${email}`);
}

/** Option whose text contains `part` (labels include live counts, so exact matching is brittle). */
export async function selectByText(page: Page, label: string, part: string | RegExp) {
  const has = (o: string) => (typeof part === 'string' ? o.includes(part) : part.test(o));
  // The accessible name also carries the field's hint text, so match its start only.
  const select = page.getByRole('combobox', { name: new RegExp(`^${label}(\\s|$)`) });
  // Options arrive with the page's data; wait for them before matching.
  await expect
    .poll(async () => (await select.locator('option').allTextContents()).some(has), {
      timeout: 15_000,
    })
    .toBe(true);
  const options = await select.locator('option').allTextContents();
  const match = options.find(has);
  if (!match) throw new Error(`No "${part}" in ${label}: ${options.join(' | ')}`);
  await select.selectOption({ label: match });
}
