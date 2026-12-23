import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { hashCode, login } from './auth.js';
import { updateProject } from './edit-projects.js';
import { createEmbedder } from './openrouter.js';
import { getProject } from './projects.js';
import { buildChunks, embedPending, searchProjectInfo, startEmbeddingWorker, syncAllChunks } from './rag.js';
import { createTestDb } from './test-db.js';

const pepper = 'test-pepper-'.repeat(3);
const credentials = { phone: '0501112222', code: '482913' };
const codeHash = await hashCode(credentials.code, pepper);

// embeddings לבדיקה: כל מילה מוסיפה 1 למקום שנקבע לפי האותיות שלה.
function vector(text) {
  const values = new Array(512).fill(0.001);
  for (const word of text.match(/[\p{L}\d]+/gu) ?? []) {
    let hash = 7;
    for (const char of word) hash = (hash * 31 + char.codePointAt(0)) % 512;
    values[hash] += 1;
  }
  return values;
}
const fake = (model = 'fake') => {
  const sent = [];
  return { model, sent, embedQuery: async (q) => vector(q),
    embedDocuments: async (texts) => { sent.push(...texts); return texts.map(vector); } };
};
const code = (expected) => (error) => error.code === expected;
const contents = (db, id) => db.prepare('SELECT content FROM project_chunks WHERE project_id = ? ORDER BY position')
  .all(id).map((r) => r.content);

let db;
let auth;
let embedder;
beforeEach(async () => {
  db = createTestDb();
  db.prepare('INSERT INTO managers (name, phone, code_hash) VALUES (?, ?, ?)').run('דנה', credentials.phone, codeHash);
  auth = { token: (await login(db, credentials, { pepper })).token };
  embedder = fake();
  await embedPending(db, embedder);
});

test('כל הפרטים נמצאים בקטעים, וההערות מצורפות לכל קטע אירועים', () => {
  for (const { id } of db.prepare('SELECT id FROM projects').all()) {
    const p = getProject(db, id);
    const chunks = buildChunks(p);
    const all = chunks.map((c) => c.content).join('\n');
    for (const c of chunks) assert.ok(c.content.includes(p.name) && c.content.includes(p.city) && c.content.includes(id));
    for (const r of p.roles) assert.ok(all.includes(`${r.role}: ${r.name}`));
    for (const e of p.timeline) assert.ok(all.includes(`${e.date}: ${e.event}`));
    for (const c of chunks.filter((x) => x.kind === 'events')) for (const n of p.notes) assert.ok(c.content.includes(n));
    if (p.notes.length) assert.ok(chunks.some((c) => c.kind === 'events'));
  }
});

test('השלב והסטטוס מהמקור לא משפיעים על הקטעים', () => {
  const project = getProject(db, 'IL-L0');
  const other = { ...project, stage: 'x', stageLabel: 'x', reportedStatus: 'x', reportedBy: 'x' };
  assert.deepEqual(buildChunks(other), buildChunks(project));
  assert.ok(!buildChunks(project).some((c) => c.content.includes(project.reportedStatus)));
});

test('קצנלסון: ההיתר חוזר יחד עם ההסתייגות, ורק מהפרויקט הזה', async () => {
  const { results } = await searchProjectInfo(db, { question: 'אישור היתרי חפירה ודיפון', projectId: 'il-l0' }, { embedder });
  assert.ok(results.length && results.every((r) => r.projectId === 'IL-L0'));
  assert.match(results[0].content, /למספרים 7–11 בלבד/);
  assert.match(results[0].content, /בחלק מהמתחם/);
  assert.match(results[0].sourceUrl, /^https:/);
});

test('סינון לפי עיר, עד חמש תוצאות, ועיר בלי פרויקטים', async () => {
  const { results } = await searchProjectInfo(db, { question: 'יזם התוכנית', city: 'קרית ים' }, { embedder });
  assert.ok(results.length && results.length <= 5 && results.every((r) => r.city === 'קריית ים'));
  assert.deepEqual((await searchProjectInfo(db, { question: 'יזם', city: 'אילת' }, { embedder })).results, []);
  const all = (await searchProjectInfo(db, { question: 'יזם' }, { embedder })).results;
  assert.equal(all.length, 5);
  assert.ok(all.every((r, i) => !i || all[i - 1].score >= r.score));
});

