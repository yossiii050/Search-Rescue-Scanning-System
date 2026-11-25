import { languages } from '@sar/i18n';
import { useTranslation } from 'react-i18next';
import styles from './language-switch.module.css';

export function LanguageSwitch() {
  const { t, i18n } = useTranslation();
  return (
    <select
      className={styles.select}
      aria-label={t('app-shell:language.label')}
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
