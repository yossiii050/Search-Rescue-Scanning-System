import i18next, { type i18n } from 'i18next';
import { initReactI18next } from 'react-i18next';
import { defaultLanguage, detectLanguage, directionOf, namespaces, resources } from '@sar/i18n';

const STORAGE_KEY = 'sar.language';

export interface I18nOptions {
  /** Stored user choice; read from localStorage when omitted. */
  stored?: string | null;
  /** Device languages in order of preference; `navigator.languages` when omitted. */
  preferred?: readonly string[];
}

function readStoredLanguage(): string | null {
  try {
    return globalThis.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null; // storage can be blocked; the app works without it
  }
}

function storeLanguage(language: string): void {
  try {
    globalThis.localStorage.setItem(STORAGE_KEY, language);
  } catch {
    // ignore: the choice just is not remembered
  }
}

/** Language and direction of the document follow the active language, without reload (NFR-1001). */
export function applyDocumentLanguage(language: string): void {
  document.documentElement.lang = language;
  document.documentElement.dir = directionOf(language);
}

export function createI18n(options: I18nOptions = {}): i18n {
  const instance = i18next.createInstance();
  const language = detectLanguage({
    stored: options.stored === undefined ? readStoredLanguage() : options.stored,
    preferred: options.preferred ?? globalThis.navigator.languages,
  });
  void instance.use(initReactI18next).init({
    resources,
    lng: language,
    fallbackLng: defaultLanguage,
    ns: [...namespaces],
    defaultNS: 'common',
    initAsync: false,
    interpolation: { escapeValue: false },
  });
  applyDocumentLanguage(language);
  document.title = instance.t('common:appName');
  instance.on('languageChanged', (next) => {
    applyDocumentLanguage(next);
    document.title = instance.t('common:appName');
    storeLanguage(next);
  });
  return instance;
}
