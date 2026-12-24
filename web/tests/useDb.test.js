import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveProfileRole } from '../src/lib/auth.ts';

test('absent Auth UID does not resolve an unlinked profile by matching email', () => {
  const result = resolveProfileRole(
    [{ email: 'admin@example.test', role: 'admin', auth_user_id: null }],
    null,
  );
  assert.deepEqual(result, { role: null, agentId: null });
});

test('mismatched Auth UID does not resolve a profile by matching email', () => {
  const result = resolveProfileRole(
    [{
      email: 'admin@example.test',
      role: 'admin',
      auth_user_id: 'auth-user-linked-to-someone-else',
    }],
    'different-auth-user',
  );
  assert.deepEqual(result, { role: null, agentId: null });
});

test('a uniquely UID-linked admin profile resolves admin', () => {
  const result = resolveProfileRole(
    [{
      email: 'different-email@example.test',
      role: 'admin',
      auth_user_id: 'auth-user-admin',
    }],
    'auth-user-admin',
  );
  assert.deepEqual(result, { role: 'admin', agentId: null });
});

test('ambiguous profiles linked to the same Auth UID fail closed', () => {
  const result = resolveProfileRole(
    [
      { email: 'first@example.test', role: 'agent', agent_id: 'agent-1', auth_user_id: 'duplicate-uid' },
      { email: 'second@example.test', role: 'admin', auth_user_id: 'duplicate-uid' },
    ],
    'duplicate-uid',
  );
  assert.deepEqual(result, { role: null, agentId: null });
});
