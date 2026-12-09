import { useTranslation } from 'react-i18next';
import type { ScreenId } from './screens';

/** Placeholder of one screen: its real title from `field-ui`, until the UI lane builds the feature. */
export function PlaceholderScreen({ id }: { id: ScreenId }) {
  const { t } = useTranslation();
  return (
    <main data-screen={id}>
      <h1>{t(`field-ui:screens.${id}.title`)}</h1>
    </main>
  );
}
