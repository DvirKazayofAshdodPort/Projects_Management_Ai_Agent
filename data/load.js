import { readFileSync } from 'node:fs';

export function readDataset() {
  return JSON.parse(readFileSync(new URL('./projects.json', import.meta.url), 'utf8'));
}

// מוסיף רק פרויקטים שאינם במסד. הקורא אחראי לטרנזקציה.
export function loadDataset(db, { about, stages, projects }) {
  db.prepare('INSERT INTO dataset_info (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING')
    .run('about', about);

  const addStage = db.prepare(
    'INSERT INTO stages (code, label, position) VALUES (?, ?, ?) ON CONFLICT (code) DO NOTHING');
  Object.entries(stages).forEach(([code, label], i) => addStage.run(code, label, i));

  const addProject = db.prepare(`
    INSERT INTO projects (id, name, city, track, plan_number, units_existing, units_planned, stage,
      reported_status, reported_by, source_url, lat, lng, location_precision)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (id) DO NOTHING`);
  const addRole = db.prepare(
    'INSERT INTO project_roles (project_id, position, role, name) VALUES (?, ?, ?, ?)');
  const addEvent = db.prepare(
    'INSERT INTO project_events (project_id, position, event_date, event) VALUES (?, ?, ?, ?)');
  const addNote = db.prepare(
    'INSERT INTO project_notes (project_id, position, note) VALUES (?, ?, ?)');

  let added = 0;
  for (const p of projects) {
    const { changes } = addProject.run(p.id, p.name, p.city, p.track, p.planNumber,
      p.unitsExisting, p.unitsPlanned, p.stage, p.reportedStatus, p.reportedBy, p.sourceUrl,
      p.lat, p.lng, p.locationPrecision);
    if (!changes) continue;
    added++;
    p.roles.forEach((r, i) => addRole.run(p.id, i, r.role, r.name));
    p.timeline.forEach((e, i) => addEvent.run(p.id, i, e.date, e.event));
    p.notes.forEach((note, i) => addNote.run(p.id, i, note));
  }
  return { added, skipped: projects.length - added };
}
