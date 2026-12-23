import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { hashCode, login, logout, requireManager } from './auth.js';
import { getProject } from './projects.js';
import { updateStage } from './stages.js';
import { createSchema, openDb } from './db.js';
import { createTestDb } from './test-db.js';

const pepper = 'test-pepper-'.repeat(3);
const PHONE = '0501112222';
const CODE = '482913';
const MINUTE = 60_000;
const codeHash = await hashCode(CODE, pepper);

let db;
let time;
const now = () => time;
const signIn = (code = CODE, phone = PHONE, channel = 'system') =>
  login(db, { phone, code }, { pepper, channel, now });
const failure = async (promise) => {
  const error = await promise.then(() => assert.fail('הייתה צריכה להיות שגיאה'), (e) => e);
  return { code: error.code, message: error.message, details: error.details };
};
const change = (token, fromStage = 'execution', toStage = 'completed') =>
  updateStage(db, { projectId: 'IL-L0', fromStage, toStage }, { token, now });
const historyCount = () => db.prepare('SELECT COUNT(*) AS n FROM stage_history').get().n;
function assertRejected(token) {
  assert.throws(() => change(token), (e) => e.code === 'NOT_VERIFIED');
  assert.equal(getProject(db, 'IL-L0').stage, 'execution');
  assert.equal(historyCount(), 0);
}

beforeEach(() => {
  db = createTestDb();
  time = Date.parse('2026-01-01T10:00:00Z');
  db.prepare('INSERT INTO managers (name, phone, code_hash) VALUES (?, ?, ?)').run('דנה', PHONE, codeHash);
});

test('עדכון תקין נרשם בהיסטוריה עם השם, השלבים והערוץ', async () => {
  const { token } = await signIn(CODE, '+972-50-111-2222', 'voice');
  const project = change(token);
  assert.equal(project.stage, 'completed');
  const [{ changedAt, ...entry }] = project.stageHistory;
  assert.deepEqual(entry,
    { fromStage: 'execution', toStage: 'completed', changedBy: 'דנה', channel: 'voice' });
  assert.ok(Date.parse(changedAt));
});

test('עדכון בלי אישור, או עם אישור שגוי, פג, מבוטל או של מנהל לא פעיל, נדחה', async () => {
  for (const token of [undefined, null, '', 'guess', {}]) assertRejected(token);

  const voice = await signIn(CODE, PHONE, 'voice');
  time += 10 * MINUTE - 1;
  requireManager(db, voice.token, { now });
  time += 1;
  assertRejected(voice.token);

  const web = await signIn();
  time += 8 * 60 * MINUTE - 1;
  requireManager(db, web.token, { now });
  time += 1;
  assertRejected(web.token);

  const signedOut = await signIn();
  logout(db, signedOut.token, { now });
  assertRejected(signedOut.token);

  const disabled = await signIn();
  db.exec('UPDATE managers SET active = 0');
  assertRejected(disabled.token);
  assert.equal((await failure(signIn())).code, 'INVALID_CREDENTIALS');
});

test('שלושה קודים שגויים נועלים ל-15 דקות גם מול הקוד הנכון', async () => {
  const codes = [];
  for (let i = 0; i < 3; i++) codes.push((await failure(signIn('000000'))).code);
  assert.deepEqual(codes, ['INVALID_CREDENTIALS', 'INVALID_CREDENTIALS', 'PHONE_LOCKED']);
  assert.equal((await failure(signIn())).code, 'PHONE_LOCKED');
  time += 15 * MINUTE - 1;
  assert.equal((await failure(signIn())).code, 'PHONE_LOCKED');
  time += 1;
  assert.ok((await signIn()).token);
});

test('התחברות מוצלחת מאפסת את הספירה', async () => {
  for (let round = 0; round < 2; round++) {
    await failure(signIn('000000'));
    await failure(signIn('000000'));
    assert.ok((await signIn()).token);
  }
});

test('טלפון שלא קיים מקבל בדיוק אותן תשובות', async () => {
  for (let i = 0; i < 4; i++) {
    assert.deepEqual(await failure(signIn('000000', '0509999999')), await failure(signIn('000000')));
  }
});

test('ניסיונות מקבילים לא עוקפים את הנעילה', async () => {
  const guesses = await Promise.allSettled(
    Array.from({ length: 10 }, (_, i) => signIn(i === 9 ? CODE : `00000${i}`)));
  assert.ok(guesses.every((g) => g.status === 'rejected'));
  assert.equal(guesses.filter((g) => g.reason.code === 'INVALID_CREDENTIALS').length, 2);
});

test('במסד ישן נוסף תפקיד, והמשתמשים הקיימים נשארים מנהלים', () => {
  const old = openDb({ path: ':memory:' });
  old.exec(`CREATE TABLE managers (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, phone TEXT NOT NULL UNIQUE,
    code_hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT '') STRICT;
    INSERT INTO managers (name, phone, code_hash) VALUES ('דנה', '0501112222', 'x')`);
  createSchema(old);
  createSchema(old);
  assert.equal(old.prepare('SELECT role FROM managers').get().role, 'manager');
});

test('הקוד והאישור לא נשמרים במסד', async () => {
  const { token } = await signIn();
  const tables = ['managers', 'sessions', 'login_attempts'];
  const dump = JSON.stringify(tables.map((t) => db.prepare(`SELECT * FROM ${t}`).all()));
  assert.ok(!dump.includes(CODE) && !dump.includes(token));
});

test('שני עדכונים סותרים: השני נדחה עם המצב העדכני', async () => {
  const { token } = await signIn();
  change(token, 'execution', 'completed');
  assert.throws(() => change(token, 'execution', 'planning'), (e) =>
    e.code === 'STAGE_CHANGED' && e.details.currentStage === 'completed');
  assert.equal(getProject(db, 'IL-L0').stage, 'completed');
  assert.equal(historyCount(), 1);
});

test('כשהרישום בהיסטוריה נכשל גם השלב לא משתנה', async () => {
  const { token } = await signIn();
  db.exec(`CREATE TRIGGER fail_history BEFORE INSERT ON stage_history
    BEGIN SELECT RAISE(ABORT, 'test'); END`);
  assert.throws(() => change(token));
  assert.equal(getProject(db, 'IL-L0').stage, 'execution');
});

test('קלט לא תקין נדחה', async () => {
  for (const code of ['12345', 'abcdef', 482913, undefined]) {
    assert.equal((await failure(login(db, { phone: PHONE, code }, { pepper, now }))).code, 'INVALID_INPUT');
  }
  assert.equal((await failure(signIn(CODE, '123'))).code, 'INVALID_INPUT');
  const { token } = await signIn();
  assert.throws(() => change(token, 'execution', 'execution'), (e) => e.code === 'INVALID_INPUT');
  assert.throws(() => change(token, 'execution', 'done'), (e) => e.code === 'INVALID_INPUT');
});
