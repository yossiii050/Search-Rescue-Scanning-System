// @vitest-environment node
// Contract samples of the field client (fixtures/contract-samples), named like contracts/examples:
// `<schema file>.<definition>.<name>.json`; a name ending in `.invalid.json` must fail validation (S8-02 AC 2).
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { check, type ContractName } from '../test/contracts';

const dir = fileURLToPath(new URL('../../fixtures/contract-samples/', import.meta.url));
const samples = readdirSync(dir)
  .filter((name) => name.endsWith('.json'))
  .map((name) => ({
    name,
    contract: name.split('.')[1] as ContractName,
    invalid: name.endsWith('.invalid.json'),
    data: JSON.parse(readFileSync(dir + name, 'utf8')) as unknown,
  }));

describe('field contract samples', () => {
  test('there are valid and invalid samples of every message kind', () => {
    for (const contract of ['LocationBatch', 'PriorityEvent', 'DownlinkMessage', 'DownlinkAck']) {
      const of = samples.filter((s) => s.contract === contract);
      expect(
        of.some((s) => s.invalid),
        `${contract} invalid`,
      ).toBe(true);
      expect(
        of.some((s) => !s.invalid),
        `${contract} valid`,
      ).toBe(true);
    }
  });

  test.each(samples)('$name', ({ contract, invalid, data }) => {
    const issues = check(contract, data);
    if (invalid) expect(issues).not.toEqual([]);
    else expect(issues).toEqual([]);
  });
});
