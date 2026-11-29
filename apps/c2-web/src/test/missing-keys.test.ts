import { describe, expect, test } from 'vitest';
import { createI18n } from '../features/app-shell';
import { recordMissingKey, takeMissingKeys } from './missing-keys';

describe('the missing-translation guard of the component tests', () => {
  test.each(['en', 'he'])('a key without text in %s is recorded, one with text is not', (lang) => {
    const i18n = createI18n({ stored: lang, preferred: [], onMissingKey: recordMissingKey });
    expect(i18n.t('panels:card.details')).not.toBe('card.details');
    expect(takeMissingKeys()).toEqual([]);
    i18n.t('panels:card.doesNotExist');
    expect(takeMissingKeys()).toEqual([`${lang}:panels:card.doesNotExist`]);
  });
});
