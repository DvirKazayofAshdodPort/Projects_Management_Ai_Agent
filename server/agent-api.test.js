import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { connectAgent } from './agent.js';
import { createApp } from './app.js';
import { hashCode } from './auth.js';
import { removeCodes } from './codes.js';
import { readDailyBudget } from './limits.js';
import { createSpeech, vocabulary } from './speech.js';
import { createTestDb } from './test-db.js';

const pepper = 'test-pepper-'.repeat(3);
const key = 'k'.repeat(40);
const PHONE = '0501112222';
const CODE = '482913';
const codeHash = await hashCode(CODE, pepper);

let db;
let server;
let base;
let time;
let agent;
let heard; // מה שהתמלול המדומה יחזיר
let spoken; // מה שנשלח להקראה
let requests; // מה שנשלח למודל
let cost;

beforeEach(async () => {
  db = createTestDb();
  db.prepare('INSERT INTO managers (name, phone, code_hash) VALUES (?, ?, ?)').run('דנה', PHONE, codeHash);
  time = Date.now();
  heard = 'שלום';
  spoken = [];
  requests = [];
  cost = 0.01;
  const now = () => time;
  const app = createApp(db, {
    pepper, now, mcpKeys: [{ name: 'voice-agent', key }],
    agent: {
      connect: async (chat) => {
        agent = await connectAgent({ mcpUrl: `http://127.0.0.1:${server.address().port}/mcp`, accessKey: key, chat, now });
        return agent;
      },
      chat: async (request) => {
        requests.push(structuredClone(request));
        return { message: { role: 'assistant', content: `תשובה ${requests.length}` }, cost };
      },
      speech: {
        transcribe: async () => ({ text: heard, cost: 0 }),
        speak: async (text) => { spoken.push(text); return { stream: new Blob(['pcm-audio']).stream(), cost: 0 }; },
      },
      dailyBudget: 1,
    },
  });
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${server.address().port}/api/agent`;
});
afterEach(async () => {
  await agent?.close();
  agent = null;
  server.closeAllConnections();
  server.close();
});

async function call(method, path, { token, body, audio, type = 'audio/webm' } = {}) {
  const headers = { ...(token && { authorization: `Bearer ${token}` }) };
  if (body) headers['content-type'] = 'application/json';
  if (audio) headers['content-type'] = type;
  const res = await fetch(base + path, { method, headers, body: audio ?? (body && JSON.stringify(body)) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* קול או תשובה ריקה */ }
  return { status: res.status, text, json, code: json?.error?.code, headers: res.headers };
}
const open = async () => (await call('POST', '/conversations')).json.token;

test('שיחה: תמלול, תשובה והקראה של התשובה האחרונה בלבד', async () => {
  const token = await open();
  assert.equal((await call('POST', '/speech', { token })).status, 400);
  const { json } = await call('POST', '/transcriptions', { token, audio: Buffer.from('x'), type: 'audio/webm;codecs=opus' });
  assert.deepEqual(json, { text: 'שלום' });
  assert.deepEqual((await call('POST', '/messages', { token, body: { text: 'שלום' } })).json, { text: 'תשובה 1', links: [] });
  const audio = await call('POST', '/speech', { token, body: { text: 'טקסט אחר' } });
  assert.equal(audio.text, 'pcm-audio');
  assert.equal(audio.headers.get('x-sample-rate'), '24000');
  assert.deepEqual(spoken, ['תשובה 1']);
  assert.equal((await call('POST', '/speech', { token })).status, 400, 'כל תשובה מוקראת פעם אחת');
});

test('בלי מפתח שיחה אין גישה, ושיחות לא מתערבבות', async () => {
  for (const path of ['/messages', '/speech', '/verify', '/transcriptions']) {
    assert.equal((await call('POST', path, { body: { text: 'x' } })).code, 'CONVERSATION_ENDED');
  }
  const [a, b] = [await open(), await open()];
  assert.equal((await call('POST', '/verify', { token: a, body: { phone: PHONE, code: CODE } })).status, 200);
  await call('POST', '/messages', { token: b, body: { text: 'סוד של ב' } });
  assert.match(JSON.stringify(requests[0].messages[0]), /המנהל לא זוהה/);
  await call('POST', '/messages', { token: a, body: { text: 'שאלה' } });
  assert.match(JSON.stringify(requests[1].messages[0]), /המנהל זוהה/);
  assert.ok(!JSON.stringify(requests[1]).includes('סוד של ב'));
});

test('זיהוי: האישור לא חוזר לדפדפן, קוד שגוי נדחה והטלפון ננעל', async () => {
  const token = await open();
  const good = await call('POST', '/verify', { token, body: { phone: PHONE, code: CODE } });
  assert.deepEqual(Object.keys(good.json), ['expiresAt']);
  for (let i = 0; i < 3; i++) await call('POST', '/verify', { token, body: { phone: PHONE, code: '000000' } });
  assert.equal((await call('POST', '/verify', { token, body: { phone: PHONE, code: CODE } })).status, 429);
  assert.equal((await call('POST', '/verify', { token, body: { phone: 5 } })).code, 'INVALID_INPUT');
});

test('שיחה נמחקת בסיום ואחרי 15 דקות בלי פעילות', async () => {
  const ended = await open();
  assert.equal((await call('DELETE', '/conversations', { token: ended })).status, 204);
  assert.equal((await call('POST', '/messages', { token: ended, body: { text: 'x' } })).status, 410);
  const idle = await open();
  time += 14 * 60_000;
  assert.equal((await call('POST', '/messages', { token: idle, body: { text: 'x' } })).status, 200);
  time += 15 * 60_000;
  assert.equal((await call('POST', '/messages', { token: idle, body: { text: 'x' } })).status, 410);
});

test('הגבלות: קצב, מספר שיחות, הקלטה ותקרה יומית', async () => {
  const token = await open();
  const send = (options) => call('POST', '/transcriptions', { token, ...options });
  assert.equal((await send({ audio: Buffer.alloc(1_100_000) })).code, 'INVALID_INPUT');
  assert.equal((await send({ audio: Buffer.from('x'), type: 'text/plain' })).code, 'INVALID_INPUT');

  cost = 1;
  assert.equal((await call('POST', '/messages', { token, body: { text: 'x' } })).status, 200);
  assert.equal((await call('POST', '/messages', { token, body: { text: 'x' } })).code, 'BUDGET_REACHED');
  assert.equal((await send({ audio: Buffer.from('x') })).code, 'BUDGET_REACHED');

  for (let i = 0; i < 9; i++) await open();
  assert.equal((await call('POST', '/conversations')).code, 'TOO_MANY_REQUESTS');
  const statuses = [];
  for (let i = 0; i < 60; i++) statuses.push((await call('POST', '/speech', { token })).status);
  assert.equal(statuses.at(-1), 429);
  for (let i = 0; i < 4; i++) {
    time += 60_000;
    for (let j = 0; j < 10; j++) await open();
  }
  time += 60_000;
  assert.equal((await call('POST', '/conversations')).code, 'AGENT_FULL');
  time += 24 * 60 * 60_000;
  const tomorrow = await open();
  assert.equal((await call('POST', '/messages', { token: tomorrow, body: { text: 'x' } })).status, 200);
});

test('בלי הגדרות הסוכן סגור, ושאר השרת עובד', async () => {
  const plain = createApp(db, { pepper });
  const other = await new Promise((resolve) => { const s = plain.listen(0, '127.0.0.1', () => resolve(s)); });
  const res = await fetch(`http://127.0.0.1:${other.address().port}/api/agent/conversations`, { method: 'POST' });
  assert.equal(res.status, 503);
  other.closeAllConnections();
  other.close();
});

