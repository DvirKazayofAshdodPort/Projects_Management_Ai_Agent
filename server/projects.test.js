import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { findProjects, getProject } from './projects.js';
import { createTestDb } from './test-db.js';

let db;
beforeEach(() => { db = createTestDb(); });

const ids = (result) => result.projects.map((p) => p.id).sort();
const code = (expected) => (error) => error.code === expected;

function allPages(filters) {
  const pages = [findProjects(db, filters)];
  while (pages.at(-1).nextCursor) pages.push(findProjects(db, { cursor: pages.at(-1).nextCursor }));
  return pages;
}

test('ירושלים: 18 פרויקטים בעמודים של 5, 5, 5, 3 בלי חזרות', () => {
  const pages = allPages({ city: 'ירושלים' });
  assert.deepEqual(pages.map((p) => p.projects.length), [5, 5, 5, 3]);
  assert.ok(pages.every((p) => p.total === 18));
  assert.equal(new Set(pages.flatMap(ids)).size, 18);
  assert.deepEqual(pages[0].projects.map((p) => p.name),
    ['אולסוונגר', 'איסלנד 16-22, מקסיקו 4', 'מאיר אבנר', 'בית הדוידקה', 'מקסיקו 8-14']);
});

test('דפדוף על הכול זהה לרשימה המלאה, כולל פרויקטים בלי דירות מתוכננות', () => {
  const full = findProjects(db, {}, { pageSize: Infinity });
  assert.equal(full.projects.length, 100);
  assert.equal(full.nextCursor, null);
  assert.deepEqual(allPages({}).flatMap((p) => p.projects), full.projects);
  assert.ok(full.projects.slice(-7).every((p) => p.unitsPlanned === null));
});

test('דירות זהות: הסדר לפי מזהה והדפדוף לא מדלג', () => {
  db.exec("UPDATE projects SET units_planned = 100 WHERE city = 'ירושלים'");
  const found = allPages({ city: 'ירושלים' }).flatMap((p) => p.projects.map((x) => x.id));
  assert.equal(found.length, 18);
  assert.deepEqual(found, [...found].sort());
});

test('שמות ערים: כתיב שונה, שם חלקי, כמה התאמות ועיר שלא קיימת', () => {
  assert.equal(findProjects(db, { city: 'חיפה' }).total, 7);
  assert.equal(findProjects(db, { city: 'תל אביב' }).filters.city, 'תל אביב-יפו');
  assert.equal(findProjects(db, { city: 'קרית ים' }).filters.city, 'קריית ים');
  assert.throws(() => findProjects(db, { city: 'קריית' }), (e) =>
    e.code === 'CITY_AMBIGUOUS' && e.details.options.length === 3);
  const eilat = findProjects(db, { city: 'אילת' });
  assert.deepEqual([eilat.total, eilat.projects, eilat.nextCursor], [0, [], null]);
});

test('ויצמן: ארבעה פרויקטים בארבע ערים', () => {
  const result = findProjects(db, { text: 'ויצמן' });
  assert.equal(result.total, 4);
  assert.equal(new Set(result.projects.map((p) => p.city)).size, 4);
});

test('חיפוש טקסט: גרשיים, מקפים, מזהה, מספר תוכנית ושילוב מסננים', () => {
  assert.deepEqual(ids(findProjects(db, { text: 'צהל' })), ['IL-D114', 'IL-D5']);
  assert.deepEqual(ids(findProjects(db, { text: 'קצנלסון 1-11' })), ['IL-L0']);
  assert.deepEqual(ids(findProjects(db, { text: 'il-d114' })), ['IL-D114']);
  assert.deepEqual(ids(findProjects(db, { text: '505-0858258' })), ['IL-L1', 'IL-L2']);
  assert.deepEqual(ids(findProjects(db, { text: 'ויצמן', city: 'נתניה', stage: 'planning' })), ['IL-D8']);
  assert.equal(findProjects(db, { text: 'ויצמן 98' }).total, 0);
});

test('קלט לא חוקי וסמן פגום נדחים', () => {
  assert.throws(() => findProjects(db, { stage: 'done' }), code('INVALID_INPUT'));
  assert.throws(() => findProjects(db, { town: 'חיפה' }), code('INVALID_INPUT'));
  assert.throws(() => findProjects(db, { city: 5 }), code('INVALID_INPUT'));
  assert.throws(() => findProjects(db, { text: '--' }), code('INVALID_INPUT'));
  const { nextCursor } = findProjects(db, { city: 'ירושלים' });
  const forged = Buffer.from('{"filters":{},"units":"1","id":"x"}').toString('base64url');
  for (const cursor of ['abc', '', 7, forged, nextCursor.slice(0, -8)]) {
    assert.throws(() => findProjects(db, { cursor }), code('INVALID_CURSOR'));
  }
  assert.throws(() => findProjects(db, { city: 'חיפה', cursor: nextCursor }), code('INVALID_CURSOR'));
});

test('ניסיון הזרקת SQL הוא טקסט רגיל', () => {
  const attack = "x' OR 1=1; DROP TABLE projects; --";
  assert.equal(findProjects(db, { city: attack }).total, 0);
  assert.equal(findProjects(db, { text: attack }).total, 0);
  assert.throws(() => getProject(db, attack), code('PROJECT_NOT_FOUND'));
  assert.equal(findProjects(db).total, 100);
});

test('פרטי פרויקט מלאים, והיסטוריה מהחדש לישן', () => {
  db.exec(`INSERT INTO stage_history (project_id, from_stage, to_stage, changed_by, channel) VALUES
    ('IL-L0', 'execution', 'planning', 'a', 'system'), ('IL-L0', 'planning', 'execution', 'b', 'voice')`);
  const project = getProject(db, 'il-l0');
  assert.equal(project.stageLabel, 'ביצוע');
  assert.deepEqual([project.roles.length, project.timeline.length, project.notes.length], [5, 5, 1]);
  assert.deepEqual(project.stageHistory.map((h) => h.changedBy), ['b', 'a']);
  assert.throws(() => getProject(db, 'IL-NONE'), code('PROJECT_NOT_FOUND'));
  assert.throws(() => getProject(db, ''), code('INVALID_INPUT'));
});
