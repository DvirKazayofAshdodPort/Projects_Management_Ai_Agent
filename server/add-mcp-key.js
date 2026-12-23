// יוצר מפתח גישה ללקוח MCP ושומר אותו ב-MCP_KEYS שבקובץ .env. המפתח לא מודפס.
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const file = new URL('../.env', import.meta.url);
const name = process.argv[2] ?? '';
try {
  if (!/^[\w-]+$/.test(name)) throw new Error('שם הלקוח באותיות לועזיות, ספרות ומקפים. לדוגמה: npm run mcp:key -- voice-agent');
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  const index = lines.findIndex((line) => line.startsWith('MCP_KEYS='));
  const entries = index < 0 ? [] : lines[index].slice('MCP_KEYS='.length).split(',').map((e) => e.trim()).filter(Boolean);
  if (entries.some((entry) => entry.startsWith(`${name}:`))) throw new Error(`כבר קיים מפתח ללקוח ${name}`);

  const line = `MCP_KEYS=${[...entries, `${name}:${randomBytes(32).toString('hex')}`].join(',')}`;
  if (index >= 0) lines[index] = line;
  else {
    while (lines.at(-1) === '') lines.pop();
    lines.push(line, '');
  }
  writeFileSync(file, lines.join('\n'));
  console.log(`נוצר מפתח ללקוח ${name}, ונשמר ב-MCP_KEYS בקובץ .env. הפעילו מחדש את השרת.`);
} catch (error) {
  console.error(error.code === 'ENOENT' ? 'חסר קובץ .env. ליצירה: npm run env:init' : error.message);
  process.exitCode = 1;
}
