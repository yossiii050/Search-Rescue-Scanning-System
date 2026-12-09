import type { CreateCoreOptions, FieldGateway, LoopbackFieldGateway } from '../core';

/*
 * The server the core suite (create-core.test.ts) runs against (S8-12 AC 1): by default the loopback itself; the HTTP
 * run (create-core.http.test.ts) puts `HttpFieldGateway` and the field hub against the mocked server in front of it.
 */

export interface ServerUnderTest {
  /** The gateway the core gets (before the suite's contract checks). */
  gateway: FieldGateway;
  /** Further core options of this server (the field hub). */
  coreOptions: Pick<CreateCoreOptions, 'downlinkPush'>;
  /** Contract violations seen on the wire; the suite expects none. */
  issues: string[];
  dispose(): void;
}

export type ServerUnderTestFactory = (loopback: LoopbackFieldGateway) => ServerUnderTest;

let factory: ServerUnderTestFactory = (loopback) => ({
  gateway: loopback,
  coreOptions: {},
  issues: [],
  dispose: () => undefined,
});

/** Called at module level by a test file before its tests run. */
export function selectServerUnderTest(next: ServerUnderTestFactory): void {
  factory = next;
}

export function serverUnderTest(loopback: LoopbackFieldGateway): ServerUnderTest {
  return factory(loopback);
}
