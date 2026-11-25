import { useTranslation } from 'react-i18next';
import { formatAgo } from '../../../shared/lib/format';
import { useNow } from '../../../shared/lib/use-now';

/** "5 sec. ago", renewed once per second by the shared clock tick (FR-511 AC 5, conventions §4 rule 5). */
export function TimeSince({ since }: { since: number | undefined }) {
  const { t, i18n } = useTranslation();
  const now = useNow();
  if (since === undefined) return <>{t('panels:participants.noData')}</>;
  return (
    <time dateTime={new Date(since).toISOString()}>{formatAgo(now - since, i18n.language)}</time>
  );
}
