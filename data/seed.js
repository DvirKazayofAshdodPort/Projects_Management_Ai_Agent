// מוסיף בלבד: טוען פרויקטים חסרים, ולא משנה פרויקטים קיימים.
import { createSchema, dbPath, openDb, transaction } from '../server/db.js';
import { syncAllChunks } from '../server/rag.js';
import { loadDataset, readDataset } from './load.js';

const dataset = readDataset();
const db = openDb();
const { added, skipped } = transaction(db, () => {
  createSchema(db);
  const result = loadDataset(db, dataset);
  syncAllChunks(db);
  return result;
});
db.close();
console.log(`נוספו ${added} פרויקטים, דולגו ${skipped} שכבר קיימים.\nמסד: ${dbPath}`);