test('קוד שנאמר בקול מוסר, ומספרים רגילים נשארים', async () => {
  for (const code of ['482913', '4 8 2 9 1 3', '4, 8, 2, 9, 1, 3', '48 29 13', '482 913', '482-913',
    'ארבע שמונה שתיים תשע אחת שלוש', 'ארבע, שמונה, שתיים, תשע, אחת, שלוש']) {
    assert.equal(removeCodes(`הקוד ${code}.`), 'הקוד [קוד הוסר].', code);
  }
  for (const text of ['איסלנד 16-22 / מקסיקו 4', 'תוכנית 505-0858258', '55,533 דירות', 'בניינים 7, 8, 9',
    'איסלנד שש עשרה עד עשרים ושתיים, מקסיקו ארבע', 'שלב ארבע שלוש שתיים אחת']) {
    assert.equal(removeCodes(text), text);
  }
  heard = 'הקוד שלי ארבע שמונה שתיים תשע אחת שלוש';
  const { json } = await call('POST', '/transcriptions', { token: await open(), audio: Buffer.from('x') });
  assert.equal(json.text, 'הקוד שלי [קוד הוסר]');
});

test('OpenRouter: הקלטות נשלחות רק לספקים שלא שומרים אותן', async () => {
  const bodies = [];
  const speech = createSpeech({ env: { OPENROUTER_API_KEY: 'secret' }, retryMs: 1, fetch: async (url, { body }) => {
    bodies.push(JSON.parse(body));
    return url.endsWith('speech') ? new Response('pcm') : Response.json({ text: ' היי ', usage: { cost: 0.1 } });
  } });
  assert.deepEqual(await speech.transcribe(Buffer.from('x'), { type: 'audio/mp4', terms: ['ויצמן'] }), { text: 'היי', cost: 0.1 });
  const { stream, cost: price } = await speech.speak('א'.repeat(100));
  assert.equal(await new Response(stream).text(), 'pcm');
  assert.ok(Math.abs(price - 0.004) < 1e-9);
  assert.equal(bodies[0].input_audio.format, 'm4a');
  assert.ok(bodies.every(({ provider }) => provider.zdr === true && provider.data_collection === 'deny'));
  assert.equal(createSpeech({ env: {} }), null);

  const terms = vocabulary(db);
  assert.ok(terms.includes('ירושלים') && terms.includes('איסלנד') && terms.includes('מקסיקו'));
  assert.ok(terms.length <= 1000 && terms.every((term) => term.length < 50 && !/\d/.test(term)));
  assert.equal(readDailyBudget({}), 2);
  assert.throws(() => readDailyBudget({ AGENT_DAILY_BUDGET: 'abc' }));
});
