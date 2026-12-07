import { languages } from '@sar/i18n';
import { useTranslation } from 'react-i18next';
import styles from './language-switch.module.css';

/** Hebrew and English (and any language added under packages/i18n/locales); sets `lang` and `dir` of the root. */
export function LanguageSwitch() {
  const { t, i18n } = useTranslation();
  return (
    <select
      className={styles.select}
      aria-label={t('field-ui:language.label')}
      value={i18n.language}
      onChange={(event) => void i18n.changeLanguage(event.target.value)}
    >
      {languages.map((language) => (
        <option key={language.code} value={language.code} lang={language.code} dir={language.dir}>
          {language.name}
        </option>
      ))}
    </select>
  );
}
