-- מוסיף בלבד: יוצר טבלאות ואינדקסים חסרים, ולא משנה או מוחק נתונים קיימים.

-- ארבעת שלבי הפרויקט, עם השם בעברית וסדר התצוגה.
CREATE TABLE IF NOT EXISTS stages (
  code     TEXT PRIMARY KEY,
  label    TEXT NOT NULL,
  position INTEGER NOT NULL UNIQUE
) STRICT;

-- שורה לכל פרויקט. נתון חסר נשמר NULL, לא 0.
-- plan_number אינו ייחודי: יש תוכנית אחת שמשותפת לשני פרויקטים.
CREATE TABLE IF NOT EXISTS projects (
  id                 TEXT PRIMARY KEY,
  name               TEXT NOT NULL,
  city               TEXT NOT NULL,
  track              TEXT NOT NULL,
  plan_number        TEXT,
  units_existing     INTEGER CHECK (units_existing >= 0),
  units_planned      INTEGER CHECK (units_planned >= 0),
  stage              TEXT NOT NULL REFERENCES stages(code),
  reported_status    TEXT NOT NULL,
  reported_by        TEXT NOT NULL,
  source_url         TEXT NOT NULL,
  lat                REAL NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng                REAL NOT NULL CHECK (lng BETWEEN -180 AND 180),
  location_precision TEXT NOT NULL CHECK (location_precision IN ('site', 'city'))
) STRICT;

-- בעלי תפקידים בפרויקט. position שומר את הסדר המקורי.
CREATE TABLE IF NOT EXISTS project_roles (
  id         INTEGER PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  position   INTEGER NOT NULL,
  role       TEXT NOT NULL,
  name       TEXT NOT NULL,
  UNIQUE (project_id, position)
) STRICT;

-- אירועים בציר הזמן. event_date בפורמט YYYY-MM-DD.
CREATE TABLE IF NOT EXISTS project_events (
  id         INTEGER PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  position   INTEGER NOT NULL,
  event_date TEXT NOT NULL CHECK (event_date IS date(event_date)),
  event      TEXT NOT NULL,
  UNIQUE (project_id, position)
) STRICT;

-- הערות שמסייגות את נתוני הפרויקט.
CREATE TABLE IF NOT EXISTS project_notes (
  id         INTEGER PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  position   INTEGER NOT NULL,
  note       TEXT NOT NULL,
  UNIQUE (project_id, position)
) STRICT;

-- שינויי שלב: מי, מתי, מאיזה שלב לאיזה, ומאיזה ערוץ.
CREATE TABLE IF NOT EXISTS stage_history (
  id         INTEGER PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  from_stage TEXT NOT NULL REFERENCES stages(code),
  to_stage   TEXT NOT NULL REFERENCES stages(code),
  changed_by TEXT NOT NULL,
  channel    TEXT NOT NULL CHECK (channel IN ('system', 'voice')),
  changed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

-- מידע על מערך הנתונים עצמו, כמו ההבהרה שבשדה about.
CREATE TABLE IF NOT EXISTS dataset_info (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;

-- סינון הרשימה והמפה לפי עיר ולפי שלב.
CREATE INDEX IF NOT EXISTS ix_projects_city ON projects(city);
CREATE INDEX IF NOT EXISTS ix_projects_stage ON projects(stage);
-- היסטוריית השלבים בעמוד הפרויקט.
CREATE INDEX IF NOT EXISTS ix_stage_history_project ON stage_history(project_id);

-- דוחות שמורים, כתמונת מצב. id אקראי, כי הדוח נפתח מקישור בלי התחברות.
-- filters ו-result נשמרים כ-JSON.
CREATE TABLE IF NOT EXISTS reports (
  id         TEXT PRIMARY KEY,
  metric     TEXT NOT NULL CHECK (metric IN ('project_count', 'units_existing', 'units_planned')),
  group_by   TEXT NOT NULL CHECK (group_by IN ('city', 'stage', 'track')),
  filters    TEXT NOT NULL CHECK (json_valid(filters)),
  result     TEXT NOT NULL CHECK (json_valid(result)),
  channel    TEXT NOT NULL CHECK (channel IN ('system', 'voice')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

-- משתמשים מורשים. role הוא manager למנהל, או viewer לצופה שלא יכול לערוך. code_hash הוא scrypt של הקוד עם המפתח הסודי מ-.env. הקוד עצמו לא נשמר.
CREATE TABLE IF NOT EXISTS managers (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE,
  phone      TEXT NOT NULL UNIQUE,
  code_hash  TEXT NOT NULL,
  active     INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  role       TEXT NOT NULL DEFAULT 'manager' CHECK (role IN ('manager', 'viewer')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

-- כישלונות התחברות לפי טלפון. כולל טלפונים שאינם של מנהלים, כדי שהתשובה תהיה זהה.
CREATE TABLE IF NOT EXISTS login_attempts (
  phone        TEXT PRIMARY KEY,
  failed_count INTEGER NOT NULL,
  locked_until TEXT
) STRICT;

-- אישורי התחברות. נשמר רק hash של האישור. channel הוא system לאתר ו-voice לסוכן.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  manager_id INTEGER NOT NULL REFERENCES managers(id),
  channel    TEXT NOT NULL CHECK (channel IN ('system', 'voice')),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT
) STRICT;

-- המאגר הווקטורי: קטעי טקסט לחיפוש חופשי, שנגזרים מנתוני הפרויקט וניתנים לבנייה מחדש.
-- השלב לא נשמר כאן כי הוא משתנה. model ו-embedding ריקים עד שהווקטור נוצר.
CREATE TABLE IF NOT EXISTS project_chunks (
  id         INTEGER PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  city       TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('roles', 'events')),
  position   INTEGER NOT NULL,
  content    TEXT NOT NULL,
  model      TEXT,
  embedding  BLOB,
  UNIQUE (project_id, position),
  CHECK ((model IS NULL) = (embedding IS NULL))
) STRICT;
CREATE INDEX IF NOT EXISTS ix_project_chunks_city ON project_chunks(city);
