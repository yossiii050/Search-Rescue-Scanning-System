import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import styles from './screens.module.css';

export function NotFoundScreen() {
  const { t } = useTranslation();
  return (
    <section className={styles.screen}>
      <h1 className={styles.title}>{t('app-shell:notFound.title')}</h1>
      <Link to="/">{t('app-shell:notFound.backToList')}</Link>
    </section>
  );
}
