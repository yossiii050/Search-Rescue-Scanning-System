import type { Me } from '@sar/contracts';
import { describe, expect, it } from 'vitest';
import meExample from '../../../../../../contracts/examples/identity.Me.example.json';
import { hasC2Access, hasCapability } from './capabilities';

const sampleMe = meExample as unknown as Me;

describe('capabilities (ADR-0013, FR-105 AC 4, FR-119 AC 2)', () => {
  it('grants capabilities with scope "all" from the ICD-005 Me contract example', () => {
    expect(hasC2Access(sampleMe)).toBe(true);
    expect(hasCapability(sampleMe, 'c2.view')).toBe(true);
    expect(hasCapability(sampleMe, 'users.roles.manage')).toBe(false);
  });

  it('grants exercise-only capabilities only on Exercise incidents', () => {
    expect(hasCapability(sampleMe, 'incidents.create', 'exercise')).toBe(true);
    expect(hasCapability(sampleMe, 'incidents.create', 'real')).toBe(false);
    expect(hasCapability(sampleMe, 'incidents.create')).toBe(false);
  });

  it('denies C2 access to a Casual user without c2.view', () => {
    const casual: Me = {
      ...sampleMe,
      user: { ...sampleMe.user, globalRoles: [] },
      capabilities: [],
      capabilitiesVersion: 'empty',
    };
    expect(hasC2Access(casual)).toBe(false);
    expect(hasCapability(casual, 'c2.view')).toBe(false);
  });

  it('denies all capabilities when user is blocked or missing', () => {
    const blocked: Me = {
      ...sampleMe,
      user: { ...sampleMe.user, status: 'blocked' },
    };
    expect(hasC2Access(blocked)).toBe(false);
    expect(hasCapability(blocked, 'c2.view')).toBe(false);
    expect(hasCapability(null, 'c2.view')).toBe(false);
  });
});
