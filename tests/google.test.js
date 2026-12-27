import test from 'node:test';
import assert from 'node:assert/strict';
import { loginRequest, isReturn, readReturn, SCOPE } from '../js/google.js';

const now = Date.parse('2026-12-26T15:00:00Z');
const ask = () => loginRequest({ clientId: 'id', redirect: 'https://x.test/priliv/', mode: 'join', email: 'me@x.test', now });
const back = (o) => `#${new URLSearchParams({ access_token: 'T', token_type: 'Bearer', expires_in: '3600', scope: `openid ${SCOPE}`, ...o })}`;

test('запрос входа: только временный токен и только свои файлы', () => {
  const { url, pending } = ask();
  const u = new URL(url); const q = Object.fromEntries(u.searchParams);
  assert.equal(u.origin + u.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.deepEqual(q, { client_id: 'id', redirect_uri: 'https://x.test/priliv/', response_type: 'token', scope: 'https://www.googleapis.com/auth/drive.file', state: pending.state, login_hint: 'me@x.test' });
  assert.match(pending.state, /^[0-9a-f]{32}$/);
  assert.notEqual(ask().pending.state, pending.state);
});
test('ответ Google принимается и истекает на минуту раньше', () => {
  const { pending } = ask(); const hash = back({ state: pending.state });
  assert.ok(isReturn(hash)); assert.ok(!isReturn('')); assert.ok(!isReturn('#home'));
  assert.deepEqual(readReturn(hash, pending, now), { mode: 'join', token: 'T', exp: now + 3540000 });
});
test('чужой, устаревший и неполный ответ отвергается', () => {
  const { pending } = ask(); const state = pending.state;
  const bad = (o, p = pending, t = now) => assert.throws(() => readReturn(back({ state, ...o }), p, t), { code: 'LOGIN' });
  bad({ state: 'other' }); bad({}, null); bad({}, pending, now + 11 * 60000); bad({ scope: 'openid' });
  assert.throws(() => readReturn(`#error=access_denied&state=${state}`, pending, now), /не выдан/);
});
