import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { matchesText } from './text.js';

const dataPath = (name) => fileURLToPath(new URL(`../data/${name}`, import.meta.url));

export const dbPath = process.env.DB_PATH ? resolve(process.env.DB_PATH) : dataPath('projects.db');

export function openDb({ path = dbPath, readOnly = false } = {}) {
  const db = new DatabaseSync(path, { readOnly, timeout: 5000 });
  db.exec('PRAGMA foreign_keys = ON');
  db.function('matches_text', { deterministic: true, varargs: true },
    (query, ...fields) => Number(matchesText(query, fields)));
  return db;
}

export function createSchema(db) {
  db.exec(readFileSync(dataPath('schema.sql'), 'utf8'));
  // במסד שנוצר לפני שנוסף תפקיד הצופה העמודה חסרה. המשתמשים הקיימים נשארים מנהלים.
  if (!db.prepare("SELECT 1 FROM pragma_table_info('managers') WHERE name = 'role'").get()) {
    db.exec(`ALTER TABLE managers ADD COLUMN role TEXT NOT NULL DEFAULT 'manager'
      CHECK (role IN ('manager', 'viewer'))`);
  }
}

export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}
