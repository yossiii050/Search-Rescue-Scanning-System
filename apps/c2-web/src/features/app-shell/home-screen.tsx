import { useTranslation } from 'react-i18next';
import styles from './screens.module.css';

export function HomeScreen() {
  const { t } = useTranslation();
  return (
    <section className={styles.screen}>
      <h1 className={styles.title}>{t('app-shell:home.title')}</h1>
      <p className={styles.muted}>{t('app-shell:home.empty')}</p>
    </section>
  );
}
