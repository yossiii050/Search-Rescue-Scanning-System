import styles from './phone-link.module.css';

/** A phone number that dials when tapped, with a glove-sized target (NFR-903). */
export function PhoneLink({ phone, label }: { phone: string; label: string }) {
  return (
    <a className={styles.link} href={`tel:${phone}`} aria-label={label}>
      <span dir="ltr">{phone}</span>
    </a>
  );
}
