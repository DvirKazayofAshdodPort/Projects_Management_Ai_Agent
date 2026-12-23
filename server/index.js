import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectAgent, readAgentKey } from './agent.js';
import { createApp } from './app.js';
import { readPepper } from './auth.js';
import { createSchema, dbPath, openDb, transaction } from './db.js';
import { readDailyBudget } from './limits.js';
import { readMcpKeys } from './mcp.js';
import { createChat, createEmbedder } from './openrouter.js';
import { startEmbeddingWorker, syncAllChunks } from './rag.js';
import { createSpeech } from './speech.js';

const adminDir = fileURLToPath(new URL('../apps/admin/dist', import.meta.url));
const voiceDir = fileURLToPath(new URL('../apps/voice/dist', import.meta.url));

function start() {
  const pepper = readPepper();
  const mcpKeys = readMcpKeys();
  const dailyBudget = readDailyBudget();
  if (!existsSync(dbPath)) throw new Error('המסד לא קיים. ליצירה: npm run db:seed');
  const db = openDb();
  createSchema(db);
  transaction(db, () => syncAllChunks(db));

  const embedder = createEmbedder();
  if (!embedder) console.warn('חסר OPENROUTER_API_KEY בקובץ .env, ולכן החיפוש החופשי והסוכן לא זמינים.');
  const worker = embedder && startEmbeddingWorker(db, embedder);

  const port = Number(process.env.PORT || 3000);
  const hasAdmin = existsSync(join(adminDir, 'index.html'));
  const hasVoice = existsSync(join(voiceDir, 'index.html'));
  if (!hasAdmin || !hasVoice) console.warn('האתרים עוד לא נבנו. לבנייה: npm run build');
  if (!mcpKeys.length) console.warn('לא הוגדר מפתח גישה, ולכן /mcp והסוכן סגורים. ליצירה: npm run mcp:key -- voice-agent');
  const hasAgentKey = mcpKeys.some(({ name }) => name === 'voice-agent');
  const app = createApp(db, {
    pepper,
    embedder,
    mcpKeys,
    publicUrl: (process.env.PUBLIC_URL?.trim() || `http://127.0.0.1:${port}`).replace(/\/+$/, ''),
    secureCookie: process.env.NODE_ENV === 'production',
    adminDir: hasAdmin ? adminDir : null,
    voiceDir: hasVoice ? voiceDir : null,
    agent: {
      connect: hasAgentKey && ((chat) => connectAgent({ mcpUrl: `http://127.0.0.1:${port}/mcp`, accessKey: readAgentKey(), chat })),
      chat: createChat(),
      speech: createSpeech(),
      dailyBudget,
    },
    onProjectChange: () => worker?.wake(),
  });
  app.listen(port, '127.0.0.1', (error) => {
    if (error) {
      console.error(`השרת לא עלה: ${error.message}`);
      process.exit(1);
    }
    console.log(`מערכת הניהול: http://127.0.0.1:${port}`);
    if (hasVoice) console.log(`הסוכן הקולי: http://127.0.0.1:${port}/agent/`);
  });
}

try {
  start();
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
