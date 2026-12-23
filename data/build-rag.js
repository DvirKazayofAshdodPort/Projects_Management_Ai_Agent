// בונה את קטעי החיפוש ויוצר וקטורים חסרים. אפשר להריץ שוב: רק מה שהשתנה נשלח.
import { createSchema, openDb, transaction } from '../server/db.js';
import { createEmbedder } from '../server/openrouter.js';
import { embedPending, syncAllChunks } from '../server/rag.js';

const db = openDb();
createSchema(db);
transaction(db, () => syncAllChunks(db));
console.log(`קטעים במאגר: ${db.prepare('SELECT COUNT(*) AS n FROM project_chunks').get().n}`);

const embedder = createEmbedder();
if (!embedder) {
  console.error('חסר OPENROUTER_API_KEY בקובץ .env, ולכן לא נוצרו וקטורים.');
  process.exitCode = 1;
} else {
  try {
    console.log(`וקטורים שנוצרו: ${await embedPending(db, embedder)} (${embedder.model})`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
db.close();
