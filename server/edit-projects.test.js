import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { hashCode, login } from './auth.js';
import { createProject, updateProject } from './edit-projects.js';
import { findProjects, getProject } from './projects.js';
import { createTestDb } from './test-db.js';

const pepper = 'test-pepper-'.repeat(3);
const credentials = { phone: '0501112222', code: '482913' };
const codeHash = await hashCode(credentials.code, pepper);
const valid = { name: 'חדש', city: 'חיפה', track: 'פינוי בינוי', stage: 'planning',
  lat: 32.8, lng: 34.98, locationPrecision: 'site' };

let db;
let auth;
const code = (expected) => (error) => error.code === expected;

beforeEach(async () => {
  db = createTestDb();
  db.prepare('INSERT INTO managers (name, phone, code_hash) VALUES (?, ?, ?)').run('דנה', credentials.phone, codeHash);
  auth = { token: (await login(db, credentials, { pepper })).token };
});

test('פרויקט חדש מקבל מזהה, סימון ידני ונתונים חסרים כריקים', () => {
  const first = createProject(db, { ...valid, roles: [{ role: 'יזם', name: 'א' }],
    timeline: [{ date: '2026-01-02', event: 'ב' }], notes: ['ג'] }, auth);
  assert.equal(first.id, 'IL-M1');
  assert.deepEqual([first.reportedBy, first.unitsPlanned, first.planNumber, first.sourceUrl],
    ['הוזן ידנית', null, null, '']);
  assert.deepEqual([first.roles, first.timeline, first.notes],
    [[{ role: 'יזם', name: 'א' }], [{ date: '2026-01-02', event: 'ב' }], ['ג']]);
  assert.equal(createProject(db, valid, auth).id, 'IL-M2');
  assert.equal(findProjects(db, { city: 'חיפה' }).total, 9);
});

test('כתיב שונה של עיר קיימת נשמר בכתיב הקיים', () => {
  assert.equal(createProject(db, { ...valid, city: 'קרית ים' }, auth).city, 'קריית ים');
  assert.equal(createProject(db, { ...valid, city: 'אילת' }, auth).city, 'אילת');
});

test('עריכה משנה רק את השדות שנשלחו', () => {
  const before = getProject(db, 'IL-L0');
  const after = updateProject(db, 'IL-L0', { unitsPlanned: null, planNumber: ' ' }, auth);
  assert.deepEqual(after, { ...before, unitsPlanned: null, planNumber: null });
});

test('הסרת שורה מוחקת אותה בלבד, ורק בפרויקט הזה', () => {
  const others = db.prepare("SELECT COUNT(*) AS n FROM project_events WHERE project_id <> 'IL-L0'").get().n;
  const before = getProject(db, 'IL-L0');
  const timeline = before.timeline.slice(1);
  assert.deepEqual(updateProject(db, 'IL-L0', { timeline }, auth), { ...before, timeline });
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM project_events WHERE project_id <> 'IL-L0'").get().n, others);
});

test('שלב ונתוני המקור נעולים, וקלט לא תקין לא משנה דבר', () => {
  const before = getProject(db, 'IL-L0');
  const bad = [{ stage: 'start' }, { reportedStatus: 'x' }, { sourceUrl: 'https://x.co' }, { id: 'x' }, {},
    { name: ' ' }, { name: null }, { unitsPlanned: -1 }, { unitsPlanned: '5' }, { lat: 34.9 }, { lng: NaN },
    { locationPrecision: 'x' }, { notes: 'x' }, { notes: [''] }, { roles: [{ role: 'x' }] },
    { timeline: [{ date: '2026-02-30', event: 'x' }] }, { name: 'שונה', notes: [5] }];
  for (const input of bad) assert.throws(() => updateProject(db, 'IL-L0', input, auth), code('INVALID_INPUT'), JSON.stringify(input));
  assert.deepEqual(getProject(db, 'IL-L0'), before);
  assert.throws(() => updateProject(db, 'IL-NONE', { name: 'x' }, auth), code('PROJECT_NOT_FOUND'));

  for (const key of Object.keys(valid)) {
    assert.throws(() => createProject(db, { ...valid, [key]: undefined }, auth), code('INVALID_INPUT'), key);
  }
  assert.throws(() => createProject(db, { ...valid, sourceUrl: 'javascript:alert(1)' }, auth), code('INVALID_INPUT'));
  assert.equal(findProjects(db).total, 100);
});

test('הוספה ועריכה בלי התחברות נדחות', () => {
  assert.throws(() => createProject(db, valid), code('NOT_VERIFIED'));
  assert.throws(() => updateProject(db, 'IL-L0', { name: 'x' }), code('NOT_VERIFIED'));
  assert.equal(findProjects(db).total, 100);
});
