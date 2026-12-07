import { render } from '@testing-library/react';
import { expect, test } from 'vitest';
import { FIELD_FLAGS } from '../core';
import { ExerciseBanner } from './exercise-banner';

test('renders nothing while FIELD_FLAGS.showExerciseMarking is off (OQ-095)', () => {
  expect(FIELD_FLAGS.showExerciseMarking).toBe(false);
  const { container } = render(<ExerciseBanner>exercise</ExerciseBanner>);
  expect(container).toBeEmptyDOMElement();
});
