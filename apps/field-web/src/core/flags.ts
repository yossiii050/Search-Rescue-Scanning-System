/**
 * Product switches the screens read. `showExerciseMarking`: the EXERCISE strip and marking of FR-217 AC 2 are not
 * drawn in the field UI at the Product Owner's request (OQ-095, open); `mode` stays in the data and the view models,
 * and setting this to true brings the marking back.
 */
export const FIELD_FLAGS = {
  showExerciseMarking: false,
} as const;
