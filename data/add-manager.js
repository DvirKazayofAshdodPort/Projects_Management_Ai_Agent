// מוסיף מנהל או צופה. עם --reset-code מחליף קוד למשתמש קיים, ועם --demo מוסיף מנהל בדוי לבדיקה.
import { assertCode, hashCode, parsePhone, readPepper } from '../server/auth.js';
import { createSchema, openDb, transaction } from '../server/db.js';
import { addUserLocally } from '../server/users.js';
import { createPrompter } from './prompt.js';

// הפרטים גלויים ב-repository, ולכן אסור להשתמש בהם בשרת שנגיש מהאינטרנט.
const DEMO = { name: 'מנהל לדוגמה', phone: '0500000000', code: '123456', role: 'manager' };
const ROLES = { 1: 'manager', 2: 'viewer' };
const ROLE_LABELS = { manager: 'מנהל', viewer: 'צופה' };
const resetCode = process.argv.includes('--reset-code');

async function ask() {
  const prompter = createPrompter();
  const prompt = async (label, options) => (await prompter.ask(label, options)) ?? '';
  try {
    const name = resetCode ? null : await prompt('שם: ');
    if (name === '') throw new Error('חסר שם');
    const phone = parsePhone(await prompt('טלפון: '));
    const role = resetCode ? null : ROLES[(await prompt('תפקיד (1 = מנהל, 2 = צופה בלבד): ')).trim()];
    if (role === undefined) throw new Error('יש לבחור 1 או 2');
    const code = await prompt('קוד בן 6 ספרות (לא יוצג): ', { secret: true });
    assertCode(code);
    if (await prompt('הקוד שוב: ', { secret: true }) !== code) throw new Error('הקודים לא זהים');
    return { name, phone, code, role };
  } finally {
    prompter.close();
  }
}

async function main() {
  const pepper = readPepper();
  const { name, phone, code, role } = process.argv.includes('--demo') ? DEMO : await ask();
  const db = openDb();
  createSchema(db);
  if (resetCode) {
    const codeHash = await hashCode(code, pepper);
    transaction(db, () => {
      const existing = db.prepare('SELECT id FROM managers WHERE phone = ?').get(phone);
      if (!existing) throw new Error('אין משתמש עם הטלפון הזה');
      db.prepare('UPDATE managers SET code_hash = ? WHERE id = ?').run(codeHash, existing.id);
      db.prepare('UPDATE sessions SET revoked_at = ? WHERE manager_id = ? AND revoked_at IS NULL')
        .run(new Date().toISOString(), existing.id);
    });
  } else {
    await addUserLocally(db, { name, phone, code, role }, { pepper });
  }
  db.close();
  console.log(resetCode ? 'הקוד הוחלף, וההתחברויות הקודמות בוטלו.' : `נוסף ${ROLE_LABELS[role]}: ${name}, ${phone}`);
}

main().catch((error) => {
  console.error(error.message);
  if (error.code === 'USER_EXISTS') console.error('להחלפת קוד: npm run manager:add -- --reset-code');
  process.exitCode = 1;
});
