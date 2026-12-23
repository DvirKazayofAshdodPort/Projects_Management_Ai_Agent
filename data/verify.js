// קריאה בלבד: משווה את המסד לקובץ המקור ולערכי הביקורת שב-docs/exercise.md.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dbPath, openDb } from '../server/db.js';
import { readDataset } from './load.js';

if (!existsSync(dbPath)) {
  console.error(`המסד לא קיים: ${dbPath}\nליצירה: npm run db:seed`);
  process.exit(1);
}

const db = openDb({ readOnly: true });
const all = (sql, ...params) => db.prepare(sql).all(...params).map((row) => ({ ...row }));
const value = (sql, ...params) => Object.values(db.prepare(sql).get(...params))[0];
const dataset = readDataset();

let failed = 0;
function check(name, actual, expected) {
  try {
    assert.deepStrictEqual(actual, expected);
    console.log(`✓ ${name}`);
  } catch (error) {
    failed++;
    console.error(`✗ ${name}\n${error.message}`);
  }
}

const byId = (a, b) => (a.id < b.id ? -1 : 1);
const stored = all(`
  SELECT id, name, city, track, plan_number AS planNumber, units_existing AS unitsExisting,
    units_planned AS unitsPlanned, stage, reported_status AS reportedStatus,
    reported_by AS reportedBy, source_url AS sourceUrl, lat, lng,
    location_precision AS locationPrecision
  FROM projects`).map((p) => ({
  ...p,
  roles: all('SELECT role, name FROM project_roles WHERE project_id = ? ORDER BY position', p.id),
  timeline: all('SELECT event_date AS date, event FROM project_events WHERE project_id = ? ORDER BY position', p.id),
  notes: all('SELECT note FROM project_notes WHERE project_id = ? ORDER BY position', p.id).map((n) => n.note),
}));

check('כל השדות של כל הפרויקטים זהים לקובץ', stored.sort(byId), dataset.projects.toSorted(byId));
check('השלבים זהים לקובץ',
  all('SELECT code, label FROM stages ORDER BY position').map((s) => [s.code, s.label]),
  Object.entries(dataset.stages));
check('ההבהרה על הנתונים זהה לקובץ',
  value("SELECT value FROM dataset_info WHERE key = 'about'"), dataset.about);
check('תקינות המסד', value('PRAGMA integrity_check'), 'ok');
check('קשרים בין טבלאות', all('PRAGMA foreign_key_check'), []);

check('25 פרויקטים ודירות מתוכננות בכל שלב',
  all(`SELECT stage, COUNT(*) AS n, SUM(units_planned) AS units
       FROM projects JOIN stages ON code = stage GROUP BY stage ORDER BY position`),
  [
    { stage: 'start', n: 25, units: 8673 },
    { stage: 'planning', n: 25, units: 13212 },
    { stage: 'execution', n: 25, units: 17625 },
    { stage: 'completed', n: 25, units: 16023 },
  ]);
check('55,533 דירות מתוכננות', value('SELECT SUM(units_planned) FROM projects'), 55533);
check('7 פרויקטים בלי דירות מתוכננות',
  value('SELECT COUNT(*) FROM projects WHERE units_planned IS NULL'), 7);
check('18 פרויקטים בירושלים', value('SELECT COUNT(*) FROM projects WHERE city = ?', 'ירושלים'), 18);
check('7 פרויקטים בחיפה', value('SELECT COUNT(*) FROM projects WHERE city = ?', 'חיפה'), 7);
check('חמשת הראשונים בירושלים',
  all(`SELECT name FROM projects WHERE city = ?
       ORDER BY units_planned DESC NULLS LAST, id LIMIT 5`, 'ירושלים').map((p) => p.name),
  // במסמך התרגיל כתוב "16-22 / מקסיקו 4"; כאן השם כפי שהוא בקובץ הנתונים.
  ['אולסוונגר', 'איסלנד 16-22, מקסיקו 4', 'מאיר אבנר', 'בית הדוידקה', 'מקסיקו 8-14']);

db.close();
if (failed) {
  console.error(`\n${failed} בדיקות נכשלו. אחרי עריכת פרויקטים צפוי פער מול קובץ המקור.`);
  process.exitCode = 1;
} else {
  console.log('\nכל הבדיקות עברו.');
}
