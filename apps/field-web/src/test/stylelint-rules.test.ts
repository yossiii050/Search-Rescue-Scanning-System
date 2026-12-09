// @vitest-environment node
// Proves that the CSS rules of docs/conventions/field-web.md catch what they claim (logical properties, tokens).

import { fileURLToPath } from 'node:url';
import stylelint from 'stylelint';
import { describe, expect, test } from 'vitest';

const root = fileURLToPath(new URL('../..', import.meta.url));

async function warnings(codeFilename: string, code: string): Promise<string[]> {
  const result = await stylelint.lint({ code, codeFilename: `${root}${codeFilename}`, cwd: root });
  const first = result.results[0];
  return [...new Set((first?.warnings ?? []).map((w) => w.rule))].sort();
}

const component = 'src/features/field/field.module.css';
const rule = (declaration: string): string => `.panel {\n  ${declaration}\n}\n`;

const cases: { name: string; file?: string; css: string; expected: string[] }[] = [
  { name: 'margin-left', css: rule('margin-left: 16px;'), expected: ['liberty/use-logical-spec'] },
  { name: 'left', css: rule('left: 0;'), expected: ['liberty/use-logical-spec'] },
  {
    name: 'text-align: right',
    css: rule('text-align: right;'),
    expected: ['declaration-property-value-disallowed-list', 'liberty/use-logical-spec'],
  },
  { name: 'margin-inline-start', css: rule('margin-inline-start: 16px;'), expected: [] },
  { name: 'a hex color outside the tokens', css: rule('color: #fff;'), expected: ['color-no-hex'] },
  {
    name: 'a literal z-index',
    css: rule('z-index: 5;'),
    expected: ['declaration-property-value-allowed-list'],
  },
  { name: 'a token z-index', css: rule('z-index: var(--z-toast);'), expected: [] },
  {
    name: 'hex colors in the tokens file',
    file: 'src/ui/styles/tokens.css',
    css: ':root {\n  --color-bg: #0b1117;\n}\n',
    expected: [],
  },
];

describe('stylelint rules catch what docs/conventions/field-web.md claims', () => {
  test.each(cases)('$name', async ({ file, css, expected }) => {
    expect(await warnings(file ?? component, css)).toEqual(expected);
  });
});
