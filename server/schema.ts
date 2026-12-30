import { sqliteTable, text, integer } from 'drizzle-orm/sqlite-core';

export const projects = sqliteTable('projects', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  targetBoard: text('target_board').notNull().default('nRF52840 ProMicro'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const schematics = sqliteTable('schematics', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  filename: text('filename').notNull().default('main.cysch'),
  canvasState: text('canvas_state').notNull(), // JSON serialized CanvasState
});

export const pinMappings = sqliteTable('pin_mappings', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  gpioPin: text('gpio_pin').notNull(),
  alias: text('alias').notNull(),
  peripheralNodeId: text('peripheral_node_id').notNull(),
  zephyrNodeLabel: text('zephyr_node_label').notNull(),
});

export const componentConfigs = sqliteTable('component_configs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  projectId: text('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  nodeId: text('node_id').notNull(),
  componentType: text('component_type').notNull(),
  instanceName: text('instance_name').notNull(),
  propertiesJson: text('properties_json').notNull(),
});

export const uiPreferences = sqliteTable('ui_preferences', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export type ProjectRow = typeof projects.$inferSelect;
export type SchematicRow = typeof schematics.$inferSelect;
export type PinMappingRow = typeof pinMappings.$inferSelect;
export type ComponentConfigRow = typeof componentConfigs.$inferSelect;
export type UiPreferenceRow = typeof uiPreferences.$inferSelect;
