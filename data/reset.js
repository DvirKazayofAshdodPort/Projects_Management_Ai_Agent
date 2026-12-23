// מוחק: מחזיר את המסד למצב ההתחלתי. בלי --confirm רק מציג מה יימחק.
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createSchema, dbPath, openDb, transaction } from '../server/db.js';
import { syncAllChunks } from '../server/rag.js';
import { loadDataset, readDataset } from './load.js';

// טבלאות הבנות לפני הטבלאות שהן מפנות אליהן.
const TABLES = ['project_chunks', 'reports', 'stage_history', 'project_notes', 'project_events', 'project_roles',
  'projects', 'stages', 'dataset_info'];

if (!existsSync(dbPath)) {
  console.error(`המסד לא קיים: ${dbPath}\nליצירה: npm run db:seed`);
  process.exit(1);
}

const dataset = readDataset();
const db = openDb();
// במסד שנוצר לפני שנוספה טבלה, הטבלה עדיין חסרה ואין בה מה למחוק.
const exists = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?");
const count = (table) =>
  (exists.get(table) ? db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n : 0);

console.log(`מסד: ${dbPath}\nשורות שיימחקו, כולל עריכות, פרויקטים שנוספו ידנית, היסטוריית שלבים ודוחות:`);
for (const table of TABLES) console.log(`  ${table}: ${count(table)}`);

if (!process.argv.includes('--confirm')) {
  console.log('\nדבר לא נמחק. לגיבוי, מחיקה וטעינה מחדש:\n  npm run db:reset -- --confirm');
} else {
  const backupDir = join(dirname(dbPath), 'backups');
  mkdirSync(backupDir, { recursive: true });
  const backup = join(backupDir, `projects-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
  db.prepare('VACUUM INTO ?').run(backup);
  console.log(`\nגיבוי: ${backup}`);

  const { added } = transaction(db, () => {
    createSchema(db);
    for (const table of TABLES) db.exec(`DELETE FROM ${table}`);
    const result = loadDataset(db, dataset);
    syncAllChunks(db);
    return result;
  });
  console.log(`המסד אופס. נטענו ${added} פרויקטים.`);
}
db.close();
