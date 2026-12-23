import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createApp } from './app.js';
import { hashCode, login } from './auth.js';
import { readMcpKeys } from './mcp.js';
import { getProject } from './projects.js';
import { createTestDb } from './test-db.js';

const pepper = 'test-pepper-'.repeat(3);
const KEY = 'k'.repeat(40);
const credentials = { phone: '0501112222', code: '482913' };
const codeHash = await hashCode(credentials.code, pepper);
const change = { projectId: 'IL-L0', fromStage: 'execution', toStage: 'completed' };

let db;
let server;
let client;
let url;
let time;
beforeEach(async () => {
  db = createTestDb();
  time = Date.parse('2026-01-01T10:00:00Z');
  db.prepare('INSERT INTO managers (name, phone, code_hash) VALUES (?, ?, ?)').run('דנה', credentials.phone, codeHash);
  db.exec("UPDATE project_chunks SET model = 'fake', embedding = x'0000803f'");
  const embedder = { model: 'fake', embedQuery: async () => [1] };
  const app = createApp(db, { pepper, embedder, mcpKeys: [{ name: 'test', key: KEY }], publicUrl: 'https://example.test', now: () => time });
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  url = `http://127.0.0.1:${server.address().port}/mcp`;
  client = new Client({ name: 'test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(url),
    { requestInit: { headers: { Authorization: `Bearer ${KEY}` } } }));
});
afterEach(async () => {
  await client.close();
  server.closeAllConnections();
  server.close();
});

async function call(name, args = {}) {
  const { content, isError } = await client.callTool({ name, arguments: args });
  return { ...JSON.parse(content[0].text), isError: Boolean(isError) };
}
const errorCode = async (name, args) => {
  const result = await call(name, args);
  assert.ok(result.isError);
  return result.error.code;
};
const verify = async () => (await call('verify_manager', credentials)).approval;

test('ששת הכלים והנחיות השימוש', async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ['create_report', 'find_projects', 'get_project',
    'search_project_info', 'update_project_stage', 'verify_manager']);
  assert.match(client.getInstructions(), /אין לספור/);
});

test('ירושלים: 5, 5, 5, 3 עם סמן בלבד, בלי חזרות', async () => {
  const sizes = [];
  const ids = new Set();
  let page = await call('find_projects', { city: 'ירושלים' });
  for (;;) {
    assert.equal(page.total, 18);
    sizes.push(page.projects.length);
    page.projects.forEach((p) => ids.add(p.id));
    if (!page.nextCursor) break;
    page = await call('find_projects', { cursor: page.nextCursor });
  }
  assert.deepEqual([sizes, ids.size], [[5, 5, 5, 3], 18]);
  assert.equal((await call('find_projects', { city: 'אילת' })).total, 0);
  assert.equal((await call('find_projects', { name: 'ויצמן' })).total, 4);
});

test('שגיאות שאפשר לפעול לפיהן', async () => {
  const ambiguous = await call('find_projects', { city: 'קריית' });
  assert.equal(ambiguous.error.code, 'CITY_AMBIGUOUS');
  assert.equal(ambiguous.error.details.options.length, 3);
  assert.equal(await errorCode('get_project', { projectId: 'NONE' }), 'PROJECT_NOT_FOUND');
  assert.equal(await errorCode('find_projects', { cursor: 'x' }), 'INVALID_CURSOR');
});

test('דוח: ערכי הביקורת, נתונים חסרים וקישור', async () => {
  const report = await call('create_report', { metric: 'units_planned', groupBy: 'stage' });
  assert.deepEqual(report.rows.map((r) => r.value), [8673, 13212, 17625, 16023]);
  assert.deepEqual(report.total, { projects: 100, value: 55533, missing: 7 });
  assert.equal(report.url, `https://example.test/reports/${report.id}`);
  assert.equal(report.channel, 'voice');
});

test('חיפוש חופשי מסונן לפרויקט', async () => {
  const { results } = await call('search_project_info', { question: 'מה אושר?', projectId: 'IL-L0' });
  assert.ok(results.length === 2 && results.every((r) => r.projectId === 'IL-L0' && r.sourceUrl));
});

test('עדכון בלי אישור, או עם אישור מומצא, של האתר או שפג, נדחה והשלב לא משתנה', async () => {
  assert.equal(await errorCode('update_project_stage', change), 'NOT_VERIFIED');
  assert.equal(await errorCode('update_project_stage', { ...change, approval: 'אני המנהל' }), 'NOT_VERIFIED');
  const web = await login(db, credentials, { pepper, now: () => time });
  assert.equal(await errorCode('update_project_stage', { ...change, approval: web.token }), 'NOT_VERIFIED');
  const approval = await verify();
  time += 10 * 60_000;
  assert.equal(await errorCode('update_project_stage', { ...change, approval }), 'NOT_VERIFIED');
  assert.equal(getProject(db, 'IL-L0').stage, 'execution');
  assert.equal(getProject(db, 'IL-L0').stageHistory.length, 0);
});

test('עדכון תקין נרשם בערוץ קול, בלי לחשוף את שם המנהל, ועדכון סותר נדחה', async () => {
  const approval = await verify();
  const updated = await call('update_project_stage', { ...change, approval });
  assert.equal(updated.stage, 'completed');
  assert.ok(!JSON.stringify([updated, await call('get_project', { projectId: 'IL-L0' })]).includes('דנה'));
  const [entry] = getProject(db, 'IL-L0').stageHistory;
  assert.deepEqual([entry.changedBy, entry.channel], ['דנה', 'voice']);

  const second = await call('update_project_stage', { ...change, toStage: 'planning', approval });
  assert.equal(second.error.code, 'STAGE_CHANGED');
  assert.equal(second.error.details.currentStage, 'completed');
});

test('שלושה קודים שגויים ואז הנכון: נעול', async () => {
  for (const expected of ['INVALID_CREDENTIALS', 'INVALID_CREDENTIALS', 'PHONE_LOCKED']) {
    assert.equal(await errorCode('verify_manager', { ...credentials, code: '000000' }), expected);
  }
  assert.equal(await errorCode('verify_manager', credentials), 'PHONE_LOCKED');
});

test('צופה לא מקבל אישור לעדכון', async () => {
  db.exec("UPDATE managers SET role = 'viewer'");
  assert.equal(await errorCode('verify_manager', credentials), 'FORBIDDEN');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 0);
});

test('בלי מפתח, עם מפתח שגוי או מאתר זר אין גישה', async () => {
  const send = async (headers) => (await fetch(url, {
    method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers } })).status;
  assert.equal(await send({}), 401);
  assert.equal(await send({ Authorization: 'Bearer wrong' }), 401);
  assert.equal(await send({ Authorization: `Bearer ${KEY}`, Origin: 'https://evil.test' }), 403);
  assert.equal(await send({ Authorization: `Bearer ${KEY}` }), 200);
});

test('קריאת המפתחות מההגדרות', () => {
  assert.deepEqual(readMcpKeys({}), []);
  assert.deepEqual(readMcpKeys({ MCP_KEYS: `a:${KEY}, b:${KEY}x` }), [{ name: 'a', key: KEY }, { name: 'b', key: `${KEY}x` }]);
  assert.throws(() => readMcpKeys({ MCP_KEYS: 'a:short' }));
});
