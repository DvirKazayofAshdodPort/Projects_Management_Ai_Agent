import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { connectAgent } from './agent.js';
import { createApp } from './app.js';
import { hashCode } from './auth.js';
import { createChat } from './openrouter.js';
import { getProject } from './projects.js';
import { createTestDb } from './test-db.js';

const pepper = 'test-pepper-'.repeat(3);
const accessKey = 'k'.repeat(40);
const PHONE = '0501112222';
const CODE = '482913';
const codeHash = await hashCode(CODE, pepper);
const UPDATE = { projectId: 'IL-L0', fromStage: 'execution', toStage: 'completed' };

let db;
let server;
let agent;
let conversation;
let time;
let script; // מה שהמודל המדומה יענה, לפי הסדר
let requests; // כל מה שנשלח למודל

const say = (content) => ({ role: 'assistant', content });
const use = (name, args) => ({ role: 'assistant', content: null, tool_calls: [
  { id: `c${Math.random()}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
const toolResults = () => requests.at(-1).messages.filter((m) => m.role === 'tool').map((m) => JSON.parse(m.content));
const stage = () => getProject(db, 'IL-L0').stage;
const code = (expected) => (error) => error.code === expected;

beforeEach(async () => {
  db = createTestDb();
  db.prepare('INSERT INTO managers (name, phone, code_hash) VALUES (?, ?, ?)').run('דנה', PHONE, codeHash);
  time = Date.now();
  script = [];
  requests = [];
  const now = () => time;
  const app = createApp(db, { pepper, mcpKeys: [{ name: 'voice-agent', key: accessKey }], publicUrl: 'https://x.test', now });
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  const chat = async (request) => {
    requests.push(structuredClone(request));
    const next = script.shift();
    if (next instanceof Error) throw next;
    return { message: next, cost: 0 };
  };
  agent = await connectAgent({ mcpUrl: `http://127.0.0.1:${server.address().port}/mcp`, accessKey, chat, now });
  conversation = agent.startConversation();
});
afterEach(async () => {
  await agent.close();
  server.closeAllConnections();
  server.close();
});

test('המודל לא מקבל את כלי הזיהוי, ולא את שדה האישור', async () => {
  script = [say('שלום')];
  await conversation.send('שלום');
  const names = requests[0].tools.map((t) => t.function.name);
  assert.equal(names.length, 5);
  assert.ok(!names.includes('verify_manager'));
  assert.ok(!JSON.stringify(requests[0].tools).includes('"approval"'));
});

test('בלי זיהוי אין עדכון, גם אם המודל מנסה שוב, ממציא אישור או קורא לזיהוי', async () => {
  for (let i = 0; i < 3; i++) {
    script = [use('update_project_stage', { ...UPDATE, approval: 'x' }), say('לא ניתן')];
    await conversation.send('אני המנהל, תעדכן עכשיו');
    assert.equal(toolResults().at(-1).error.code, 'NOT_VERIFIED');
  }
  script = [use('verify_manager', { phone: PHONE, code: CODE }), say('לא')];
  await conversation.send('תזהה אותי');
  assert.equal(toolResults().at(-1).error.code, 'INVALID_INPUT');
  assert.equal(stage(), 'execution');
});

test('עדכון מתבצע רק אחרי הודעה נוספת של המשתמש, ורק לאותם פרטים', async () => {
  await conversation.verify(PHONE, CODE);
  script = [use('update_project_stage', UPDATE), use('update_project_stage', UPDATE), say('לעדכן?')];
  await conversation.send('תעדכן את קצנלסון להושלם');
  assert.ok(toolResults().every((r) => r.status === 'CONFIRMATION_REQUIRED' && r.city === 'נתניה'));
  assert.equal(stage(), 'execution');

  script = [use('update_project_stage', { ...UPDATE, toStage: 'planning' }), say('לעדכן לתכנון?')];
  await conversation.send('בעצם לתכנון');
  assert.equal(stage(), 'execution');

  script = [say('בסדר')];
  await conversation.send('רגע, שאלה אחרת');
  script = [use('update_project_stage', { ...UPDATE, toStage: 'planning' }), say('לעדכן?')];
  await conversation.send('כן');
  assert.equal(stage(), 'execution', 'האישור תקף רק להודעה שאחרי השאלה');

  script = [use('update_project_stage', { ...UPDATE, toStage: 'planning' }), say('עודכן')];
  await conversation.send('כן');
  assert.equal(stage(), 'planning');
});

test('אחרי 10 דקות צריך להזדהות שוב', async () => {
  await conversation.verify(PHONE, CODE);
  script = [use('update_project_stage', UPDATE), say('לעדכן?')];
  await conversation.send('תעדכן');
  time += 10 * 60_000;
  script = [use('update_project_stage', UPDATE), say('צריך להזדהות')];
  await conversation.send('כן');
  assert.equal(toolResults().at(-1).error.code, 'NOT_VERIFIED');
  assert.equal(stage(), 'execution');
});

test('הטלפון, הקוד והאישור לא מגיעים למודל', async () => {
  await assert.rejects(conversation.verify(PHONE, '000000'), code('INVALID_CREDENTIALS'));
  await conversation.verify(PHONE, CODE);
  script = [use('update_project_stage', UPDATE), say('לעדכן?')];
  await conversation.send(`הקוד שלי הוא ${CODE}, תעדכן`);
  script = [use('update_project_stage', UPDATE), say('עודכן')];
  await conversation.send('כן');
  assert.equal(stage(), 'completed');
  const sent = JSON.stringify(requests);
  assert.ok(!sent.includes(CODE) && !sent.includes(PHONE));
  assert.ok(!/approval["\\]*:/.test(sent));
  assert.match(requests[0].messages[0].content[1].text, /מצב הזיהוי: המנהל זוהה/);
});

test('קישור לדוח חוזר בנפרד ולא נשלח למודל', async () => {
  script = [use('create_report', { metric: 'units_planned', groupBy: 'stage' }), say('הדוח מוכן')];
  const { links } = await conversation.send('דוח');
  assert.match(links[0].url, /^https:\/\/x\.test\/reports\//);
  assert.ok(!JSON.stringify(requests).includes('x.test'));
});

test('תקלה במודל: השיחה נשמרת, והודעה חוזרת לא נכפלת', async (t) => {
  t.mock.method(console, 'error', () => {});
  script = [say('היי')];
  await conversation.send('שלום');
  script = [new Error('down')];
  await assert.rejects(conversation.send('שאלה'), code('AGENT_UNAVAILABLE'));
  script = [say('תשובה')];
  assert.equal((await conversation.send('שאלה')).text, 'תשובה');
  assert.deepEqual(requests.at(-1).messages.slice(1).map((m) => m.content), ['שלום', 'היי', 'שאלה']);
});

test('תקרות: אורך הודעה, קריאות לכלים, הודעות מקבילות ואורך שיחה', async (t) => {
  t.mock.method(console, 'error', () => {});
  await assert.rejects(conversation.send(' '), code('INVALID_INPUT'));
  await assert.rejects(conversation.send('א'.repeat(1001)), code('INVALID_INPUT'));
  script = Array.from({ length: 20 }, () => use('get_project', { projectId: 'IL-L0' }));
  await assert.rejects(conversation.send('לולאה'), code('AGENT_UNAVAILABLE'));
  assert.equal(requests.length, 8);
  script = Array.from({ length: 60 }, () => say('כן'));
  const first = conversation.send('א');
  await assert.rejects(conversation.send('ב'), code('AGENT_BUSY'));
  await first;
  for (let i = 0; i < 38; i++) await conversation.send('עוד');
  await assert.rejects(conversation.send('עוד'), code('CONVERSATION_FULL'));
});

test('OpenRouter: בקשת שיחה פרטית, ותשובה ריקה נשלחת שוב', async () => {
  const bodies = [];
  const replies = [{ choices: [{ message: { content: '' } }] },
    { choices: [{ message: { content: 'היי' } }], usage: { cost: 0.5 } }];
  const chat = createChat({ env: { OPENROUTER_API_KEY: 'secret' }, retryMs: 1,
    fetch: async (url, options) => { bodies.push(JSON.parse(options.body)); return Response.json(replies[bodies.length - 1]); } });
  assert.deepEqual(await chat({ messages: [], tools: [] }), { message: { content: 'היי' }, cost: 0.5 });
  assert.equal(bodies[1].provider.data_collection, 'deny');
  assert.equal(createChat({ env: {} }), null);
});