test('עריכה מחליפה מיד את הטקסט, ורק הקטע שהשתנה נשלח שוב', async () => {
  const before = contents(db, 'IL-L0');
  embedder.sent.length = 0;
  updateProject(db, 'IL-L0', { notes: ['הסתייגות חדשה'] }, auth);
  const after = contents(db, 'IL-L0');
  assert.equal(after[0], before[0]);
  assert.ok(after[1].includes('הסתייגות חדשה') && !after[1].includes('הודעת העירייה'));
  const { results, pending } = await searchProjectInfo(db, { question: 'הסתייגות', projectId: 'IL-L0' }, { embedder });
  assert.deepEqual([results.length, pending], [1, 1]);
  assert.equal(await embedPending(db, embedder), 1);
  assert.deepEqual(embedder.sent, [after[1]]);

  updateProject(db, 'IL-L0', { city: 'חיפה' }, auth);
  assert.ok(contents(db, 'IL-L0').every((c) => c.includes('עיר: חיפה')));
});

test('וקטור של טקסט שהוחלף בזמן ההמתנה לא נשמר', async () => {
  updateProject(db, 'IL-L0', { notes: ['ראשונה'] }, auth);
  const slow = { ...embedder, embedDocuments: async (texts) => {
    updateProject(db, 'IL-L0', { notes: ['שנייה'] }, auth);
    return texts.map(vector);
  } };
  await embedPending(db, slow);
  const row = db.prepare("SELECT content, model FROM project_chunks WHERE project_id = 'IL-L0' AND kind = 'events'").get();
  assert.ok(row.content.includes('שנייה'));
  assert.equal(row.model, null);
});

test('בנייה חוזרת לא שולחת דבר, ומודל חדש שולח הכול', async () => {
  syncAllChunks(db);
  assert.equal(await embedPending(db, embedder), 0);
  const total = db.prepare('SELECT COUNT(*) AS n FROM project_chunks').get().n;
  assert.equal(await embedPending(db, fake('other')), total);
});

test('תקלה: העריכה נשמרת, והעבודה ברקע משלימה בניסיון הבא', async () => {
  updateProject(db, 'IL-L0', { notes: ['אחרי תקלה'] }, auth);
  let down = true;
  const errors = [];
  const flaky = { ...embedder, embedDocuments: async (t) => { if (down) throw new Error('down'); return t.map(vector); } };
  const worker = startEmbeddingWorker(db, flaky, { log: (m) => errors.push(m) });
  await worker.wake();
  assert.ok(errors.length);
  assert.equal(getProject(db, 'IL-L0').notes[0], 'אחרי תקלה');
  down = false;
  await worker.wake();
  worker.stop();
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM project_chunks WHERE model IS NULL').get().n, 0);
});

test('בלי מפתח, בתקלה ובקלט לא תקין חוזרת שגיאה ברורה', async (t) => {
  t.mock.method(console, 'error', () => {});
  assert.equal(createEmbedder({ env: {} }), null);
  const ask = (input, options) => searchProjectInfo(db, input, options);
  await assert.rejects(ask({ question: 'x' }, { embedder: null }), code('SEARCH_UNAVAILABLE'));
  const broken = { ...embedder, embedQuery: async () => { throw new Error('x'); } };
  await assert.rejects(ask({ question: 'x' }, { embedder: broken }), code('SEARCH_UNAVAILABLE'));
  await assert.rejects(ask({ question: ' ' }, { embedder }), code('INVALID_INPUT'));
  await assert.rejects(ask({ question: 'x', projectId: 'NONE' }, { embedder }), code('PROJECT_NOT_FOUND'));
});

test('OpenRouter: פרטיות, סדר התוצאות, ניסיון חוזר, והמפתח לא מופיע בשגיאה', async () => {
  const calls = [];
  const replies = [
    new Response('', { status: 429 }),
    Response.json({ data: [{ index: 1, embedding: [2] }, { index: 0, embedding: [1] }] }),
    new Response('', { status: 401 }),
  ];
  const client = createEmbedder({ env: { OPENROUTER_API_KEY: 'secret-key', EMBEDDING_MODEL: 'm' }, retryMs: 1,
    fetch: async (url, options) => { calls.push(options); return replies[calls.length - 1]; } });
  assert.deepEqual(await client.embedDocuments(['א', 'ב']), [[1], [2]]);
  assert.equal(JSON.parse(calls[1].body).provider.data_collection, 'deny');
  await assert.rejects(client.embedQuery('ג'), (e) => /401/.test(e.message) && !e.message.includes('secret-key'));
  assert.equal(calls.length, 3);
});
