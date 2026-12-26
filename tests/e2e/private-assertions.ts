import { expect, type Locator } from '@playwright/test';

// Locator matchers embed an ARIA snapshot on failure, including bearer-link hrefs.
// Poll observable values instead. NO_COPY_PROMPT separately disables teardown snapshots.
export async function visible(locator: Locator) {
  await expect.poll(() => locator.isVisible()).toBe(true);
}
export async function count(locator: Locator, expected: number) {
  await expect.poll(() => locator.count()).toBe(expected);
}
export async function value(locator: Locator, expected: string) {
  await expect.poll(() => locator.inputValue()).toBe(expected);
}
export async function text(locator: Locator, expected: string | string[]) {
  if (Array.isArray(expected)) await expect.poll(async () => (await locator.allTextContents()).map(value => value.replace(/\s+/g, ' ').trim())).toEqual(expected);
  else await expect.poll(async () => (await locator.textContent())?.replace(/\s+/g, ' ').trim()).toBe(expected);
}
export async function containsText(locator: Locator, expected: string) {
  await expect.poll(async () => (await locator.textContent())?.replace(/\s+/g, ' ').trim()).toContain(expected);
}
export async function privateHref(locator: Locator) {
  try { return await locator.getAttribute('href'); }
  catch { throw new Error('Could not read the private viewing link.'); }
}
