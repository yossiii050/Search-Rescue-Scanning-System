import { describe, expect, test } from 'vitest';
import { pickedParticipantId } from './picking';

describe('pickedParticipantId', () => {
  test('a click on a participant marker selects that participant', () => {
    expect(
      pickedParticipantId({
        layer: { id: 'participants-markers' },
        object: { marker: { id: 'p1' } },
      }),
    ).toBe('p1');
  });

  test('a click on bare map, another layer, or nothing clears the selection', () => {
    expect(pickedParticipantId({})).toBeUndefined();
    expect(pickedParticipantId({ layer: null, object: null })).toBeUndefined();
    expect(
      pickedParticipantId({
        layer: { id: 'search-area-outline' },
        object: { marker: { id: 'p1' } },
      }),
    ).toBeUndefined();
  });

  test('an object that is not a marker selects nothing instead of failing', () => {
    expect(
      pickedParticipantId({ layer: { id: 'participants-markers' }, object: 'x' }),
    ).toBeUndefined();
    expect(
      pickedParticipantId({ layer: { id: 'participants-markers' }, object: { marker: {} } }),
    ).toBeUndefined();
  });
});
