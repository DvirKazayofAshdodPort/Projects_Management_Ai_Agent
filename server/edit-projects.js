import { requireManager } from './auth.js';
import { transaction } from './db.js';
import { invalidInput } from './errors.js';
import { assertInput, assertStage, getProject } from './projects.js';
import { syncChunks } from './rag.js';
import { normalizeText } from './text.js';

const MAX_TEXT = 500;
const MAX_ROWS = 200;
// גבולות נדיבים סביב ישראל. תופסים גם קווי אורך ורוחב שהוחלפו.
const BOUNDS = { lat: [29, 34], lng: [34, 36] };

function text(value, label) {
  const result = typeof value === 'string' ? value.trim() : '';
  if (!result) throw invalidInput(`חסר ערך בשדה ${label}`);
  if (result.length > MAX_TEXT) throw invalidInput(`השדה ${label} ארוך מדי`);
  return result;
}
const optionalText = (value, label) =>
  (value === null || (typeof value === 'string' && !value.trim()) ? null : text(value, label));

function units(value, label) {
  if (value === null) return null;
  if (!Number.isSafeInteger(value) || value < 0) throw invalidInput(`השדה ${label} חייב להיות מספר שלם או ריק`);
  return value;
}
function coordinate(value, axis) {
  const [min, max] = BOUNDS[axis];
  if (typeof value !== 'number' || !(value >= min && value <= max)) {
    throw invalidInput('המיקום חייב להיות בתחום ישראל');
  }
  return value;
}
function precision(value) {
  const options = ['site', 'city'];
  if (!options.includes(value)) throw invalidInput('דיוק המיקום לא מוכר', { options });
  return value;
}
function date(value) {
  const valid = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && new Date(`${value}T00:00:00Z`).toJSON()?.startsWith(value);
  if (!valid) throw invalidInput('תאריך אירוע לא תקין');
  return value;
}
function list(value, label, parse) {
  if (!Array.isArray(value) || value.length > MAX_ROWS) throw invalidInput(`השדה ${label} לא תקין`);
  return value.map(parse);
}

// שם עיר שכבר קיים במסד נשמר באותו כתיב, כדי שהסינון והדוחות לא יתפצלו.
function city(db, value) {
  const name = text(value, 'עיר');
  const known = db.prepare('SELECT DISTINCT city FROM projects').all().map((r) => r.city);
  return known.find((other) => normalizeText(other) === normalizeText(name)) ?? name;
}
function sourceUrl(value) {
  const url = optionalText(value, 'קישור למקור');
  if (url === null) return '';
  if (!/^https?:$/.test(URL.parse(url)?.protocol ?? '')) throw invalidInput('הקישור חייב להתחיל ב-http או https');
  return url;
}

// שדה בקלט -> עמודה במסד ובדיקת הערך.
const COLUMNS = {
  name: ['name', (v) => text(v, 'שם')],
  city: ['city', (v, db) => city(db, v)],
  track: ['track', (v) => text(v, 'מסלול')],
  planNumber: ['plan_number', (v) => optionalText(v, 'מספר תוכנית')],
  unitsExisting: ['units_existing', (v) => units(v, 'דירות קיימות')],
  unitsPlanned: ['units_planned', (v) => units(v, 'דירות מתוכננות')],
  lat: ['lat', (v) => coordinate(v, 'lat')],
  lng: ['lng', (v) => coordinate(v, 'lng')],
  locationPrecision: ['location_precision', precision],
};
const LISTS = {
  roles: ['project_roles', ['role', 'name'], (v) => list(v, 'בעלי תפקידים', (row) => {
    assertInput(row, ['role', 'name']);
    return [text(row.role, 'תפקיד'), text(row.name, 'שם בעל התפקיד')];
  })],
  timeline: ['project_events', ['event_date', 'event'], (v) => list(v, 'אירועים', (row) => {
    assertInput(row, ['date', 'event']);
    return [date(row.date), text(row.event, 'אירוע')];
  })],
  notes: ['project_notes', ['note'], (v) => list(v, 'הערות', (row) => [text(row, 'הערה')])],
};
const REQUIRED = ['name', 'city', 'track', 'lat', 'lng', 'locationPrecision'];
const EDITABLE = [...Object.keys(COLUMNS), ...Object.keys(LISTS)];

const parse = (db, input, fields) => Object.keys(fields)
  .filter((key) => input[key] !== undefined)
  .map((key) => [fields[key], fields[key].at(-1)(input[key], db)]);

// מחליף את כל השורות של הפרויקט ברשימה אחת. שורה שהוסרה בטופס נמחקת כאן.
function saveLists(db, id, lists) {
  for (const [[table, columns], rows] of lists) {
    db.prepare(`DELETE FROM ${table} WHERE project_id = ?`).run(id);
    const insert = db.prepare(`INSERT INTO ${table} (project_id, position, ${columns.join(', ')})
      VALUES (?, ?, ${columns.map(() => '?').join(', ')})`);
    rows.forEach((row, i) => insert.run(id, i, ...row));
  }
}

export function createProject(db, input, { token, now } = {}) {
  return transaction(db, () => {
    requireManager(db, token, { now });
    assertInput(input, [...EDITABLE, 'stage', 'sourceUrl']);
    assertStage(db, input.stage);
    // שדה חובה שלא נשלח נבדק כ-null, ולכן נדחה עם הודעה מתאימה.
    const complete = { ...input };
    for (const key of REQUIRED) complete[key] ??= null;
    const values = parse(db, complete, COLUMNS);
    const lists = parse(db, input, LISTS);
    const columns = [...values.map(([[column]]) => column),
      'stage', 'source_url', 'reported_status', 'reported_by'];
    const params = [...values.map(([, value]) => value),
      input.stage, sourceUrl(input.sourceUrl ?? null), 'לא דווח', 'הוזן ידנית'];

    const { last } = db.prepare(`SELECT COALESCE(MAX(CAST(substr(id, 5) AS INTEGER)), 0) AS last
      FROM projects WHERE id GLOB 'IL-M[0-9]*'`).get();
    const id = `IL-M${last + 1}`;
    db.prepare(`INSERT INTO projects (id, ${columns.join(', ')})
      VALUES (?, ${columns.map(() => '?').join(', ')})`).run(id, ...params);
    saveLists(db, id, lists);
    syncChunks(db, id);
    return getProject(db, id);
  });
}

// מעדכן רק את השדות שנשלחו. שלב ונתוני המקור אינם ברשימה, ולכן בקשה שכוללת אותם נדחית.
export function updateProject(db, projectId, input, { token, now } = {}) {
  return transaction(db, () => {
    requireManager(db, token, { now });
    assertInput(input, EDITABLE);
    const { id } = getProject(db, projectId);
    const values = parse(db, input, COLUMNS);
    const lists = parse(db, input, LISTS);
    if (!values.length && !lists.length) throw invalidInput('לא נשלחו שדות לעדכון');
    if (values.length) {
      db.prepare(`UPDATE projects SET ${values.map(([[column]]) => `${column} = ?`).join(', ')} WHERE id = ?`)
        .run(...values.map(([, value]) => value), id);
    }
    saveLists(db, id, lists);
    syncChunks(db, id);
    return getProject(db, id);
  });
}
