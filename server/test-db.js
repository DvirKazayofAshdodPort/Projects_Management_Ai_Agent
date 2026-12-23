import { loadDataset, readDataset } from '../data/load.js';
import { createSchema, openDb, transaction } from './db.js';
import { syncAllChunks } from './rag.js';

// מסד בזיכרון עם הנתונים המקוריים. לא נוגע במסד האמיתי.
export function createTestDb() {
  const db = openDb({ path: ':memory:' });
  transaction(db, () => {
    createSchema(db);
    loadDataset(db, readDataset());
    syncAllChunks(db);
  });
  return db;
}
