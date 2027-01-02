import type { Alert } from '@sar/contracts';
import { useTranslation } from 'react-i18next';

/** Says that the sender's participation had already ended when this call for help arrived (OQ-221). */
export function AfterEndNote({ alert }: { alert: Alert }) {
  const { t } = useTranslation();
  if (alert.data?.['afterParticipationEnded'] !== true) return null;
  return <p role="note">{t('alerts:panel.afterParticipationEnded')}</p>;
}
