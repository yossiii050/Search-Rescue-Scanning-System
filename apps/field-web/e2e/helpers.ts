import fs from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';

export type Lang = 'he' | 'en';

const LOCALES_DIR = path.join(import.meta.dirname, '..', '..', '..', 'packages', 'i18n', 'locales');

type Tree = { [key: string]: Tree | string };

const cache = new Map<string, Tree>();

function bundle(lang: Lang, file: 'field-ui' | 'field-codes'): Tree {
  const key = `${lang}/${file}`;
  const found = cache.get(key);
  if (found) return found;
  const raw = fs.readFileSync(path.join(LOCALES_DIR, lang, `${file}.json`), 'utf8');
  const parsed = JSON.parse(raw) as Tree;
  cache.set(key, parsed);
  return parsed;
}

/** A label from the real locale files, so the specs test the shipped copy, not duplicated strings. */
export function label(lang: Lang, key: string): string {
  const [file, rest] = key.includes(':')
    ? (key.split(':') as [string, string])
    : (['field-ui', key] as const);
  let node: Tree | string = bundle(lang, file as 'field-ui' | 'field-codes');
  for (const part of rest.split('.')) {
    if (typeof node === 'string') throw new Error(`label ${key}: ${part} under a leaf`);
    const next: Tree | string | undefined = node[part];
    if (next === undefined) throw new Error(`label ${key}: missing ${part} (${lang})`);
    node = next;
  }
  if (typeof node !== 'string') throw new Error(`label ${key}: not a leaf`);
  return node;
}

/** Pre-selects the UI language (the switch persists it under this key). */
export async function useLanguage(page: Page, lang: Lang): Promise<void> {
  await page.addInitScript((value) => {
    window.localStorage.setItem('sar.field.language', value);
  }, lang);
}

/** SPA navigation that keeps the in-memory core (a full goto resets it). */
export async function spa(page: Page, to: string): Promise<void> {
  await page.evaluate((p) => {
    window.history.pushState({}, '', p);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, to);
}

/** Fires a fixture event through the developer panel, then returns to `backTo`. */
export async function fire(page: Page, eventId: string, backTo = '/field'): Promise<void> {
  await spa(page, '/__dev');
  // dispatchEvent: a takeover overlay may legitimately cover the panel.
  await page.getByRole('button', { name: new RegExp(`^${eventId} \\(`) }).dispatchEvent('click');
  await spa(page, backTo);
}

/** A developer-panel control by its (English) label. */
export async function devControl(page: Page, name: string | RegExp, backTo: string): Promise<void> {
  await spa(page, '/__dev');
  await page.getByRole('button', { name }).dispatchEvent('click');
  await spa(page, backTo);
}

/** Signs in with the fixture user from the sign-in screen. */
export async function signIn(page: Page, lang: Lang): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: label(lang, 'signIn.action') }).click();
  await page.getByText(/Ben Shemen forest/).waitFor();
}

/**
 * The onboarding flow up to the joined field screen (demo steps 5 and 6):
 * incident -> data notice -> readiness (location, sound, keep open) -> join.
 */
export async function joinIncident(page: Page, lang: Lang): Promise<void> {
  await page.getByRole('button', { name: /Ben Shemen/ }).click();
  await page.getByRole('checkbox', { name: label(lang, 'join.noticeAccept') }).check();
  await page.getByRole('button', { name: label(lang, 'join.request') }).click();
  await page.getByRole('button', { name: label(lang, 'readiness.location.enable') }).click();
  await page.getByRole('button', { name: label(lang, 'readiness.sound.enable') }).click();
  await page.getByRole('button', { name: label(lang, 'readiness.keepOpen.ack') }).click();
  const join = page.getByRole('button', { name: label(lang, 'readiness.continueJoin') });
  await join.click({ timeout: 20_000 }); // click waits until the readiness blockers pass
  await page.getByRole('button', { name: label(lang, 'field.start') }).waitFor({ timeout: 15_000 });
}

/** Sign-in plus join: the shortest path to a participating field screen. */
export async function toField(page: Page, lang: Lang): Promise<void> {
  await signIn(page, lang);
  await joinIncident(page, lang);
}

/** Starts the scan: the field Start button routes through the readiness check (direction §5). */
export async function startScan(page: Page, lang: Lang): Promise<void> {
  await page.getByRole('button', { name: label(lang, 'field.start'), exact: true }).click();
  await page
    .getByRole('button', { name: label(lang, 'readiness.continueScan'), exact: true })
    .click();
  await page.getByRole('button', { name: label(lang, 'field.pause') }).waitFor();
}
