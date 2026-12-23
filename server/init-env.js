// יוצר .env עם מפתח סודי אקראי. לא דורס קובץ קיים.
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const example = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
const content = example.replace(/^CODE_PEPPER=$/m, `CODE_PEPPER=${randomBytes(32).toString('hex')}`);
try {
  writeFileSync(new URL('../.env', import.meta.url), content, { flag: 'wx', mode: 0o600 });
  console.log('נוצר קובץ .env עם מפתח סודי חדש.');
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  console.log('הקובץ .env כבר קיים ולא השתנה.');
}
