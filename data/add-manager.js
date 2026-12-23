// מוסיף מנהל. עם --reset-code מחליף קוד למנהל קיים, ועם --demo מוסיף מנהל בדוי לבדיקה.
import { assertCode, hashCode, parsePhone, readPepper } from '../server/auth.js';
import { createSchema, openDb, transaction } from '../server/db.js';
import { createPrompter } from './prompt.js';

// הפרטים גלויים ב-repository, ולכן אסור להשתמש בהם בשרת שנגיש מהאינטרנט.
const DEMO = { name: 'מנהל לדוגמה', phone: '0500000000', code: '123456' };
const resetCode = process.argv.includes('--reset-code');

async function ask() {
  const prompter = createPrompter();
  const prompt = async (label, options) => (await prompter.ask(label, options)) ?? '';
  try {
    const name = resetCode ? null : await prompt('שם: ');
    if (name === '') throw new Error('חסר שם');
    const phone = parsePhone(await prompt('טלפון: '));
    const code = await prompt('קוד בן 6 ספרות (לא יוצג): ', { secret: true });
    assertCode(code);
    if (await prompt('הקוד שוב: ', { secret: true }) !== code) throw new Error('הקודים לא זהים');
    return { name, phone, code };
  } finally {
    prompter.close();
  }
}

async function main() {
  const pepper = readPepper();
  const { name, phone, code } = process.argv.includes('--demo') ? DEMO : await ask();
  const codeHash = await hashCode(code, pepper);
  const db = openDb();
  createSchema(db);
  transaction(db, () => {
    const existing = db.prepare('SELECT id FROM managers WHERE phone = ?').get(phone);
    if (resetCode) {
      if (!existing) throw new Error('אין מנהל עם הטלפון הזה');
      db.prepare('UPDATE managers SET code_hash = ? WHERE id = ?').run(codeHash, existing.id);
      db.prepare('UPDATE sessions SET revoked_at = ? WHERE manager_id = ? AND revoked_at IS NULL')
        .run(new Date().toISOString(), existing.id);
      return;
    }
    if (existing || db.prepare('SELECT 1 FROM managers WHERE name = ?').get(name)) {
      throw new Error('כבר קיים מנהל עם הטלפון או השם הזה. להחלפת קוד: npm run manager:add -- --reset-code');
    }
    db.prepare('INSERT INTO managers (name, phone, code_hash) VALUES (?, ?, ?)').run(name, phone, codeHash);
  });
  db.close();
  console.log(resetCode ? 'הקוד הוחלף, וההתחברויות הקודמות בוטלו.' : `המנהל נוסף: ${name}, ${phone}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
