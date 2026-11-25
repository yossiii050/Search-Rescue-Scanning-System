// @vitest-environment node
// Proves that the CSS rules of docs/conventions/c2-web.md §11 (A15, A16) catch what they claim.

import stylelint from 'stylelint';
import { describe, expect, test } from 'vitest';

const root = new URL('../..', import.meta.url).pathname;

async function warnings(codeFilename: string, code: string): Promise<string[]> {
  const result = await stylelint.lint({ code, codeFilename: `${root}${codeFilename}`, cwd: root });
  const first = result.results[0];
  return [...new Set((first?.warnings ?? []).map((w) => w.rule))].sort();
}

const component = 'src/features/panels/panel.module.css';
const rule = (declaration: string): string => `.panel {\n  ${declaration}\n}\n`;

const cases: { name: string; file?: string; css: string; expected: string[] }[] = [
  // A15: logical properties only
  { name: 'margin-left', css: rule('margin-left: 1rem;'), expected: ['liberty/use-logical-spec'] },
  {
    name: 'padding-right',
    css: rule('padding-right: 1rem;'),
    expected: ['liberty/use-logical-spec'],
  },
  { name: 'left', css: rule('left: 0;'), expected: ['liberty/use-logical-spec'] },
  { name: 'right', css: rule('right: 0;'), expected: ['liberty/use-logical-spec'] },
  {
    name: 'border-left',
    css: rule('border-left: 1px solid;'),
    expected: ['liberty/use-logical-spec'],
  },
  {
    name: 'border-top-left-radius',
    css: rule('border-top-left-radius: 4px;'),
    expected: ['liberty/use-logical-spec'],
  },
  {
    name: 'text-align: left',
    css: rule('text-align: left;'),
    expected: ['declaration-property-value-disallowed-list', 'liberty/use-logical-spec'],
  },
  {
    name: 'float: right',
    css: rule('float: right;'),
    expected: ['declaration-property-value-disallowed-list', 'liberty/use-logical-spec'],
  },
  { name: 'width and height', css: rule('width: 10rem;'), expected: ['liberty/use-logical-spec'] },
  {
    name: 'logical equivalents are fine',
    css: rule(
      'margin-inline-start: 1rem;\n  inset-inline-end: 0;\n  padding-block: 1rem;\n  text-align: start;\n  min-inline-size: 10rem;\n  border-start-start-radius: 4px;',
    ),
    expected: [],
  },
  // A16: tokens
  { name: 'hex color in a component', css: rule('color: #fff;'), expected: ['color-no-hex'] },
  {
    name: 'rgb() in a component',
    css: rule('color: rgb(1 2 3);'),
    expected: ['function-disallowed-list'],
  },
  {
    name: 'hsl() in a component',
    css: rule('color: hsl(10deg 20% 30%);'),
    expected: ['function-disallowed-list'],
  },
  {
    name: 'oklch() in a component',
    css: rule('color: oklch(50% 0.1 20deg);'),
    expected: ['function-disallowed-list'],
  },
  { name: 'named color in a component', css: rule('color: red;'), expected: ['color-named'] },
  { name: 'token colors are fine', css: rule('color: var(--color-text);'), expected: [] },
  {
    name: 'z-index literal',
    css: rule('z-index: 99;'),
    expected: ['declaration-property-value-allowed-list'],
  },
  { name: 'z-index from a token', css: rule('z-index: var(--z-panels);'), expected: [] },
  {
    name: 'color literals are allowed in the tokens file',
    file: 'src/shared/styles/tokens.css',
    css: ':root {\n  --color-x: #fff;\n  --color-y: rgb(1 2 3);\n}\n',
    expected: [],
  },
  // CSS Modules naming
  {
    name: 'kebab-case class',
    css: '.my-panel {\n  color: var(--color-text);\n}\n',
    expected: ['selector-class-pattern'],
  },
];

describe('stylelint rules catch what conventions §11 claims', () => {
  test.each(cases)('$name', async ({ file, css, expected }) => {
    expect(await warnings(file ?? component, css)).toEqual(expected);
  });

  test('known gaps stay review-only: physical keywords and translateX are not reported (conventions A15)', async () => {
    const css = rule(
      'background-position: left top;\n  transform-origin: left;\n  transform: translateX(10px);',
    );
    expect(await warnings(component, css)).toEqual([]);
  });
});
