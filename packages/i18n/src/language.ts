import { languages } from './generated/resources';

export const defaultLanguage = 'en';

export const isSupported = (code: string): boolean => languages.some((l) => l.code === code);

/** Layout direction of a supported language; unknown languages fall back to left-to-right. */
export function directionOf(code: string): 'ltr' | 'rtl' {
  return languages.find((l) => l.code === code)?.dir ?? 'ltr';
}

const baseOf = (tag: string): string => tag.toLowerCase().split('-')[0] ?? tag;

/**
 * The initial language (NFR-1001): a stored user choice wins; otherwise the first device language
 * that is supported (`he-IL` matches `he`); otherwise English.
 */
export function detectLanguage(options: {
  stored?: string | null;
  preferred?: readonly string[];
}): string {
  if (options.stored && isSupported(options.stored)) return options.stored;
  for (const tag of options.preferred ?? []) {
    const exact = languages.find((l) => l.code.toLowerCase() === tag.toLowerCase());
    if (exact) return exact.code;
    const base = languages.find((l) => l.code.toLowerCase() === baseOf(tag));
    if (base) return base.code;
  }
  return defaultLanguage;
}
