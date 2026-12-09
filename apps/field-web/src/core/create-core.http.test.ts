// @vitest-environment node
// The core suite of create-core.test.ts again, over HTTP (S8-12 AC 1): `HttpFieldGateway` on the generated clients and
// the field hub client against the mocked server in front of the loopback server model, every message on the wire
// validated against contracts/schemas.
import { contractMockServer } from '../test/contract-mock-server';
import { selectServerUnderTest } from '../test/server-under-test';
import { FieldHubClient } from './gateway/field-hub';
import { HttpFieldGateway } from './gateway/http-field-gateway';
import { systemClock } from './platform/clock';
import './create-core.test';

selectServerUnderTest((loopback) => {
  const server = contractMockServer(loopback);
  const getAccessToken = () => Promise.resolve('field-token');
  const hub = new FieldHubClient({
    connect: server.hub,
    getAccessToken,
    clock: systemClock,
    random: () => 0.5,
  });
  return {
    gateway: new HttpFieldGateway({ baseUrl: '', getAccessToken, fetch: server.fetch }),
    coreOptions: { downlinkPush: hub },
    issues: server.issues,
    dispose() {
      hub.dispose();
      server.dispose();
    },
  };
});
