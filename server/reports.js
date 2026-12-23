import { randomBytes } from 'node:crypto';
import { transaction } from './db.js';
import { AppError, invalidInput } from './errors.js';
import { assertInput, filterSql, parseFilters } from './projects.js';

// ה-SQL מורכב רק מהקבועים האלה. הלקוח בוחר מפתח ולא שולח SQL.
// SUM מחזיר NULL כשכל הנתונים חסרים, ולכן קבוצה כזאת לא מוצגת כ-0.
const METRICS = new Map([
  ['project_count', { value: 'COUNT(*)', missing: '0' }],
  ['units_existing', { value: 'SUM(p.units_existing)', missing: 'COUNT(*) - COUNT(p.units_existing)' }],
  ['units_planned', { value: 'SUM(p.units_planned)', missing: 'COUNT(*) - COUNT(p.units_planned)' }],
]);
const GROUPS = new Map([
  ['city', { key: 'p.city', label: 'p.city', order: 'value DESC NULLS LAST, key' }],
  ['stage', { key: 'p.stage', label: 's.label', order: 's.position' }],
  ['track', { key: 'p.track', label: 'p.track', order: 'value DESC NULLS LAST, key' }],
]);
const CHANNELS = ['system', 'voice'];

function pick(map, name, value) {
  const found = map.get(value);
  if (!found) throw invalidInput(`ערך לא מוכר בשדה ${name}`, { options: [...map.keys()] });
  return found;
}

// channel נקבע בשרת לפי מקור הבקשה, ולא על ידי הלקוח.
export function createReport(db, input, { channel = 'system' } = {}) {
  assertInput(input, ['metric', 'groupBy', 'filters']);
  if (!CHANNELS.includes(channel)) throw invalidInput('ערוץ לא מוכר', { options: CHANNELS });
  const metric = pick(METRICS, 'metric', input.metric);
  const group = pick(GROUPS, 'groupBy', input.groupBy);
  const id = randomBytes(16).toString('base64url');

  return transaction(db, () => {
    const filters = parseFilters(db, input.filters ?? {});
    const { where, params } = filterSql(filters);
    const measures = `COUNT(*) AS projects, ${metric.value} AS value, ${metric.missing} AS missing`;
    const from = `FROM projects p JOIN stages s ON s.code = p.stage WHERE ${where}`;

    const rows = db.prepare(`
      SELECT ${group.key} AS key, ${group.label} AS label, ${measures}
      ${from} GROUP BY ${group.key} ORDER BY ${group.order}`).all(...params);
    const total = db.prepare(`SELECT ${measures} ${from}`).get(...params);

    db.prepare(`INSERT INTO reports (id, metric, group_by, filters, result, channel)
      VALUES (?, ?, ?, ?, ?, ?)`).run(id, input.metric, input.groupBy, JSON.stringify(filters),
      JSON.stringify({ rows, total }), channel);
    return getReport(db, id);
  });
}

export function getReport(db, id) {
  const row = typeof id === 'string' && db.prepare(`
    SELECT id, metric, group_by AS groupBy, filters, result, channel, created_at AS createdAt
    FROM reports WHERE id = ?`).get(id);
  if (!row) throw new AppError('REPORT_NOT_FOUND', 'הדוח לא נמצא');
  const { filters, result, ...report } = row;
  return { ...report, filters: JSON.parse(filters), ...JSON.parse(result) };
}

// הדוחות האחרונים, בלי השורות.
export function listReports(db) {
  return db.prepare(`
    SELECT id, metric, group_by AS groupBy, filters, json_extract(result, '$.total') AS total,
      channel, created_at AS createdAt
    FROM reports ORDER BY created_at DESC, rowid DESC LIMIT 100`).all()
    .map((row) => ({ ...row, filters: JSON.parse(row.filters), total: JSON.parse(row.total) }));
}
