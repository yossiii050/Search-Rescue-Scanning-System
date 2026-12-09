import i18next, { type i18n } from 'i18next';
import { initReactI18next } from 'react-i18next';
import { directionOf, isSupported, namespaces, resources } from '@sar/i18n';

const STORAGE_KEY = 'sar.field.language';

/** The field app starts in Hebrew; a stored choice wins (the device language is not consulted). */
const FIELD_DEFAULT_LANGUAGE = 'he';

export interface FieldI18nOptions {
  /** Stored user choice; read from localStorage when omitted. */
  stored?: string | null;
  /**
   * Called for every key that has no text in the active language (the fallback would hide it). Tests
   * use it so a missing translation fails the test instead of showing a raw key.
   */
  onMissingKey?: (language: string, namespace: string, key: string) => void;
}

function readStoredLanguage(): string | null {
  try {
    return globalThis.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null; // storage can be blocked (private mode); the app works without it
  }
}

function storeLanguage(language: string): void {
  try {
    globalThis.localStorage.setItem(STORAGE_KEY, language);
  } catch {
    // ignore: the choice just is not remembered
  }
}

/** Language and direction of the document root follow the active language, without reload (NFR-1001). */
export function applyDocumentLanguage(language: string): void {
  document.documentElement.lang = language;
  document.documentElement.dir = directionOf(language);
}

export function createFieldI18n(options: FieldI18nOptions = {}): i18n {
  const instance = i18next.createInstance();
  const stored = options.stored === undefined ? readStoredLanguage() : options.stored;
  const language = stored && isSupported(stored) ? stored : FIELD_DEFAULT_LANGUAGE;
  void instance.use(initReactI18next).init({
    resources,
    lng: language,
    // With the guard on there is no fallback to English: a text missing in Hebrew must show up, not hide.
    fallbackLng: options.onMissingKey ? false : 'en',
    ns: [...namespaces],
    defaultNS: 'field-ui',
    initAsync: false,
    interpolation: { escapeValue: false },
    ...(options.onMissingKey
      ? {
          saveMissing: true,
          missingKeyHandler: (lngs: readonly string[], ns: string, key: string) =>
            options.onMissingKey?.(lngs[0] ?? language, ns, key),
        }
      : {}),
  });
  applyDocumentLanguage(language);
  document.title = instance.t('field-ui:appName');
  instance.on('languageChanged', (next) => {
    applyDocumentLanguage(next);
    document.title = instance.t('field-ui:appName');
    storeLanguage(next);
  });
  return instance;
}
