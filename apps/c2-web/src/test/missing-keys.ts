/** Keys with no text in the language of a rendered test, collected by `createI18n({ onMissingKey })`. */
const missing: string[] = [];

export const recordMissingKey = (language: string, namespace: string, key: string): void => {
  // Backend codes of open catalogs may be unknown to the client and then show the code itself (conventions §6 rule 3).
  if (namespace === 'codes') return;
  missing.push(`${language}:${namespace}:${key}`);
};

export function takeMissingKeys(): string[] {
  return missing.splice(0);
}
