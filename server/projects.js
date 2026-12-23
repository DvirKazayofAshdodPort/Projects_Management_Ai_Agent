import { AppError, invalidInput } from './errors.js';
import { normalizeText } from './text.js';

const AGENT_PAGE_SIZE = 5;
const FILTER_KEYS = ['city', 'stage', 'text'];

const PROJECT_COLUMNS = `
  p.id, p.name, p.city, p.track, p.plan_number AS planNumber,
  p.units_existing AS unitsExisting, p.units_planned AS unitsPlanned,
  p.stage, s.label AS stageLabel,
  p.reported_status AS reportedStatus, p.reported_by AS reportedBy,
  p.source_url AS sourceUrl, p.lat, p.lng, p.location_precision AS locationPrecision`;

const toPlain = (row) => ({ ...row });

export function assertInput(input, allowedKeys) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw invalidInput('הקלט חייב להיות אובייקט');
  }
  const unknown = Object.keys(input).filter((key) => !allowedKeys.includes(key));
  if (unknown.length) throw invalidInput('שדות לא מוכרים', { unknown, allowed: allowedKeys });
}

// שם מלא או חלק ממנו במילים שלמות. עיר לא מוכרת נשארת כפי שהיא, ולכן תחזיר 0 תוצאות.
function resolveCity(db, input) {
  const wanted = normalizeText(input);
  if (!wanted) throw invalidInput('שם העיר לא תקין');
  const cities = db.prepare('SELECT DISTINCT city FROM projects ORDER BY city').all().map((r) => r.city);

  const exact = cities.find((city) => normalizeText(city) === wanted);
  if (exact) return exact;

  const partial = cities.filter((city) => ` ${normalizeText(city)} `.includes(` ${wanted} `));
  if (partial.length > 1) {
    throw new AppError('CITY_AMBIGUOUS', 'יש כמה ערים מתאימות', { options: partial });
  }
  return partial[0] ?? input;
}

export function assertStage(db, stage) {
  const options = db.prepare('SELECT code FROM stages ORDER BY position').all().map((r) => r.code);
  if (!options.includes(stage)) throw invalidInput('שלב לא מוכר', { options });
}

export function parseFilters(db, input = {}) {
  assertInput(input, FILTER_KEYS);
  const filters = {};
  for (const key of FILTER_KEYS) {
    const value = input[key];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'string') throw invalidInput(`השדה ${key} חייב להיות טקסט`);
    if (value.trim()) filters[key] = value.trim();
  }
  if (filters.city) filters.city = resolveCity(db, filters.city);
  if (filters.stage) assertStage(db, filters.stage);
  if (filters.text && !normalizeText(filters.text)) throw invalidInput('טקסט החיפוש לא תקין');
  return filters;
}

// תנאי SQL על הטבלה projects בכינוי p. הערכים עוברים כפרמטרים בלבד.
export function filterSql({ city, stage, text }) {
  const conditions = [];
  const params = [];
  if (city) { conditions.push('p.city = ?'); params.push(city); }
  if (stage) { conditions.push('p.stage = ?'); params.push(stage); }
  if (text) { conditions.push('matches_text(?, p.name, p.id, p.plan_number)'); params.push(text); }
  return { where: conditions.join(' AND ') || 'TRUE', params };
}

const encodeCursor = (filters, last) =>
  Buffer.from(JSON.stringify({ filters, units: last.unitsPlanned, id: last.id })).toString('base64url');

function decodeCursor(db, cursor) {
  try {
    const { filters, units, id } = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (typeof id !== 'string' || !(units === null || Number.isSafeInteger(units))) throw new Error();
    return { filters: parseFilters(db, filters), units, id };
  } catch {
    throw new AppError('INVALID_CURSOR', 'סמן ההמשך לא תקין. יש להתחיל חיפוש חדש');
  }
}

// pageSize נקבע בקוד השרת ולא מגיע מהלקוח. Infinity מחזיר את כל התוצאות, למפה ולרשימה באתר.
// סמן ההמשך כולל את הסינון, ולכן אפשר להמשיך איתו בלבד.
export function findProjects(db, input = {}, { pageSize = AGENT_PAGE_SIZE } = {}) {
  assertInput(input, [...FILTER_KEYS, 'cursor']);
  const { cursor, ...rawFilters } = input;
  let filters = parseFilters(db, rawFilters);
  let after = null;

  if (cursor !== undefined && cursor !== null) {
    after = decodeCursor(db, cursor);
    const differs = FILTER_KEYS.some((key) => filters[key] && filters[key] !== after.filters[key]);
    if (differs) throw new AppError('INVALID_CURSOR', 'סמן ההמשך שייך לחיפוש אחר');
    filters = after.filters;
  }

  const { where, params } = filterSql(filters);
  const { total } = db.prepare(`SELECT COUNT(*) AS total FROM projects p WHERE ${where}`).get(...params);

  let position = 'TRUE';
  const positionParams = [];
  if (after?.units === null) {
    position = 'p.units_planned IS NULL AND p.id > ?';
    positionParams.push(after.id);
  } else if (after) {
    position = 'p.units_planned IS NULL OR p.units_planned < ? OR (p.units_planned = ? AND p.id > ?)';
    positionParams.push(after.units, after.units, after.id);
  }

  // שורה אחת נוספת מראה אם יש המשך. LIMIT -1 פירושו ללא הגבלה.
  const limit = Number.isFinite(pageSize) ? pageSize + 1 : -1;
  const rows = db.prepare(`
    SELECT ${PROJECT_COLUMNS}
    FROM projects p JOIN stages s ON s.code = p.stage
    WHERE (${where}) AND (${position})
    ORDER BY p.units_planned DESC NULLS LAST, p.id
    LIMIT ?`).all(...params, ...positionParams, limit).map(toPlain);

  const projects = rows.slice(0, pageSize);
  const nextCursor = rows.length > projects.length ? encodeCursor(filters, projects.at(-1)) : null;
  return { filters, total, projects, nextCursor };
}

export function getProject(db, id) {
  if (typeof id !== 'string' || !id.trim()) throw invalidInput('חסר מזהה פרויקט');
  const key = id.trim().toUpperCase();
  const project = db.prepare(`
    SELECT ${PROJECT_COLUMNS}
    FROM projects p JOIN stages s ON s.code = p.stage WHERE p.id = ?`).get(key);
  if (!project) throw new AppError('PROJECT_NOT_FOUND', 'הפרויקט לא נמצא', { id: key });

  const list = (sql) => db.prepare(sql).all(key).map(toPlain);
  return {
    ...project,
    roles: list('SELECT role, name FROM project_roles WHERE project_id = ? ORDER BY position'),
    timeline: list(`SELECT event_date AS date, event FROM project_events
      WHERE project_id = ? ORDER BY position`),
    notes: list('SELECT note FROM project_notes WHERE project_id = ? ORDER BY position').map((r) => r.note),
    stageHistory: list(`SELECT from_stage AS fromStage, to_stage AS toStage, changed_by AS changedBy,
      channel, changed_at AS changedAt FROM stage_history WHERE project_id = ? ORDER BY id DESC`),
  };
}
