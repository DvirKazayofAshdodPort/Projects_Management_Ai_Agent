import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createReport, getReport } from './reports.js';
import { createTestDb } from './test-db.js';

let db;
beforeEach(() => { db = createTestDb(); });

const code = (expected) => (error) => error.code === expected;
const values = (report) => report.rows.map((r) => [r.key, r.value]);

test('דירות מתוכננות לפי שלב, לפי ערכי הביקורת', () => {
  const report = createReport(db, { metric: 'units_planned', groupBy: 'stage' });
  assert.deepEqual(values(report),
    [['start', 8673], ['planning', 13212], ['execution', 17625], ['completed', 16023]]);
  assert.deepEqual(report.total, { projects: 100, value: 55533, missing: 7 });
  assert.equal(report.rows.reduce((sum, r) => sum + r.missing, 0), 7);
});

test('מספר פרויקטים לפי שלב ולפי עיר', () => {
  const byStage = createReport(db, { metric: 'project_count', groupBy: 'stage' });
  assert.deepEqual(byStage.rows.map((r) => r.value), [25, 25, 25, 25]);
  const byCity = createReport(db, { metric: 'project_count', groupBy: 'city' });
  assert.equal(byCity.rows.length, 34);
  assert.deepEqual(values(byCity)[0], ['ירושלים', 18]);
});

test('קבוצה שכל נתוניה חסרים מוצגת בלי ערך ולא כ-0', () => {
  const report = createReport(db, { metric: 'units_planned', groupBy: 'track' });
  assert.deepEqual(report.rows.find((r) => r.key === 'התחדשות עירונית'),
    { key: 'התחדשות עירונית', label: 'התחדשות עירונית', projects: 3, value: null, missing: 3 });
});

test('סינון, כולל תוצאה ריקה', () => {
  const haifa = createReport(db, { metric: 'project_count', groupBy: 'stage', filters: { city: 'חיפה' } });
  assert.equal(haifa.total.value, 7);
  const eilat = createReport(db, { metric: 'units_planned', groupBy: 'stage', filters: { city: 'אילת' } });
  assert.deepEqual([eilat.rows, eilat.total], [[], { projects: 0, value: null, missing: 0 }]);
});

test('דוח שמור לא משתנה כשהפרויקטים מתעדכנים', () => {
  const report = createReport(db, { metric: 'units_planned', groupBy: 'stage' }, { channel: 'voice' });
  db.exec('UPDATE projects SET units_planned = 1');
  assert.deepEqual(getReport(db, report.id), report);
  assert.equal(report.channel, 'voice');
  assert.match(report.id, /^[\w-]{22}$/);
});

test('ערכים שאינם ברשימה נדחים ולא נשמר דוח', () => {
  const valid = { metric: 'units_planned', groupBy: 'city' };
  for (const bad of [{ metric: 'SUM(1)' }, { groupBy: 'id; DROP TABLE projects' }, { metric: 'constructor' },
    { sql: 'SELECT 1' }, { filters: { stage: 'x' } }, { filters: 'x' }]) {
    assert.throws(() => createReport(db, { ...valid, ...bad }), code('INVALID_INPUT'));
  }
  assert.throws(() => createReport(db), code('INVALID_INPUT'));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reports').get().n, 0);
  assert.throws(() => getReport(db, 'missing'), code('REPORT_NOT_FOUND'));
  assert.throws(() => getReport(db, undefined), code('REPORT_NOT_FOUND'));
});
