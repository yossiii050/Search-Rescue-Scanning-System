import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test } from 'vitest';
import { P1, P2, summary } from '../../../test/fixture-builders';
import { renderPanels } from '../../../test/render-panels';
import { ParticipantList } from './participant-list';

const NAMES = {
  en: {
    medic: 'Medic',
    armed: 'Armed',
    medical: 'Medical',
    firearm: 'Firearm licence',
    filter: 'Filter by qualification',
  },
  he: {
    medic: 'חובש',
    armed: 'חמוש',
    medical: 'רפואי',
    firearm: 'רישיון נשק',
    filter: 'סינון לפי הכשרה',
  },
} as const;

describe.each(['en', 'he'] as const)(
  'badge-only qualifications in the participant list, %s (S6U-11 AC 5 and 6)',
  (lang) => {
    const names = NAMES[lang];
    const participants = [
      {
        participationId: P1,
        summary: {
          ...summary(P1, 'Searcher 01'),
          qualifications: ['medical', 'firearm-licence', 'climbing'],
        },
      },
      {
        participationId: P2,
        summary: { ...summary(P2, 'Searcher 02'), qualifications: ['climbing'] },
      },
    ];

    test('a medical or firearm-licence qualification shows only its role badge, others keep a chip', () => {
      renderPanels(<ParticipantList />, { lang, participants });
      const row = screen.getAllByRole('listitem')[0];
      if (!row) throw new Error('row missing');
      const scoped = within(row);
      expect(scoped.getByRole('img', { name: names.medic })).toBeInTheDocument();
      expect(scoped.getByRole('img', { name: names.armed })).toBeInTheDocument();
      expect(scoped.queryByText(names.medical)).toBeNull();
      expect(scoped.queryByText(names.firearm)).toBeNull();
      expect(scoped.getByText('climbing')).toBeInTheDocument();
    });

    test('a participant with only other qualifications keeps their chip and has no role badge', () => {
      renderPanels(<ParticipantList />, { lang, participants });
      const row = screen.getAllByRole('listitem')[1];
      if (!row) throw new Error('row missing');
      expect(within(row).getByText('climbing')).toBeInTheDocument();
      expect(within(row).queryByRole('img')).toBeNull();
    });

    test('the qualification filter still lists the badge qualifications and filters by them', async () => {
      const user = userEvent.setup();
      renderPanels(<ParticipantList />, { lang, participants });
      const filter = screen.getByLabelText(names.filter);
      expect(within(filter).getByRole('option', { name: names.medical })).toBeInTheDocument();
      await user.selectOptions(filter, 'medical');
      const rows = screen.getAllByRole('listitem');
      expect(rows).toHaveLength(1);
      expect(
        within(rows[0] as HTMLElement).getByRole('img', { name: names.medic }),
      ).toBeInTheDocument();
    });
  },
);
