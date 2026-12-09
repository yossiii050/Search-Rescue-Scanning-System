import useLogical from 'stylelint-use-logical-spec';

// Logical properties only, tokens, z-index: docs/conventions/field-web.md (shared with c2-web.md §6 rule 6 and §7).
// Known gaps, covered by review: physical keywords in background-position, transform-origin and
// object-position, and translateX.
const COLOR_FUNCTIONS = [
  'rgb',
  'rgba',
  'hsl',
  'hsla',
  'hwb',
  'lab',
  'lch',
  'oklab',
  'oklch',
  'color',
];

export default {
  extends: ['stylelint-config-standard'],
  plugins: [useLogical],
  rules: {
    [useLogical.ruleName]: 'always',
    'declaration-property-value-disallowed-list': {
      'text-align': ['left', 'right'],
      float: ['left', 'right'],
      clear: ['left', 'right'],
    },
    'color-no-hex': true,
    'color-named': 'never',
    'function-disallowed-list': COLOR_FUNCTIONS,
    'declaration-property-value-allowed-list': {
      'z-index': ['/^var\\(--z-[a-z-]+\\)$/'],
    },
    // CSS Modules class names are camelCase.
    'selector-class-pattern': [
      '^[a-z][a-zA-Z0-9]*$',
      { message: 'Use camelCase class names in CSS Modules.' },
    ],
  },
  overrides: [
    {
      // The tokens file is the only place with color literals.
      files: ['src/ui/styles/tokens.css'],
      rules: { 'color-no-hex': null, 'color-named': null, 'function-disallowed-list': null },
    },
  ],
};
