import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createApp } from './app.js';
import { hashCode, login } from './auth.js';
import { createTestDb } from './test-db.js';

const pepper = 'test-pepper-'.repeat(3);
const credentials = { phone: '0501112222', code: '482913' };
let db;
let server;
let base;

before(async () => {
  db = createTestDb();
  db.prepare('INSERT INTO managers (name, phone, code_hash) VALUES (?, ?, ?)')
    .run('דנה', credentials.phone, await hashCode(credentials.code, pepper));
  await new Promise((resolve) => { server = createApp(db, { pepper }).listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => server.close());

async function call(method, path, { body, cookie, raw } = {}) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  if (body || raw) headers['content-type'] = 'application/json';
  const res = await fetch(base + path, { method, headers, body: raw ?? (body && JSON.stringify(body)) });
  const text = await res.text();
  return { status: res.status, body: text && JSON.parse(text), setCookie: res.headers.get('set-cookie') };
}
async function signIn() {
  const res = await call('POST', '/auth/login', { body: credentials });
  assert.equal(res.status, 200);
  return { res, cookie: res.setCookie.split(';')[0] };
}

test('כל נתיב מוגן מחזיר 401 בלי התחברות', async () => {
  const routes = [['GET', '/auth/me'], ['POST', '/auth/logout'], ['GET', '/projects'],
    ['GET', '/projects/IL-L0'], ['PATCH', '/projects/IL-L0/stage'], ['POST', '/reports'], ['GET', '/reports'],
    ['POST', '/projects'], ['PATCH', '/projects/IL-L0']];
  for (const [method, path] of routes) {
    const res = await call(method, path);
    assert.equal(res.status, 401, `${method} ${path}`);
    assert.equal(res.body.error.code, 'NOT_VERIFIED');
  }
});

test('התחברות, cookie מוגן והתנתקות', async () => {
  const { res, cookie } = await signIn();
  assert.match(res.setCookie, /HttpOnly/);
  assert.match(res.setCookie, /SameSite=Strict/);
  assert.ok(!JSON.stringify(res.body).includes(cookie.split('=')[1]));
  assert.equal((await call('GET', '/auth/me', { cookie })).body.manager.name, 'דנה');
  assert.equal((await call('POST', '/auth/logout', { cookie })).status, 204);
  assert.equal((await call('GET', '/auth/me', { cookie })).status, 401);
});

test('אישור של הסוכן הקולי לא פותח את האתר', async () => {
  const { token } = await login(db, credentials, { pepper, channel: 'voice' });
  assert.equal((await call('GET', '/projects', { cookie: `session=${token}` })).status, 401);
});

test('רשימה, סינון ופרטים', async () => {
  const { cookie } = await signIn();
  assert.equal((await call('GET', '/projects', { cookie })).body.projects.length, 100);
  const city = encodeURIComponent('ירושלים');
  assert.equal((await call('GET', `/projects?city=${city}`, { cookie })).body.projects.length, 18);
  assert.equal((await call('GET', '/projects?stage=x', { cookie })).status, 400);
  assert.equal((await call('GET', '/projects/IL-L0', { cookie })).body.timeline.length, 5);
  assert.equal((await call('GET', '/projects/NONE', { cookie })).status, 404);
});

test('עדכון שלב, ואז 409 עם המצב העדכני', async () => {
  const { cookie } = await signIn();
  const body = { fromStage: 'execution', toStage: 'completed' };
  const first = await call('PATCH', '/projects/IL-L0/stage', { cookie, body });
  assert.equal(first.status, 200);
  assert.equal(first.body.stageHistory[0].channel, 'system');
  const second = await call('PATCH', '/projects/IL-L0/stage', { cookie, body });
  assert.equal(second.status, 409);
  assert.equal(second.body.error.details.currentStage, 'completed');
});

test('צופה רואה פרויקטים ומפיק דוחות, אבל לא משנה כלום', async () => {
  const viewer = { phone: '0503334444', code: '735164' };
  db.prepare("INSERT INTO managers (name, phone, code_hash, role) VALUES ('נועם', ?, ?, 'viewer')")
    .run(viewer.phone, await hashCode(viewer.code, pepper));
  const signedIn = await call('POST', '/auth/login', { body: viewer });
  assert.deepEqual(signedIn.body.manager, { name: 'נועם', role: 'viewer' });
  const cookie = signedIn.setCookie.split(';')[0];
  assert.equal((await call('GET', '/auth/me', { cookie })).body.manager.role, 'viewer');
  assert.equal((await call('GET', '/projects', { cookie })).status, 200);
  assert.equal((await call('POST', '/reports',
    { cookie, body: { metric: 'project_count', groupBy: 'stage' } })).status, 201);

  const before = (await call('GET', '/projects/IL-L1', { cookie })).body;
  const { total } = (await call('GET', '/projects', { cookie })).body;
  const toStage = before.stage === 'completed' ? 'planning' : 'completed';
  for (const [method, path, body] of [
    ['PATCH', '/projects/IL-L1/stage', { fromStage: before.stage, toStage }],
    ['PATCH', '/projects/IL-L1', { unitsPlanned: 1 }],
    ['POST', '/projects', { name: 'חדש', city: 'אילת', track: 'פינוי בינוי', stage: 'start',
      lat: 29.55, lng: 34.95, locationPrecision: 'site' }]]) {
    const res = await call(method, path, { cookie, body });
    assert.deepEqual([res.status, res.body.error.code], [403, 'FORBIDDEN'], `${method} ${path}`);
  }
  assert.deepEqual((await call('GET', '/projects/IL-L1', { cookie })).body, before);
  assert.equal((await call('GET', '/projects', { cookie })).body.total, total);
});

test('דוח נוצר בהתחברות ונפתח מקישור בלי התחברות', async () => {
  const { cookie } = await signIn();
  const created = await call('POST', '/reports',
    { cookie, body: { metric: 'units_planned', groupBy: 'city' } });
  assert.equal(created.status, 201);
  assert.deepEqual((await call('GET', `/reports/${created.body.id}`)).body, created.body);
  assert.equal((await call('GET', '/reports/none')).status, 404);
});

test('JSON פגום נדחה בלי שהקוד נרשם בלוג או חוזר בתשובה', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  const res = await call('POST', '/auth/login', { raw: '{"code":"482913"' });
  assert.equal(res.status, 400);
  assert.ok(!JSON.stringify(res.body).includes('482913'));
  assert.equal(log.mock.callCount(), 0);
  assert.equal((await call('POST', '/auth/login')).status, 400);
});

test('הוספה ועריכה דרך ה-API, ורשימת הדוחות', async () => {
  const { cookie } = await signIn();
  const created = await call('POST', '/projects', { cookie, body: {
    name: 'חדש', city: 'אילת', track: 'פינוי בינוי', stage: 'start', lat: 29.55, lng: 34.95, locationPrecision: 'site' } });
  assert.equal(created.status, 201);
  const edited = await call('PATCH', `/projects/${created.body.id}`, { cookie, body: { unitsPlanned: 12 } });
  assert.deepEqual([edited.status, edited.body.unitsPlanned, edited.body.name], [200, 12, 'חדש']);
  assert.equal((await call('PATCH', '/projects/IL-L0', { cookie, body: { stage: 'start' } })).status, 400);

  const report = await call('POST', '/reports', { cookie, body: { metric: 'project_count', groupBy: 'stage' } });
  const { reports } = (await call('GET', '/reports', { cookie })).body;
  assert.equal(reports[0].id, report.body.id);
  assert.deepEqual(reports[0].total, report.body.total);
});
