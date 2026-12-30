'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const PROJECT_ID = process.env.GCLOUD_PROJECT || 'demo-dort-rules';
const HOST = process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080';
const BASE = `http://${HOST}/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

function makeEmulatorJwt(uid, extraClaims = {}) {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      iss: `https://securetoken.google.com/${PROJECT_ID}`,
      aud: PROJECT_ID,
      sub: uid,
      user_id: uid,
      iat: now,
      exp: now + 3600,
      ...extraClaims,
    })
  ).toString('base64url');
  return `${header}.${payload}.`;
}

async function seedDoc(path, fields) {
  const res = await fetch(`${BASE}/${path}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer owner',
    },
    body: JSON.stringify({ fields }),
  });
  assert.equal(res.status, 200, `Seed failed for ${path}: ${await res.text()}`);
}

async function req(method, path, { token, fields } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (fields) headers['Content-Type'] = 'application/json';
  return fetch(`${BASE}/${path}`, {
    method,
    headers,
    body: fields ? JSON.stringify({ fields }) : undefined,
  });
}

test('Firestore Rules Emulator Regression — Authorized & Unauthorized Access', async (t) => {
  // Seed documents with admin/owner bypass token
  await seedDoc('friend_requests/req1', {
    senderId: { stringValue: 'alice' },
    receiverId: { stringValue: 'bob' },
    users: {
      arrayValue: {
        values: [{ stringValue: 'alice' }, { stringValue: 'bob' }, { stringValue: 'charlie' }],
      },
    },
  });
  await seedDoc('masked_call_requests/call1', { callerUid: { stringValue: 'alice' } });
  await seedDoc('masked_call_rate_limits/alice', { count: { integerValue: '1' } });
  await seedDoc('notification_delivery_queue/q1', { targetUid: { stringValue: 'alice' } });

  const aliceToken = makeEmulatorJwt('alice');
  const bobToken = makeEmulatorJwt('bob');
  const charlieToken = makeEmulatorJwt('charlie');
  const outsiderToken = makeEmulatorJwt('outsider');

  await t.test('Server-only collections deny unauthenticated and normal authenticated users', async () => {
    for (const p of [
      'masked_call_requests/call1',
      'masked_call_rate_limits/alice',
      'notification_delivery_queue/q1',
    ]) {
      assert.equal((await req('GET', p)).status, 403, `Unauth GET ${p} must be denied`);
      assert.equal((await req('GET', p, { token: aliceToken })).status, 403, `Auth GET ${p} must be denied`);
      assert.equal(
        (await req('PATCH', p, { token: aliceToken, fields: { hacked: { booleanValue: true } } })).status,
        403,
        `Auth PATCH ${p} must be denied`
      );
    }
  });

  await t.test('friend_requests allows sender, receiver, and users-array members to read; denies outsider and unauth', async () => {
    assert.equal((await req('GET', 'friend_requests/req1')).status, 403, 'Unauth read denied');
    assert.equal((await req('GET', 'friend_requests/req1', { token: outsiderToken })).status, 403, 'Outsider read denied');
    assert.equal((await req('GET', 'friend_requests/req1', { token: aliceToken })).status, 200, 'Sender read allowed');
    assert.equal((await req('GET', 'friend_requests/req1', { token: bobToken })).status, 200, 'Receiver read allowed');
    assert.equal((await req('GET', 'friend_requests/req1', { token: charlieToken })).status, 200, 'users-array member read allowed');
  });

  await t.test('friend_requests denies all client writes (create, update, delete)', async () => {
    assert.equal(
      (await req('PATCH', 'friend_requests/req2', {
        token: aliceToken,
        fields: { senderId: { stringValue: 'alice' }, receiverId: { stringValue: 'bob' } },
      })).status,
      403
    );
    assert.equal((await req('DELETE', 'friend_requests/req1', { token: aliceToken })).status, 403);
  });

  await t.test('users/{uid} create blocks self-assigned admin/super_admin privilege escalation', async () => {
    const res = await req('PATCH', 'users/attacker', {
      token: makeEmulatorJwt('attacker', { phone_number: '+905551112233' }),
      fields: {
        uid: { stringValue: 'attacker' },
        admin: { booleanValue: true },
        role: { stringValue: 'super_admin' },
      },
    });
    assert.equal(res.status, 403, 'Self-assigned admin/super_admin create must be denied');
  });
});
