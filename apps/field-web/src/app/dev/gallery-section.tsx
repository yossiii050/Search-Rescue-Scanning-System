import type { ReactNode } from 'react';
import styles from './gallery.module.css';

/** One titled section of the dev gallery. */
export function GallerySection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={styles.section}>
      <h2 className={`kLabel ${styles.sectionTitle}`}>{title}</h2>
      <div className={styles.stack}>{children}</div>
    </section>
  );
}
