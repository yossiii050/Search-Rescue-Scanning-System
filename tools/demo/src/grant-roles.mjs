#!/usr/bin/env node
// Gives a registered user global roles through the identity API, without the C2 screens (development only).
// Usage: node tools/demo/src/grant-roles.mjs <username> <role> [<role> ...]
//   e.g. node tools/demo/src/grant-roles.mjs dana incident-commander
// The seeded administrator's password is reset to the development default (Admin-Temp-Pass-1), so it also works after the password was changed.
import { apiAs, completeFirstLogin, passwordGrant, seededAdmin, userIdOf } from './auth.mjs';

const [username, ...roles] = process.argv.slice(2);
if (!username || roles.length === 0) {
  console.error('Usage: node tools/demo/src/grant-roles.mjs <username> <role> [<role> ...]');
  process.exit(2);
}
const adminId = await userIdOf(seededAdmin.username);
if (adminId) await completeFirstLogin(adminId, seededAdmin.password);
const grant = await passwordGrant(seededAdmin.username, seededAdmin.password);
if (grant.status !== 200) throw new Error(`administrator login answered ${grant.status}`);
const token = grant.body.access_token;
const userId = await userIdOf(username);
if (!userId) throw new Error(`user ${username} was not found`);
const user = await apiAs(token, 'GET', `/v1/users/${userId}`);
if (user.status !== 200) {
  throw new Error(
    `user ${username} has no profile yet (${user.status}): log in once in the browser first`,
  );
}
const result = await apiAs(token, 'PUT', `/v1/users/${userId}/roles`, {
  roles,
  expectedVersion: user.data.version,
});
if (result.status !== 200)
  throw new Error(`role assignment answered ${result.status} ${result.reasonCode ?? ''}`);
console.log(
  `${username} now has: ${roles.join(', ')} (takes effect within 10 seconds, no re-login)`,
);
