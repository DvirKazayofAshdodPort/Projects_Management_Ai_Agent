// ניסוי חיפוש: npm run rag:ask -- "שאלה" --city=נתניה --project=IL-L0
import { parseArgs } from 'node:util';
import { openDb } from '../server/db.js';
import { createEmbedder } from '../server/openrouter.js';
import { searchProjectInfo } from '../server/rag.js';

try {
  const { values, positionals } = parseArgs({
    allowPositionals: true, options: { city: { type: 'string' }, project: { type: 'string' } } });
  const { results, pending } = await searchProjectInfo(openDb({ readOnly: true }),
    { question: positionals.join(' '), projectId: values.project, city: values.city }, { embedder: createEmbedder() });
  if (!results.length) console.log('לא נמצאו קטעים.');
  for (const r of results) console.log(`\n[${r.score.toFixed(3)}] ${r.content}\nמקור: ${r.sourceUrl}`);
  if (pending) console.log(`\n${pending} קטעים עוד לא מוכנים לחיפוש. להשלמה: npm run rag:build`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
