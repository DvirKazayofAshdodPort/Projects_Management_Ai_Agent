import { assertCode, hashCode, parsePhone, requireManager } from './auth.js';
import { transaction } from './db.js';
import { AppError, invalidInput } from './errors.js';
import { assertInput } from './projects.js';

const ROLES = ['manager', 'viewer'];
const MAX_NAME = 100;

function parseUser(input) {
  assertInput(input, ['name', 'phone', 'code', 'role']);
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name) throw invalidInput('חסר שם');
  if (name.length > MAX_NAME) throw invalidInput('השם ארוך מדי');
  if (!ROLES.includes(input.role)) throw invalidInput('התפקיד לא מוכר', { options: ROLES });
  const phone = parsePhone(input.phone);
  assertCode(input.code);
  return { name, phone, role: input.role };
}

// authorize נקרא בתוך הטרנזקציה, כדי שהרשאה שבוטלה בזמן חישוב ה-hash לא תספיק.
async function insertUser(db, input, pepper, authorize = () => {}) {
  const { name, phone, role } = parseUser(input);
  const codeHash = await hashCode(input.code, pepper);
  return transaction(db, () => {
    authorize();
    if (db.prepare('SELECT 1 FROM managers WHERE phone = ? OR name = ?').get(phone, name)) {
      throw new AppError('USER_EXISTS', 'כבר קיים משתמש עם הטלפון או השם הזה');
    }
    db.prepare('INSERT INTO managers (name, phone, code_hash, role) VALUES (?, ?, ?, ?)')
      .run(name, phone, codeHash, role);
    return { name, phone, role };
  });
}

// לשורת הפקודה בלבד, בלי התחברות: כך נוצר המנהל הראשון.
export const addUserLocally = (db, input, { pepper }) => insertUser(db, input, pepper);

export async function createUser(db, input, { token, now, pepper }) {
  const authorize = () => requireManager(db, token, { now, channel: 'system' });
  authorize();
  return insertUser(db, input, pepper, authorize);
}

export function listUsers(db, { token, now }) {
  requireManager(db, token, { now, channel: 'system' });
  return db.prepare('SELECT name, phone, role, active, created_at AS createdAt FROM managers ORDER BY id').all()
    .map((user) => ({ ...user, active: Boolean(user.active) }));
}
