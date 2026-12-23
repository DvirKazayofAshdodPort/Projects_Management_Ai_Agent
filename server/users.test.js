import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { createApp } from './app.js';
import { hashCode } from './auth.js';
import { createTestDb } from './test-db.js';

const pepper = 'test-pepper-'.repeat(3);
const CODE = '482913';
const codeHash = await hashCode(CODE, pepper);
const NEW_USER = { name: 'נועם', phone: '050-333-4444', code: '735164', role: 'viewer' };
let db;
let server;

beforeEach(async () => {
  db = createTestDb();
  const add = db.prepare('INSERT INTO managers (name, phone, code_hash, role) VALUES (?, ?, ?, ?)');
  add.run('דנה', '0501112222', codeHash, 'manager');
  add.run('צופה', '0502223333', codeHash, 'viewer');
  await new Promise((resolve) => { server = createApp(db, { pepper }).listen(0, '127.0.0.1', resolve); });
});
afterEach(() => { server.closeAllConnections(); server.close(); });

async function call(method, path, { body, cookie } = {}) {
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
    method, body: body && JSON.stringify(body),
    headers: { ...(cookie && { cookie }), ...(body && { 'content-type': 'application/json' }) } });
  return { status: res.status, body: await res.json(), cookie: res.headers.get('set-cookie')?.split(';')[0] };
}
const signIn = (phone, code = CODE) => call('POST', '/auth/login', { body: { phone, code } });
const count = () => db.prepare('SELECT COUNT(*) AS n FROM managers').get().n;

test('מנהל מוסיף צופה ומנהל, והם מתחברים בתפקיד שנבחר', async () => {
  const { cookie } = await signIn('0501112222');
  const created = await call('POST', '/users', { cookie, body: NEW_USER });
  assert.deepEqual([created.status, created.body], [201, { name: 'נועם', phone: '0503334444', role: 'viewer' }]);
  assert.equal((await signIn('0503334444', NEW_USER.code)).body.manager.role, 'viewer');

  const manager = { name: 'רון', phone: '0504445555', code: '918273', role: 'manager' };
  assert.equal((await call('POST', '/users', { cookie, body: manager })).status, 201);
  assert.equal((await signIn(manager.phone, manager.code)).body.manager.role, 'manager');

  const { users } = (await call('GET', '/users', { cookie })).body;
  assert.deepEqual(users.map((u) => u.name), ['דנה', 'צופה', 'נועם', 'רון']);
  assert.deepEqual(Object.keys(users[0]).sort(), ['active', 'createdAt', 'name', 'phone', 'role']);
});

test('צופה ומי שלא מחובר לא רואים משתמשים ולא מוסיפים', async () => {
  const { cookie } = await signIn('0502223333');
  for (const [options, status] of [[{ cookie }, 403], [{}, 401]]) {
    assert.equal((await call('GET', '/users', options)).status, status);
    assert.equal((await call('POST', '/users', { ...options, body: NEW_USER })).status, status);
  }
  assert.equal(count(), 2);
});

test('כפילות ופרטים לא תקינים נדחים', async () => {
  const { cookie } = await signIn('0501112222');
  for (const [change, status] of [[{ phone: '+972501112222' }, 409], [{ name: ' דנה ' }, 409], [{ name: ' ' }, 400],
    [{ phone: '123' }, 400], [{ code: '12345' }, 400], [{ role: 'admin' }, 400], [{ role: undefined }, 400],
    [{ active: 1 }, 400]]) {
    const res = await call('POST', '/users', { cookie, body: { ...NEW_USER, ...change } });
    assert.equal(res.status, status, JSON.stringify(change));
  }
  assert.equal(count(), 2);
});
