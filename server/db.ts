import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import * as schema from './schema';

const dataDir = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = path.resolve(dataDir, 'zephyr-studio.db');
export const sqlite = new Database(dbPath);

// Enable foreign keys and WAL mode for reliable concurrent reads/writes
sqlite.pragma('journal_mode = WAL');
sqlite.pragma('foreign_keys = ON');

// Ensure schema tables exist idempotently without requiring manual migration first
sqlite.exec(`
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    target_board TEXT NOT NULL DEFAULT 'nRF52840 ProMicro',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS schematics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    filename TEXT NOT NULL DEFAULT 'main.cysch',
    canvas_state TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS pin_mappings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    gpio_pin TEXT NOT NULL,
    alias TEXT NOT NULL,
    peripheral_node_id TEXT NOT NULL,
    zephyr_node_label TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS component_configs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    node_id TEXT NOT NULL,
    component_type TEXT NOT NULL,
    instance_name TEXT NOT NULL,
    properties_json TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ui_preferences (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);

export const db = drizzle(sqlite, { schema });
