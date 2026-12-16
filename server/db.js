import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const dataDir = path.join(process.cwd(), 'server', 'data')
fs.mkdirSync(dataDir, { recursive: true })

const dbPath = path.join(dataDir, 'app.db')
export const db = new DatabaseSync(dbPath)

db.exec('PRAGMA foreign_keys = ON;')
db.exec('PRAGMA journal_mode = WAL;')

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS teams (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  host_user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (host_user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS team_members (
  team_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (team_id, user_id),
  FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('personal', 'team')),
  owner_user_id TEXT NOT NULL,
  team_id TEXT,
  assigned_to_user_id TEXT,
  assigned_by_user_id TEXT,
  title TEXT NOT NULL,
  completed INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  due_at INTEGER,
  details_json TEXT NOT NULL DEFAULT '{"parts":[],"notes":[]}',
  FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE,
  FOREIGN KEY (assigned_to_user_id) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (assigned_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_team_members_user_id ON team_members(user_id);
CREATE INDEX IF NOT EXISTS idx_tasks_owner_scope ON tasks(owner_user_id, scope);
CREATE INDEX IF NOT EXISTS idx_tasks_team_scope ON tasks(team_id, scope);
`)

// Lightweight migration for existing local databases.
const userColumns = db.prepare("PRAGMA table_info(users)").all()
const hasNameColumn = userColumns.some((col) => col.name === 'name')
if (!hasNameColumn) {
  db.exec("ALTER TABLE users ADD COLUMN name TEXT NOT NULL DEFAULT ''")
}

const taskColumns = db.prepare("PRAGMA table_info(tasks)").all()
const hasAssigneeColumn = taskColumns.some((col) => col.name === 'assigned_to_user_id')
if (!hasAssigneeColumn) {
  db.exec("ALTER TABLE tasks ADD COLUMN assigned_to_user_id TEXT REFERENCES users(id) ON DELETE SET NULL")
}

const hasAssignerColumn = taskColumns.some((col) => col.name === 'assigned_by_user_id')
if (!hasAssignerColumn) {
  db.exec("ALTER TABLE tasks ADD COLUMN assigned_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL")
}

// Existing assigned tasks should be locked to their creator.
db.exec(
  "UPDATE tasks SET assigned_by_user_id = owner_user_id WHERE assigned_to_user_id IS NOT NULL AND assigned_by_user_id IS NULL",
)

db.exec("CREATE INDEX IF NOT EXISTS idx_tasks_assigned_to ON tasks(assigned_to_user_id)")
db.exec("CREATE INDEX IF NOT EXISTS idx_tasks_assigned_by ON tasks(assigned_by_user_id)")

