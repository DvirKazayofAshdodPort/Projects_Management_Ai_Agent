import { transaction } from './db.js';
import { AppError, invalidInput } from './errors.js';
import { assertInput, getProject, parseFilters } from './projects.js';

const EVENTS_PER_CHUNK = 8;
const MAX_RESULTS = 5;
const MAX_QUESTION = 500;
const RETRY_MS = 60_000;

// הנתונים לא מציינים איזה אירוע כל הערה מסייגת, ולכן כל ההערות מצורפות לכל קטע אירועים.
export function buildChunks(project) {
  const header = [`פרויקט: ${project.name} (${project.id})`, `עיר: ${project.city}`, `מסלול: ${project.track}`];
  const section = (title, lines) => (lines.length ? [`${title}:`, ...lines.map((line) => `- ${line}`)] : []);
  const chunk = (kind, ...lines) => ({ kind, content: [...header, ...lines].join('\n') });

  const chunks = [];
  if (project.roles.length) {
    chunks.push(chunk('roles', ...section('בעלי תפקידים', project.roles.map((r) => `${r.role}: ${r.name}`))));
  }
  const notes = section('הערות והסתייגויות', project.notes);
  const events = project.timeline.map((e) => `${e.date}: ${e.event}`);
  for (let i = 0; i < events.length; i += EVENTS_PER_CHUNK) {
    chunks.push(chunk('events', ...section('אירועים', events.slice(i, i + EVENTS_PER_CHUNK)), ...notes));
  }
  if (!events.length && notes.length) chunks.push(chunk('events', ...notes));
  return chunks;
}

// מחליף את קטעי הפרויקט אם הטקסט השתנה. וקטור של קטע זהה נשמר. הקורא אחראי לטרנזקציה.
export function syncChunks(db, projectId) {
  const project = getProject(db, projectId);
  const wanted = buildChunks(project);
  const stored = db.prepare(`SELECT city, kind, content, model, embedding FROM project_chunks
    WHERE project_id = ? ORDER BY position`).all(project.id);
  const unchanged = stored.length === wanted.length && stored.every((row, i) =>
    row.content === wanted[i].content && row.kind === wanted[i].kind && row.city === project.city);
  if (unchanged) return;

  const vectors = new Map(stored.map((row) => [row.content, row]));
  db.prepare('DELETE FROM project_chunks WHERE project_id = ?').run(project.id);
  const insert = db.prepare(`INSERT INTO project_chunks
    (project_id, city, kind, position, content, model, embedding) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  wanted.forEach(({ kind, content }, i) => {
    const { model = null, embedding = null } = vectors.get(content) ?? {};
    insert.run(project.id, project.city, kind, i, content, model, embedding);
  });
}

export function syncAllChunks(db) {
  for (const { id } of db.prepare('SELECT id FROM projects').all()) syncChunks(db, id);
}

// וקטור באורך 1, ולכן מכפלה פנימית היא הדמיון בין שני וקטורים.
function toVector(values) {
  const length = Math.hypot(...values);
  if (!(length > 0)) throw new Error('התקבל וקטור לא תקין');
  return Float32Array.from(values, (v) => v / length);
}
const toBlob = (vector) => new Uint8Array(vector.buffer);
const fromBlob = (blob) => new Float32Array(Uint8Array.from(blob).buffer);
const similarity = (a, b) => (a.length === b.length ? a.reduce((sum, v, i) => sum + v * b[i], 0) : -1);

// יוצר וקטורים לקטעים חסרים, או לקטעים שנוצרו במודל אחר.
export async function embedPending(db, embedder) {
  const rows = db.prepare('SELECT id, content FROM project_chunks WHERE model IS NOT ? ORDER BY id').all(embedder.model);
  if (!rows.length) return 0;
  const vectors = (await embedder.embedDocuments(rows.map((r) => r.content))).map(toVector);
  // התנאי על הטקסט מונע שמירת וקטור לקטע שהוחלף בזמן ההמתנה.
  const save = db.prepare('UPDATE project_chunks SET model = ?, embedding = ? WHERE id = ? AND content = ?');
  transaction(db, () => rows.forEach((r, i) => save.run(embedder.model, toBlob(vectors[i]), r.id, r.content)));
  return rows.length;
}

// משלים וקטורים ברקע: מיד אחרי עריכה, ובבדיקה חוזרת שמטפלת גם בתקלות.
export function startEmbeddingWorker(db, embedder, { retryMs = RETRY_MS, log = console.error } = {}) {
  let running = null;
  let again = false;
  async function loop() {
    do {
      again = false;
      try { await embedPending(db, embedder); } catch (error) { log(error.message); }
    } while (again);
    running = null;
  }
  function wake() {
    if (running) again = true;
    else running = loop();
    return running;
  }
  const timer = setInterval(wake, retryMs);
  timer.unref();
  wake();
  return { wake, stop: () => clearInterval(timer) };
}

// הסינון לפי פרויקט ועיר נעשה ב-SQL לפני ההשוואה, ולכן לא חוזרים קטעים של פרויקטים אחרים.
export async function searchProjectInfo(db, input, { embedder } = {}) {
  assertInput(input, ['question', 'projectId', 'city']);
  const question = typeof input.question === 'string' ? input.question.trim() : '';
  if (!question || question.length > MAX_QUESTION) throw invalidInput('השאלה חסרה או ארוכה מדי');
  const { city = null } = parseFilters(db, { city: input.city });
  const projectId = input.projectId ? getProject(db, input.projectId).id : null;
  if (!embedder) throw new AppError('SEARCH_UNAVAILABLE', 'החיפוש החופשי לא זמין: חסר OPENROUTER_API_KEY');

  const scope = '(? IS NULL OR c.project_id = ?) AND (? IS NULL OR c.city = ?)';
  const params = [projectId, projectId, city, city];
  const count = db.prepare(`SELECT COUNT(*) AS n FROM project_chunks c WHERE ${scope}`).get(...params).n;
  if (!count) return { filters: { projectId, city }, results: [], pending: 0 };

  let query;
  try {
    query = toVector(await embedder.embedQuery(question));
  } catch (error) {
    console.error(error.message);
    throw new AppError('SEARCH_UNAVAILABLE', 'החיפוש החופשי לא זמין כרגע');
  }

  // נקרא אחרי ההמתנה, כדי שעריכה שנשמרה בינתיים תיכלל.
  const rows = db.prepare(`
    SELECT c.project_id AS projectId, p.name AS projectName, c.city, c.kind, c.content,
      p.source_url AS sourceUrl, c.model, c.embedding
    FROM project_chunks c JOIN projects p ON p.id = c.project_id WHERE ${scope}`).all(...params);
  const ready = rows.filter((row) => row.model === embedder.model);
  const results = ready
    .map(({ model, embedding, ...row }) => ({ ...row, score: similarity(query, fromBlob(embedding)) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_RESULTS);
  return { filters: { projectId, city }, results, pending: rows.length - ready.length };
}
