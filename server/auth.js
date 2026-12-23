import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { transaction } from './db.js';
import { AppError, invalidInput } from './errors.js';
import { assertInput } from './projects.js';

const scryptAsync = promisify(scrypt);
const MINUTE = 60_000;
const MAX_FAILURES = 3;
const LOCK_MS = 15 * MINUTE;
const SESSION_MS = { system: 8 * 60 * MINUTE, voice: 10 * MINUTE };

const iso = (ms) => new Date(ms).toISOString();
const hashToken = (token) => createHash('sha256').update(token).digest('hex');

export function readPepper(env = process.env) {
  const pepper = env.CODE_PEPPER ?? '';
  if (pepper.length < 32) throw new Error('חסר CODE_PEPPER בקובץ .env. ליצירה: npm run env:init');
  return pepper;
}

export function parsePhone(phone) {
  const digits = typeof phone === 'string' ? phone.replace(/\D/g, '').replace(/^972/, '0') : '';
  if (!/^0\d{8,9}$/.test(digits)) throw invalidInput('מספר הטלפון לא תקין');
  return digits;
}

export function assertCode(code) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) throw invalidInput('הקוד חייב להכיל 6 ספרות');
}

// המפתח הסודי נדרש כי קוד בן 6 ספרות קל לנחש מ-hash שדלף.
const derive = (code, salt, pepper) =>
  scryptAsync(createHmac('sha256', pepper).update(code).digest(), salt, 32);

export async function hashCode(code, pepper) {
  assertCode(code);
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await derive(code, salt, pepper)).toString('hex')}`;
}

async function codeMatches(code, stored, pepper) {
  const [salt, hash] = stored.split(':').map((part) => Buffer.from(part, 'hex'));
  return timingSafeEqual(await derive(code, salt, pepper), hash);
}

// לטלפון שאינו של מנהל מתבצע אותו חישוב, כדי שגם זמן התגובה לא יסגיר זאת.
const DUMMY_HASH = `${'00'.repeat(16)}:${'00'.repeat(32)}`;

const forbidden = () => new AppError('FORBIDDEN', 'למשתמש הזה יש הרשאת צפייה בלבד');

const lockedError = (until) =>
  new AppError('PHONE_LOCKED', 'יותר מדי ניסיונות. נסו שוב מאוחר יותר', { lockedUntil: until });

// הניסיון נרשם ככישלון לפני בדיקת הקוד, ולכן ניסיונות מקבילים לא עוקפים את הנעילה.
function reserveAttempt(db, phone, now) {
  return transaction(db, () => {
    const row = db.prepare('SELECT failed_count, locked_until FROM login_attempts WHERE phone = ?').get(phone);
    if (row?.locked_until > iso(now)) throw lockedError(row.locked_until);
    const failures = (row?.locked_until ? 0 : row?.failed_count ?? 0) + 1;
    const lockedUntil = failures >= MAX_FAILURES ? iso(now + LOCK_MS) : null;
    db.prepare(`INSERT INTO login_attempts (phone, failed_count, locked_until) VALUES (?, ?, ?)
      ON CONFLICT (phone) DO UPDATE
      SET failed_count = excluded.failed_count, locked_until = excluded.locked_until`)
      .run(phone, failures, lockedUntil);
    return lockedUntil;
  });
}

// channel נקבע בשרת: system לאתר, voice לסוכן.
export async function login(db, input, { pepper, channel = 'system', now = Date.now } = {}) {
  assertInput(input, ['phone', 'code']);
  const phone = parsePhone(input.phone);
  assertCode(input.code);

  const lockedUntil = reserveAttempt(db, phone, now());
  const manager = db.prepare('SELECT id, name, role, code_hash FROM managers WHERE phone = ? AND active = 1').get(phone);
  const matches = await codeMatches(input.code, manager?.code_hash ?? DUMMY_HASH, pepper);
  if (!manager || !matches) {
    if (lockedUntil) throw lockedError(lockedUntil);
    throw new AppError('INVALID_CREDENTIALS', 'הטלפון או הקוד שגויים');
  }

  // הזיהוי בסוכן נועד רק לעדכון, ולכן צופה לא מקבל בו אישור.
  const allowed = channel !== 'voice' || manager.role === 'manager';
  const token = randomBytes(32).toString('base64url');
  const createdAt = now();
  const expiresAt = iso(createdAt + SESSION_MS[channel]);
  transaction(db, () => {
    db.prepare('UPDATE login_attempts SET failed_count = 0, locked_until = NULL WHERE phone = ?').run(phone);
    if (!allowed) return;
    db.prepare(`INSERT INTO sessions (token_hash, manager_id, channel, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?)`).run(hashToken(token), manager.id, channel, iso(createdAt), expiresAt);
  });
  if (!allowed) throw forbidden();
  return { token, expiresAt, manager: { name: manager.name, role: manager.role } };
}

// מוודא שיש התחברות תקפה, של מנהל או של צופה.
export function requireUser(db, token, { now = Date.now, channel } = {}) {
  const session = typeof token === 'string' && db.prepare(`
    SELECT m.name, m.role, s.channel, s.expires_at AS expiresAt
    FROM sessions s JOIN managers m ON m.id = s.manager_id
    WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND m.active = 1`)
    .get(hashToken(token), iso(now()));
  if (!session || (channel && session.channel !== channel)) {
    throw new AppError('NOT_VERIFIED', 'נדרשת התחברות');
  }
  return { ...session };
}

// לכל פעולה שמשנה פרויקט.
export function requireManager(db, token, options) {
  const user = requireUser(db, token, options);
  if (user.role !== 'manager') throw forbidden();
  return user;
}

export function logout(db, token, { now = Date.now } = {}) {
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL')
    .run(iso(now()), hashToken(token));
}
