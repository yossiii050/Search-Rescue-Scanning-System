import { screen } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import { P1, P2, TEAM_1, summary, teamFixture } from '../../../test/fixture-builders';
import { renderPanels } from '../../../test/render-panels';
import { ParticipantRoleBadges } from './role-badges';

const NAMES = {
  en: { medic: 'Medic', armed: 'Armed', leader: 'Team Leader' },
  he: { medic: 'חובש', armed: 'חמוש', leader: 'ראש צוות' },
} as const;

describe.each(['en', 'he'] as const)(
  'role badges in the list and details, %s (S6U-07 AC 3)',
  (lang) => {
    test('each role has a translated accessible name and its own glyph', () => {
      renderPanels(<ParticipantRoleBadges participationId={P1} />, {
        lang,
        participants: [
          {
            participationId: P1,
            summary: {
              ...summary(P1, 'A'),
              qualifications: ['firearm-licence', 'medical', 'climbing'],
            },
          },
        ],
        teams: [teamFixture(TEAM_1, 'Alpha', { leaderParticipationId: P1 })],
      });
      for (const name of [NAMES[lang].leader, NAMES[lang].medic, NAMES[lang].armed])
        expect(screen.getByRole('img', { name })).toBeInTheDocument();
      // Unknown qualification: no badge. Three roles, three images.
      expect(screen.getAllByRole('img')).toHaveLength(3);
    });

    test('a participant without a role has no badges', () => {
      renderPanels(<ParticipantRoleBadges participationId={P2} />, {
        lang,
        participants: [{ participationId: P2, summary: summary(P2, 'B') }],
      });
      expect(screen.queryByRole('img')).toBeNull();
    });

    test('incident commander badge shows only for appointments containing incident-commander (S7-26 AC 3)', () => {
      const commanderName = lang === 'he' ? 'מפקד אירוע' : 'Incident Commander';
      renderPanels(<ParticipantRoleBadges participationId={P1} />, {
        lang,
        participants: [
          {
            participationId: P1,
            summary: { ...summary(P1, 'IC'), appointments: ['incident-commander'] },
          },
        ],
      });
      expect(screen.getByRole('img', { name: commanderName })).toBeInTheDocument();
    });
  },
);
