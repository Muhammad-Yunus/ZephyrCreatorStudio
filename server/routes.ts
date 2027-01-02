import { Router } from 'express';
import { eq, desc } from 'drizzle-orm';
import { z } from 'zod';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { db } from './db';
import { projects, schematics, pinMappings, componentConfigs, uiPreferences } from './schema';
import { buildDefaultCanvasState, buildDefaultPinMappings, TARGET_BOARD } from './seed';
import { estimateMemoryFootprint, generateZephyrProject } from './generator';
import { runElectricalRuleCheck } from '../src/utils/erc';
import { buildExampleProject, listPresetExamples } from '../src/data/examples';
import { cancelActiveBuild, inspectToolchain, isBuildActive, normalizeBoardTarget, runRealWestBuild } from './toolchain';
import {
  DEFAULT_JLINK_SETTINGS,
  detectJlinkProbes,
  flashViaJlinkSwd,
  inspectJlinkStatus,
  readNrf52840Target,
  resolveProjectUf2Artifact,
} from './jlink';
import { createZipBuffer } from './zip';
import { getRecentLogs, log, type LogLevel } from './logger';
import {
  deleteProjectDirFromWorkspace,
  getWorkspaceStatus,
  resolveProjectDir,
  saveWorkspaceRoot,
  writeProjectBundleToWorkspace,
} from './workspace';
import type {
  BuildResponse,
  CanvasState,
  JlinkSettings,
  PinMappingRecord,
  ProjectDetail,
  ProjectSummary,
} from '../src/types/schematic';

export const apiRouter = Router();

const projectIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/, 'Invalid project ID');

const createProjectSchema = z.object({
  name: z.string().trim().min(1).max(64),
  description: z.string().trim().max(400).optional().default(''),
  filename: z.string().trim().min(1).max(64).optional().default('main.cysch'),
  template: z.enum(['reference', 'blank']).optional().default('reference'),
});

const schematicPortSchema = z
  .object({
    id: z.string().min(1).max(64),
    label: z.string().max(64),
    side: z.enum(['left', 'right', 'top', 'bottom']),
    offsetY: z.number().finite(),
    offsetX: z.number().finite().optional(),
    direction: z.enum(['in', 'out', 'bidir']),
    signalType: z.enum(['clock', 'digital', 'pwm', 'bus', 'analog', 'interrupt']),
  })
  .passthrough();

const schematicNodeSchema = z
  .object({
    id: z.string().min(1).max(96),
    type: z.string().min(1).max(64),
    category: z.enum(['comms', 'logic', 'analog', 'pin', 'gate', 'ref', 'wireless', 'rtos', 'frame']),
    title: z.string().max(120),
    subtitle: z.string().max(160),
    instanceName: z.string().max(80),
    x: z.number().finite(),
    y: z.number().finite(),
    width: z.number().finite(),
    height: z.number().finite(),
    ports: z.array(schematicPortSchema),
    properties: z.record(z.string(), z.union([z.string(), z.number().finite(), z.boolean()])),
  })
  .passthrough();

const schematicEdgeSchema = z
  .object({
    id: z.string().min(1).max(96),
    source: z.string().min(1).max(96),
    sourcePort: z.string().min(1).max(64),
    target: z.string().min(1).max(96),
    targetPort: z.string().min(1).max(64),
    signalType: z.enum(['clock', 'digital', 'pwm', 'bus', 'analog', 'interrupt']),
    waypoints: z.array(z.object({ x: z.number().finite(), y: z.number().finite() })).optional(),
  })
  .passthrough();

const canvasStateSchema = z.object({
  nodes: z.array(schematicNodeSchema),
  edges: z.array(schematicEdgeSchema),
  viewport: z.object({
    x: z.number().finite(),
    y: z.number().finite(),
    zoom: z.number().finite().min(0.25).max(3),
  }),
});

const pinMappingInputSchema = z.object({
  gpioPin: z.string().trim().min(1).max(16),
  alias: z.string().trim().min(1).max(48),
  peripheralNodeId: z.string().trim().min(1).max(64),
  zephyrNodeLabel: z.string().trim().min(1).max(64),
});

const updateProjectSchema = z.object({
  name: z.string().trim().min(1).max(64).optional(),
  description: z.string().trim().max(400).optional(),
  filename: z.string().trim().min(1).max(64).optional(),
  canvasState: canvasStateSchema.optional(),
  pinMappings: z.array(pinMappingInputSchema).optional(),
});

const generateOrBuildBodySchema = z.object({
  canvasState: canvasStateSchema.optional(),
  pinMappings: z.array(pinMappingInputSchema.passthrough()).optional(),
  clean: z.boolean().optional(),
  boardTarget: z.enum(['nrf52840dk/nrf52840', 'nice_nano@2.0.0/nrf52840', 'nice_nano_v2']).optional(),
});

function sanitizeFilename(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^\.+/, '').slice(0, 64);
  return cleaned || 'zephyr_project';
}

function loadBoardTargetPreference(): string {
  try {
    const row = db.select().from(uiPreferences).where(eq(uiPreferences.key, 'boardTarget')).get();
    return normalizeBoardTarget(row?.value);
  } catch {
    return 'nrf52840dk/nrf52840';
  }
}

function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 42);
  const suffix = crypto.randomBytes(2).toString('hex');
  return `${base || 'project'}-${suffix}`;
}

function loadProjectDetail(id: string): ProjectDetail | null {
  const project = db.select().from(projects).where(eq(projects.id, id)).get();
  if (!project) return null;

  const schematicRow = db.select().from(schematics).where(eq(schematics.projectId, id)).get();
  const pinRows = db.select().from(pinMappings).where(eq(pinMappings.projectId, id)).all();
  const configRows = db.select().from(componentConfigs).where(eq(componentConfigs.projectId, id)).all();

  let parsedCanvas: CanvasState = { viewport: { x: 0, y: 0, zoom: 1 }, nodes: [], edges: [] };
  if (schematicRow?.canvasState) {
    try {
      parsedCanvas = JSON.parse(schematicRow.canvasState) as CanvasState;
      // Non-destructively backfill canonical UART ports/properties and fix legacy swapped DFF ports
      if (Array.isArray(parsedCanvas.nodes)) {
        parsedCanvas = {
          ...parsedCanvas,
          nodes: parsedCanvas.nodes.map((node) => {
            if (node.type === 'dff') {
              const ports = Array.isArray(node.ports) ? node.ports : [];
              const needsFix = ports.some(
                (p) =>
                  (p.id === 'd_in' && (p.side !== 'left' || p.offsetY !== 16 || p.label !== '')) ||
                  (p.id === 'clk_in' && (p.side !== 'left' || p.offsetY !== 48 || p.label !== '')) ||
                  (p.id === 'q_out' && (p.side !== 'right' || p.offsetY !== 16 || p.label !== ''))
              );
              if (!needsFix) return node;
              return {
                ...node,
                ports: [
                  { id: 'd_in', label: '', side: 'left' as const, offsetY: 16, direction: 'in' as const, signalType: 'digital' as const },
                  { id: 'clk_in', label: '', side: 'left' as const, offsetY: 48, direction: 'in' as const, signalType: 'digital' as const },
                  { id: 'q_out', label: '', side: 'right' as const, offsetY: 16, direction: 'out' as const, signalType: 'digital' as const },
                ],
              };
            }
            if (node.type !== 'uart') return node;
            const ports = Array.isArray(node.ports) ? node.ports : [];
            let nextPorts = ports;
            if (!ports.some((p) => p.id === 'rx_data')) {
              const txIdx = ports.findIndex((p) => p.id === 'tx_data');
              const rxDataPort = {
                id: 'rx_data',
                label: 'rx_data',
                side: 'left' as const,
                offsetY: 80,
                direction: 'out' as const,
                signalType: 'bus' as const,
              };
              nextPorts =
                txIdx >= 0
                  ? [...ports.slice(0, txIdx + 1), rxDataPort, ...ports.slice(txIdx + 1)]
                  : [...ports, rxDataPort];
            }
            const rawProps = node.properties ?? {};
            const hasObsoleteTxMsg = 'txMessage' in rawProps;
            if (!hasObsoleteTxMsg && nextPorts === ports) return node;
            const nextProps = { ...rawProps };
            if (hasObsoleteTxMsg) delete nextProps.txMessage;
            return { ...node, ports: nextPorts, properties: nextProps };
          }),
        };
      }
    } catch (err) {
      log('ERROR', 'api', 'Corrupted canvas_state JSON recovered with blank state', {
        projectId: id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return {
    id: project.id,
    name: project.name,
    description: project.description,
    targetBoard: TARGET_BOARD,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    schematic: {
      id: schematicRow?.id ?? 0,
      projectId: project.id,
      filename: schematicRow?.filename ?? 'main.cysch',
      canvasState: parsedCanvas,
    },
    pinMappings: pinRows,
    componentConfigs: configRows,
  };
}

function syncProjectToExternalWorkspace(
  detail: ProjectDetail,
  generatedFiles?: { path: string; content: string }[]
): string {
  const files =
    generatedFiles ??
    generateZephyrProject(
      detail.id,
      detail.name,
      TARGET_BOARD,
      detail.schematic.canvasState,
      detail.pinMappings
    ).files.map((f) => ({ path: f.path, content: f.content }));
  return writeProjectBundleToWorkspace(detail, files);
}

// Request correlation & tracing middleware
apiRouter.use((req, res, next) => {
  const start = Date.now();
  const incomingId = req.header('x-request-id');
  const reqId = incomingId && /^[a-zA-Z0-9_-]{4,64}$/.test(incomingId)
    ? incomingId
    : crypto.randomBytes(4).toString('hex');
  res.setHeader('x-request-id', reqId);
  (res.locals as { requestId?: string }).requestId = reqId;
  res.on('finish', () => {
    const level: LogLevel = res.statusCode >= 500 ? 'ERROR' : res.statusCode >= 400 ? 'WARN' : 'INFO';
    log(level, 'http', `${req.method} ${req.originalUrl} -> ${res.statusCode}`, {
      reqId,
      durationMs: Date.now() - start,
    });
  });
  next();
});

// Optional shared/cloud write guard: enforced ONLY when STUDIO_ACCESS_TOKEN env var is set
apiRouter.use((req, res, next) => {
  const configuredToken = process.env.STUDIO_ACCESS_TOKEN?.trim();
  if (!configuredToken) {
    next();
    return;
  }
  const isMutating = !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase());
  if (!isMutating) {
    next();
    return;
  }
  const authHeader = req.header('authorization') ?? '';
  const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  const headerToken = req.header('x-studio-token')?.trim() ?? '';
  const provided = bearer || headerToken;
  const expectedBuf = Buffer.from(configuredToken, 'utf-8');
  const providedBuf = Buffer.from(provided, 'utf-8');
  const valid =
    expectedBuf.length === providedBuf.length &&
    crypto.timingSafeEqual(expectedBuf, providedBuf);
  if (!valid) {
    log('WARN', 'auth', 'Blocked unauthorized mutating request', {
      method: req.method,
      path: req.originalUrl,
      reqId: (res.locals as { requestId?: string }).requestId,
    });
    res.status(401).json({ error: 'Unauthorized: valid access token required for write operations' });
    return;
  }
  next();
});

// GET /api/logs — structured server trace ring-buffer for runtime diagnostics
apiRouter.get('/logs', (req, res) => {
  const limitRaw = Number(req.query.limit ?? 150);
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(400, Math.round(limitRaw))) : 150;
  const levelRaw = String(req.query.level ?? '').toUpperCase();
  const level: LogLevel | undefined =
    levelRaw === 'DEBUG' || levelRaw === 'INFO' || levelRaw === 'WARN' || levelRaw === 'ERROR'
      ? (levelRaw as LogLevel)
      : undefined;
  const scope = typeof req.query.scope === 'string' ? req.query.scope : undefined;
  res.json({ logs: getRecentLogs({ limit, level, scope }) });
});

// GET /api/toolchain/status
apiRouter.get('/toolchain/status', async (req, res) => {
  try {
    const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const status = await inspectToolchain({ refresh });
    res.json(status);
  } catch (err) {
    log('ERROR', 'toolchain', 'Toolchain inspection failed', {
      error: err instanceof Error ? err.message : String(err),
    });
    res.status(500).json({ error: 'Failed to inspect local Zephyr toolchain' });
  }
});

// GET /api/scripts/:name (allowlisted download of setup-zephyr.sh / setup-zephyr.ps1)
apiRouter.get('/scripts/:name', (req, res) => {
  const allowed = new Set(['setup-zephyr.sh', 'setup-zephyr.ps1']);
  const name = req.params.name;
  if (!allowed.has(name)) {
    res.status(404).json({ error: 'Script not found' });
    return;
  }
  const scriptsDir = path.resolve(process.cwd(), 'scripts');
  const fullPath = path.resolve(scriptsDir, name);
  if (!fullPath.startsWith(scriptsDir + path.sep) || !fs.existsSync(fullPath)) {
    res.status(404).json({ error: 'Script file missing on server' });
    return;
  }
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.sendFile(fullPath);
});

// GET /api/examples — list real catalog-backed preset examples
apiRouter.get('/examples', (_req, res) => {
  res.json({ examples: listPresetExamples() });
});

// POST /api/examples/create-project — create a new project from a preset example without overwriting the active project
apiRouter.post('/examples/create-project', (req, res) => {
  const bodyParsed = z
    .object({
      exampleId: z.string().regex(/^[a-z0-9-]{1,64}$/, 'Invalid example ID'),
      name: z.string().trim().min(1, 'Project name is required').max(80, 'Project name must be 80 characters or fewer'),
    })
    .safeParse(req.body);
  if (!bodyParsed.success) {
    res.status(400).json({ error: 'Invalid example project payload', details: bodyParsed.error.flatten() });
    return;
  }

  const id = slugify(bodyParsed.data.name);
  let built: ReturnType<typeof buildExampleProject>;
  try {
    built = buildExampleProject(bodyParsed.data.exampleId, id);
  } catch (err) {
    log('ERROR', 'examples', 'Example failed DRC validation during project creation', {
      exampleId: bodyParsed.data.exampleId,
      error: err instanceof Error ? err.message : String(err),
    });
    res.status(500).json({ error: 'Example failed internal DRC validation' });
    return;
  }

  if (!built) {
    res.status(404).json({ error: 'Example not found' });
    return;
  }

  const now = new Date().toISOString();
  db.insert(projects)
    .values({
      id,
      name: bodyParsed.data.name,
      description: built.meta.description,
      targetBoard: TARGET_BOARD,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  db.insert(schematics)
    .values({
      projectId: id,
      filename: 'main.cysch',
      canvasState: JSON.stringify(built.canvasState),
    })
    .run();

  if (built.pinMappings.length > 0) {
    db.insert(pinMappings)
      .values(
        built.pinMappings.map((pm) => ({
          projectId: id,
          gpioPin: pm.gpioPin,
          alias: pm.alias,
          peripheralNodeId: pm.peripheralNodeId,
          zephyrNodeLabel: pm.zephyrNodeLabel,
        }))
      )
      .run();
  }

  const newConfigs = built.canvasState.nodes
    .filter((n) => !['pin', 'ref'].includes(n.category))
    .map((n) => ({
      projectId: id,
      nodeId: n.id,
      componentType: n.type,
      instanceName: n.instanceName,
      propertiesJson: JSON.stringify(n.properties),
    }));
  if (newConfigs.length > 0) {
    db.insert(componentConfigs).values(newConfigs).run();
  }

  const detail = loadProjectDetail(id);
  if (detail) {
    try {
      syncProjectToExternalWorkspace(detail);
    } catch (err) {
      log('WARN', 'workspace', 'Could not sync new example project to external workspace', {
        projectId: detail.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  log('INFO', 'examples', 'Created new project from preset example', {
    projectId: id,
    name: bodyParsed.data.name,
    exampleId: bodyParsed.data.exampleId,
    blocks: built.meta.blocksCount,
    pins: built.meta.pinsCount,
  });
  res.status(201).json({ project: detail, example: built.meta });
});

// POST /api/projects/:id/load-example — persist preset example schematic + pins into active project
apiRouter.post('/projects/:id/load-example', (req, res) => {
  const idParsed = projectIdSchema.safeParse(req.params.id);
  if (!idParsed.success) {
    res.status(400).json({ error: 'Invalid project ID' });
    return;
  }
  const bodyParsed = z
    .object({
      exampleId: z.string().regex(/^[a-z0-9-]{1,64}$/, 'Invalid example ID'),
    })
    .safeParse(req.body);
  if (!bodyParsed.success) {
    res.status(400).json({ error: 'Invalid example payload', details: bodyParsed.error.flatten() });
    return;
  }

  const existing = db.select().from(projects).where(eq(projects.id, idParsed.data)).get();
  if (!existing) {
    res.status(404).json({ error: 'Project not found' });
    return;
  }

  let built: ReturnType<typeof buildExampleProject>;
  try {
    built = buildExampleProject(bodyParsed.data.exampleId, idParsed.data);
  } catch (err) {
    log('ERROR', 'examples', 'Example failed DRC validation', {
      exampleId: bodyParsed.data.exampleId,
      error: err instanceof Error ? err.message : String(err),
    });
    res.status(500).json({ error: 'Example failed internal DRC validation' });
    return;
  }

  if (!built) {
    res.status(404).json({ error: 'Example not found' });
    return;
  }

  const now = new Date().toISOString();
  const existingSch = db.select().from(schematics).where(eq(schematics.projectId, idParsed.data)).get();
  if (existingSch) {
    db.update(schematics)
      .set({ canvasState: JSON.stringify(built.canvasState) })
      .where(eq(schematics.id, existingSch.id))
      .run();
  } else {
    db.insert(schematics)
      .values({
        projectId: idParsed.data,
        filename: 'main.cysch',
        canvasState: JSON.stringify(built.canvasState),
      })
      .run();
  }

  db.delete(pinMappings).where(eq(pinMappings.projectId, idParsed.data)).run();
  if (built.pinMappings.length > 0) {
    db.insert(pinMappings)
      .values(
        built.pinMappings.map((pm) => ({
          projectId: idParsed.data,
          gpioPin: pm.gpioPin,
          alias: pm.alias,
          peripheralNodeId: pm.peripheralNodeId,
          zephyrNodeLabel: pm.zephyrNodeLabel,
        }))
      )
      .run();
  }

  db.delete(componentConfigs).where(eq(componentConfigs.projectId, idParsed.data)).run();
  const newConfigs = built.canvasState.nodes
    .filter((n) => !['pin', 'ref'].includes(n.category))
    .map((n) => ({
      projectId: idParsed.data,
      nodeId: n.id,
      componentType: n.type,
      instanceName: n.instanceName,
      propertiesJson: JSON.stringify(n.properties),
    }));
  if (newConfigs.length > 0) {
    db.insert(componentConfigs).values(newConfigs).run();
  }

  db.update(projects)
    .set({ updatedAt: now, targetBoard: TARGET_BOARD })
    .where(eq(projects.id, idParsed.data))
    .run();

  const detail = loadProjectDetail(idParsed.data);
  if (detail) {
    try {
      syncProjectToExternalWorkspace(detail);
    } catch (err) {
      log('WARN', 'workspace', 'Could not sync example project to external workspace', {
        projectId: detail.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  log('INFO', 'examples', 'Loaded preset example into project', {
    projectId: idParsed.data,
    exampleId: bodyParsed.data.exampleId,
    blocks: built.meta.blocksCount,
    pins: built.meta.pinsCount,
  });
  res.json({ project: detail, example: built.meta });
});

// GET /api/projects
apiRouter.get('/projects', (_req, res) => {
  const rows = db.select().from(projects).orderBy(desc(projects.updatedAt)).all();
  const summaries: ProjectSummary[] = rows.map((p) => {
    const sch = db.select().from(schematics).where(eq(schematics.projectId, p.id)).get();
    const pins = db.select().from(pinMappings).where(eq(pinMappings.projectId, p.id)).all();
    return {
      id: p.id,
      name: p.name,
      description: p.description,
      targetBoard: TARGET_BOARD,
      filename: sch?.filename ?? 'main.cysch',
      activePinsCount: pins.length,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    };
  });
  res.json({ projects: summaries });
});

// POST /api/projects
apiRouter.post('/projects', (req, res) => {
  const parsed = createProjectSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid project payload', details: parsed.error.flatten() });
    return;
  }

  const now = new Date().toISOString();
  const id = slugify(parsed.data.name);
  const canvasState: CanvasState =
    parsed.data.template === 'blank'
      ? { viewport: { x: 0, y: 0, zoom: 1 }, nodes: [], edges: [] }
      : buildDefaultCanvasState();

  db.insert(projects)
    .values({
      id,
      name: parsed.data.name,
      description: parsed.data.description,
      targetBoard: TARGET_BOARD,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  db.insert(schematics)
    .values({
      projectId: id,
      filename: parsed.data.filename,
      canvasState: JSON.stringify(canvasState),
    })
    .run();

  if (parsed.data.template === 'reference') {
    db.insert(pinMappings).values(buildDefaultPinMappings(id)).run();
    const configs = canvasState.nodes
      .filter((n) => !['pin', 'ref'].includes(n.category))
      .map((n) => ({
        projectId: id,
        nodeId: n.id,
        componentType: n.type,
        instanceName: n.instanceName,
        propertiesJson: JSON.stringify(n.properties),
      }));
    if (configs.length > 0) {
      db.insert(componentConfigs).values(configs).run();
    }
  }

  const detail = loadProjectDetail(id);
  if (detail) {
    try {
      syncProjectToExternalWorkspace(detail);
    } catch (err) {
      log('WARN', 'workspace', 'Could not create project folder in external workspace', {
        projectId: id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  log('INFO', 'projects', 'Created project', { id, template: parsed.data.template });
  res.status(201).json(detail);
});

// GET /api/projects/:id
apiRouter.get('/projects/:id', (req, res) => {
  const idParsed = projectIdSchema.safeParse(req.params.id);
  if (!idParsed.success) {
    res.status(400).json({ error: 'Invalid project ID' });
    return;
  }
  const detail = loadProjectDetail(idParsed.data);
  if (!detail) {
    res.status(404).json({ error: 'Project not found' });
    return;
  }
  res.json(detail);
});

// PUT /api/projects/:id
apiRouter.put('/projects/:id', (req, res) => {
  const idParsed = projectIdSchema.safeParse(req.params.id);
  if (!idParsed.success) {
    res.status(400).json({ error: 'Invalid project ID' });
    return;
  }
  const bodyParsed = updateProjectSchema.safeParse(req.body);
  if (!bodyParsed.success) {
    res.status(400).json({ error: 'Invalid update payload', details: bodyParsed.error.flatten() });
    return;
  }

  const existing = db.select().from(projects).where(eq(projects.id, idParsed.data)).get();
  if (!existing) {
    res.status(404).json({ error: 'Project not found' });
    return;
  }

  const now = new Date().toISOString();
  db.update(projects)
    .set({
      name: bodyParsed.data.name ?? existing.name,
      description: bodyParsed.data.description ?? existing.description,
      targetBoard: TARGET_BOARD,
      updatedAt: now,
    })
    .where(eq(projects.id, idParsed.data))
    .run();

  if (bodyParsed.data.canvasState || bodyParsed.data.filename) {
    const existingSch = db.select().from(schematics).where(eq(schematics.projectId, idParsed.data)).get();
    if (existingSch) {
      db.update(schematics)
        .set({
          filename: bodyParsed.data.filename ?? existingSch.filename,
          canvasState: bodyParsed.data.canvasState
            ? JSON.stringify(bodyParsed.data.canvasState)
            : existingSch.canvasState,
        })
        .where(eq(schematics.id, existingSch.id))
        .run();
    } else {
      db.insert(schematics)
        .values({
          projectId: idParsed.data,
          filename: bodyParsed.data.filename ?? 'main.cysch',
          canvasState: JSON.stringify(bodyParsed.data.canvasState ?? buildDefaultCanvasState()),
        })
        .run();
    }

    if (bodyParsed.data.canvasState) {
      const nodes = bodyParsed.data.canvasState.nodes as CanvasState['nodes'];
      db.delete(componentConfigs).where(eq(componentConfigs.projectId, idParsed.data)).run();
      const newConfigs = nodes
        .filter((n) => n && n.id && !['pin', 'ref'].includes(n.category))
        .map((n) => ({
          projectId: idParsed.data,
          nodeId: String(n.id),
          componentType: String(n.type ?? 'generic'),
          instanceName: String(n.instanceName ?? n.id),
          propertiesJson: JSON.stringify(n.properties ?? {}),
        }));
      if (newConfigs.length > 0) {
        db.insert(componentConfigs).values(newConfigs).run();
      }
    }
  }

  if (bodyParsed.data.pinMappings) {
    db.delete(pinMappings).where(eq(pinMappings.projectId, idParsed.data)).run();
    if (bodyParsed.data.pinMappings.length > 0) {
      db.insert(pinMappings)
        .values(
          bodyParsed.data.pinMappings.map((pm) => ({
            projectId: idParsed.data,
            gpioPin: pm.gpioPin,
            alias: pm.alias,
            peripheralNodeId: pm.peripheralNodeId,
            zephyrNodeLabel: pm.zephyrNodeLabel,
          }))
        )
        .run();
    }
  }

  const detail = loadProjectDetail(idParsed.data);
  let workspaceSync: { ok: boolean; error?: string } = { ok: true };
  if (detail) {
    try {
      syncProjectToExternalWorkspace(detail);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      workspaceSync = { ok: false, error: msg };
      log('WARN', 'workspace', 'Could not mirror updated project to external workspace', {
        projectId: idParsed.data,
        error: msg,
      });
    }
  }
  res.json(detail ? { ...detail, workspaceSync } : null);
});

// DELETE /api/projects/:id
apiRouter.delete('/projects/:id', (req, res) => {
  const idParsed = projectIdSchema.safeParse(req.params.id);
  if (!idParsed.success) {
    res.status(400).json({ error: 'Invalid project ID' });
    return;
  }
  const existing = db.select().from(projects).where(eq(projects.id, idParsed.data)).get();
  if (!existing) {
    res.status(404).json({ error: 'Project not found' });
    return;
  }
  db.delete(projects).where(eq(projects.id, idParsed.data)).run();
  let workspaceDeleted = false;
  try {
    workspaceDeleted = deleteProjectDirFromWorkspace(idParsed.data).deleted;
  } catch (err) {
    log('WARN', 'workspace', 'Could not remove deleted project folder from external workspace', {
      projectId: idParsed.data,
      error: err instanceof Error ? err.message : String(err),
    });
  }
  log('INFO', 'projects', 'Deleted project', { id: idParsed.data, workspaceDeleted });
  res.json({ deleted: true, id: idParsed.data, workspaceDeleted });
});

// POST /api/projects/:id/generate
apiRouter.post('/projects/:id/generate', (req, res) => {
  const idParsed = projectIdSchema.safeParse(req.params.id);
  if (!idParsed.success) {
    res.status(400).json({ error: 'Invalid project ID' });
    return;
  }
  const bodyParsed = generateOrBuildBodySchema.safeParse(req.body ?? {});
  if (!bodyParsed.success) {
    res.status(400).json({ error: 'Invalid generate payload', details: bodyParsed.error.flatten() });
    return;
  }
  const detail = loadProjectDetail(idParsed.data);
  if (!detail) {
    res.status(404).json({ error: 'Project not found' });
    return;
  }

  const canvasState = (bodyParsed.data.canvasState as CanvasState | undefined) ?? detail.schematic.canvasState;
  const activePins = (bodyParsed.data.pinMappings as PinMappingRecord[] | undefined) ?? detail.pinMappings;

  const generated = generateZephyrProject(detail.id, detail.name, TARGET_BOARD, canvasState, activePins);
  let workspaceSync: { ok: boolean; error?: string } = { ok: true };
  try {
    syncProjectToExternalWorkspace(
      {
        ...detail,
        schematic: { ...detail.schematic, canvasState },
        pinMappings: activePins,
      },
      generated.files.map((f) => ({ path: f.path, content: f.content }))
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    workspaceSync = { ok: false, error: msg };
    log('WARN', 'generator', 'Could not mirror generated files to external workspace', {
      error: msg,
    });
  }

  res.json({ ...generated, workspaceSync });
});

// GET /api/projects/:id/firmware/uf2 — downloads compiled zephyr.uf2 if present inside confined workspace
apiRouter.get('/projects/:id/firmware/uf2', (req, res) => {
  const idParsed = projectIdSchema.safeParse(req.params.id);
  if (!idParsed.success) {
    res.status(400).json({ error: 'Invalid project ID' });
    return;
  }
  const detail = loadProjectDetail(idParsed.data);
  if (!detail) {
    res.status(404).json({ error: 'Project not found' });
    return;
  }
  const uf2Path = resolveProjectUf2Artifact(idParsed.data);
  if (!uf2Path) {
    res.status(404).json({ error: 'No zephyr.uf2 artifact found. Enable UF2 Bootloader Compat and build locally first.' });
    return;
  }
  const safeName = sanitizeFilename(detail.name);
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}_nrf52840_promicro.uf2"`);
  res.sendFile(uf2Path);
});

// GET /api/projects/:id/export — downloads a real west-ready ZIP archive
apiRouter.get('/projects/:id/export', (req, res) => {
  const idParsed = projectIdSchema.safeParse(req.params.id);
  if (!idParsed.success) {
    res.status(400).json({ error: 'Invalid project ID' });
    return;
  }
  const detail = loadProjectDetail(idParsed.data);
  if (!detail) {
    res.status(404).json({ error: 'Project not found' });
    return;
  }

  const generated = generateZephyrProject(
    detail.id,
    detail.name,
    TARGET_BOARD,
    detail.schematic.canvasState,
    detail.pinMappings
  );

  const bundleFiles = [
    ...generated.files.map((f) => ({ path: f.path, content: f.content })),
    { path: detail.schematic.filename, content: JSON.stringify(detail.schematic.canvasState, null, 2) },
  ];

  const scriptsDir = path.resolve(process.cwd(), 'scripts');
  for (const scriptName of ['setup-zephyr.sh', 'setup-zephyr.ps1']) {
    const p = path.resolve(scriptsDir, scriptName);
    if (fs.existsSync(p)) {
      bundleFiles.push({ path: `scripts/${scriptName}`, content: fs.readFileSync(p, 'utf-8') });
    }
  }

  const zip = createZipBuffer(bundleFiles);
  const safeName = sanitizeFilename(detail.name);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}_nrf52840_promicro.zip"`);
  res.send(zip);
});

// POST /api/projects/:id/build — REAL west build if toolchain installed, honest preflight report otherwise
apiRouter.post('/projects/:id/build', async (req, res) => {
  const idParsed = projectIdSchema.safeParse(req.params.id);
  if (!idParsed.success) {
    res.status(400).json({ error: 'Invalid project ID' });
    return;
  }
  const detail = loadProjectDetail(idParsed.data);
  if (!detail) {
    res.status(404).json({ error: 'Project not found' });
    return;
  }

  const bodyParsed = generateOrBuildBodySchema.safeParse(req.body ?? {});
  if (!bodyParsed.success) {
    res.status(400).json({ error: 'Invalid build payload', details: bodyParsed.error.flatten() });
    return;
  }
  const canvasState = (bodyParsed.data.canvasState as CanvasState | undefined) ?? detail.schematic.canvasState;
  const activePins = (bodyParsed.data.pinMappings as PinMappingRecord[] | undefined) ?? detail.pinMappings;
  const pristine = Boolean(bodyParsed.data.clean);
  const boardTarget = normalizeBoardTarget(bodyParsed.data.boardTarget ?? loadBoardTargetPreference());

  const generated = generateZephyrProject(detail.id, detail.name, TARGET_BOARD, canvasState, activePins);
  const drcIssues = runElectricalRuleCheck(canvasState, activePins);
  const drcErrors = drcIssues.filter((i) => i.severity === 'error');
  const drcWarnings = drcIssues.filter((i) => i.severity === 'warning');
  const drcLogs = [
    `[drc]  Checked schematic: ${drcErrors.length} error(s), ${drcWarnings.length} warning(s)`,
    ...drcErrors.map((e) => `[drc:ERR]  ${e.code}: ${e.message}`),
    ...drcWarnings.map((w) => `[drc:WARN] ${w.code}: ${w.message}`),
  ];

  const mem = estimateMemoryFootprint(canvasState);
  const command = `west build -p ${pristine ? 'always' : 'auto'} -b ${boardTarget} -- -DDTC_OVERLAY_FILE=boards/nrf52840_promicro.overlay`;

  let projectDir = '';
  try {
    projectDir = syncProjectToExternalWorkspace(
      {
        ...detail,
        schematic: { ...detail.schematic, canvasState },
        pinMappings: activePins,
      },
      generated.files.map((f) => ({ path: f.path, content: f.content }))
    );
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to write project files' });
    return;
  }

  const toolchain = await inspectToolchain();

  if (!toolchain.ready) {
    const response: BuildResponse = {
      projectId: detail.id,
      compiled: false,
      toolchainAvailable: false,
      success: false,
      timestamp: new Date().toISOString(),
      durationMs: 0,
      command,
      logs: [
        `[preflight] Synthesized ${generated.files.length} nRF Connect SDK v2.7+ source files into ${projectDir}`,
        ...drcLogs,
        `[preflight] Checking host Zephyr / nRF Connect SDK toolchain on ${toolchain.platform}...`,
        ...toolchain.tools.map((t) =>
          t.found
            ? `[ok]   ${t.name.padEnd(22)} -> ${t.version || t.path}`
            : `[miss] ${t.name.padEnd(22)} -> NOT FOUND${t.required ? ' (required)' : ' (optional)'}`
        ),
        toolchain.zephyrBase
          ? `[ok]   ZEPHYR_BASE            -> ${toolchain.zephyrBase}`
          : `[miss] ZEPHYR_BASE            -> NOT SET (required)`,
        ``,
        `[info] Cannot invoke west build on this host because required toolchain binaries are missing.`,
        `[info] Static footprint estimate: FLASH ${mem.flashBytes.toLocaleString()} B (${mem.flashPercent}%), RAM ${mem.sramBytes.toLocaleString()} B (${mem.sramPercent}%).`,
        `[next] Download the project ZIP (Export button) and run the installer script on your machine:`,
        `       Linux / macOS : bash scripts/setup-zephyr.sh`,
        `       Windows PS    : powershell -ExecutionPolicy Bypass -File scripts\\setup-zephyr.ps1`,
        `[next] Once installed, click "Build (Zephyr C/C++)" again or run:`,
        `       ${command}`,
      ],
      errors: [
        ...drcErrors.map((e) => `${e.code}: ${e.message}`),
        `Missing toolchain dependencies: ${toolchain.missingRequired.join(', ')}`,
      ],
      flashBytes: mem.flashBytes,
      flashTotalBytes: mem.flashTotalBytes,
      flashPercent: mem.flashPercent,
      sramBytes: mem.sramBytes,
      sramTotalBytes: mem.sramTotalBytes,
      sramPercent: mem.sramPercent,
      targetBoard: TARGET_BOARD,
      sdkVersion: 'not installed on host',
      artifactPath: null,
      missingTools: toolchain.missingRequired,
    };
    res.json(response);
    return;
  }

  // Block real compilation if schematic has hard electrical/wire DRC errors
  if (drcErrors.length > 0) {
    const response: BuildResponse = {
      projectId: detail.id,
      compiled: false,
      toolchainAvailable: true,
      success: false,
      timestamp: new Date().toISOString(),
      durationMs: 0,
      command,
      logs: [
        `$ ${command}`,
        ...drcLogs,
        `[abort] Compilation blocked by ${drcErrors.length} DRC error(s). Fix schematic wiring/pins and rebuild.`,
      ],
      errors: drcErrors.map((e) => `${e.code}: ${e.message}`),
      flashBytes: mem.flashBytes,
      flashTotalBytes: mem.flashTotalBytes,
      flashPercent: mem.flashPercent,
      sramBytes: mem.sramBytes,
      sramTotalBytes: mem.sramTotalBytes,
      sramPercent: mem.sramPercent,
      targetBoard: TARGET_BOARD,
      sdkVersion: toolchain.zephyrSdkDir ?? 'detected',
      artifactPath: null,
      missingTools: [],
    };
    res.json(response);
    return;
  }

  // Real local compilation using west
  const buildResult = await runRealWestBuild(detail.id, projectDir, pristine, toolchain, boardTarget);
  const flashBytes = buildResult.flashBytes ?? mem.flashBytes;
  const sramBytes = buildResult.sramBytes ?? mem.sramBytes;

  const response: BuildResponse = {
    projectId: detail.id,
    compiled: buildResult.success,
    toolchainAvailable: true,
    success: buildResult.success,
    timestamp: new Date().toISOString(),
    durationMs: buildResult.durationMs,
    command,
    logs: [`$ ${command}`, ...buildResult.logs],
    errors: buildResult.errors,
    flashBytes,
    flashTotalBytes: mem.flashTotalBytes,
    flashPercent: Number(((flashBytes / 979186) * 100).toFixed(1)),
    sramBytes,
    sramTotalBytes: mem.sramTotalBytes,
    sramPercent: Number(((sramBytes / mem.sramTotalBytes) * 100).toFixed(1)),
    targetBoard: TARGET_BOARD,
    sdkVersion: toolchain.zephyrSdkDir ?? 'detected',
    artifactPath: buildResult.artifactPath,
    uf2Path: buildResult.uf2Path,
    uf2Available: Boolean(buildResult.uf2Path),
    missingTools: [],
  };

  res.json(response);
});

// POST /api/projects/:id/build/cancel — terminate active streaming west build
apiRouter.post('/projects/:id/build/cancel', (req, res) => {
  const idParsed = projectIdSchema.safeParse(req.params.id);
  if (!idParsed.success) {
    res.status(400).json({ error: 'Invalid project ID' });
    return;
  }
  const result = cancelActiveBuild(idParsed.data);
  res.json({ projectId: idParsed.data, active: isBuildActive(idParsed.data), ...result });
});

// POST /api/projects/:id/build/stream — SSE streaming real-time west build output
apiRouter.post('/projects/:id/build/stream', async (req, res) => {
  const idParsed = projectIdSchema.safeParse(req.params.id);
  if (!idParsed.success) {
    res.status(400).json({ error: 'Invalid project ID' });
    return;
  }
  const bodyParsed = generateOrBuildBodySchema.safeParse(req.body ?? {});
  if (!bodyParsed.success) {
    res.status(400).json({ error: 'Invalid build payload', details: bodyParsed.error.flatten() });
    return;
  }
  const detail = loadProjectDetail(idParsed.data);
  if (!detail) {
    res.status(404).json({ error: 'Project not found' });
    return;
  }

  const canvasState = (bodyParsed.data.canvasState ?? detail.schematic.canvasState) as CanvasState;
  const activePins = (bodyParsed.data.pinMappings ?? detail.pinMappings) as PinMappingRecord[];
  const pristine = Boolean(bodyParsed.data.clean);
  const boardTarget = normalizeBoardTarget(bodyParsed.data.boardTarget ?? loadBoardTargetPreference());
  const command = `west build -p ${pristine ? 'always' : 'auto'} -b ${boardTarget} -- -DDTC_OVERLAY_FILE=boards/nrf52840_promicro.overlay`;

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  let closed = false;
  const abortCtrl = new AbortController();
  const sendEvent = (event: string, data: unknown) => {
    if (closed || res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  res.on('close', () => {
    if (!res.writableEnded) {
      closed = true;
      if (isBuildActive(detail.id)) {
        log('INFO', 'west-build', 'Client disconnected from build stream', { projectId: detail.id });
      }
      abortCtrl.abort();
    }
  });

  const sendLog = (line: string) => sendEvent('log', { line, ts: new Date().toISOString() });

  try {
    sendLog(`$ ${command}`);
    const generated = generateZephyrProject(detail.id, detail.name, TARGET_BOARD, canvasState, activePins);
    let projectDir = '';
    try {
      projectDir = syncProjectToExternalWorkspace(
        detail,
        generated.files.map((f) => ({ path: f.path, content: f.content }))
      );
      sendLog(`[ok] Synced project files to ${projectDir}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      sendLog(`[warn] External workspace sync failed: ${msg}`);
    }

    const mem = estimateMemoryFootprint(canvasState);
    const drcProblems = runElectricalRuleCheck(canvasState, activePins);
    const drcErrors = drcProblems.filter((p) => p.severity === 'error');
    const toolchain = await inspectToolchain();

    if (!toolchain.ready || !projectDir) {
      const reason = !toolchain.ready
        ? `Toolchain not installed or timed out: ${toolchain.missingRequired.join(', ')}`
        : 'External project workspace directory is unavailable';
      sendLog(`[miss] ${reason}`);
      const response: BuildResponse = {
        projectId: detail.id,
        compiled: false,
        toolchainAvailable: toolchain.ready,
        success: false,
        timestamp: new Date().toISOString(),
        durationMs: 0,
        command,
        logs: [`$ ${command}`, `[miss] ${reason}`],
        errors: [reason],
        flashBytes: mem.flashBytes,
        flashTotalBytes: mem.flashTotalBytes,
        flashPercent: mem.flashPercent,
        sramBytes: mem.sramBytes,
        sramTotalBytes: mem.sramTotalBytes,
        sramPercent: mem.sramPercent,
        targetBoard: TARGET_BOARD,
        sdkVersion: 'not installed on host',
        artifactPath: null,
        missingTools: toolchain.missingRequired,
      };
      sendEvent('done', response);
      res.end();
      return;
    }

    if (drcErrors.length > 0) {
      for (const e of drcErrors) sendLog(`[error] [${e.code}] ${e.message}`);
      const response: BuildResponse = {
        projectId: detail.id,
        compiled: false,
        toolchainAvailable: true,
        success: false,
        timestamp: new Date().toISOString(),
        durationMs: 0,
        command,
        logs: [`$ ${command}`, ...drcErrors.map((e) => `[error] [${e.code}] ${e.message}`)],
        errors: drcErrors.map((e) => `${e.code}: ${e.message}`),
        flashBytes: mem.flashBytes,
        flashTotalBytes: mem.flashTotalBytes,
        flashPercent: mem.flashPercent,
        sramBytes: mem.sramBytes,
        sramTotalBytes: mem.sramTotalBytes,
        sramPercent: mem.sramPercent,
        targetBoard: TARGET_BOARD,
        sdkVersion: toolchain.zephyrSdkDir ?? 'detected',
        artifactPath: null,
        missingTools: [],
      };
      sendEvent('done', response);
      res.end();
      return;
    }

    const buildResult = await runRealWestBuild(detail.id, projectDir, pristine, toolchain, boardTarget, {
      onLog: sendLog,
      signal: abortCtrl.signal,
    });
    const flashBytes = buildResult.flashBytes ?? mem.flashBytes;
    const sramBytes = buildResult.sramBytes ?? mem.sramBytes;

    const response: BuildResponse = {
      projectId: detail.id,
      compiled: buildResult.success,
      toolchainAvailable: true,
      success: buildResult.success,
      timestamp: new Date().toISOString(),
      durationMs: buildResult.durationMs,
      command,
      logs: [`$ ${command}`, ...buildResult.logs],
      errors: buildResult.errors,
      flashBytes,
      flashTotalBytes: mem.flashTotalBytes,
      flashPercent: Number(((flashBytes / mem.flashTotalBytes) * 100).toFixed(1)),
      sramBytes,
      sramTotalBytes: mem.sramTotalBytes,
      sramPercent: Number(((sramBytes / mem.sramTotalBytes) * 100).toFixed(1)),
      targetBoard: TARGET_BOARD,
      sdkVersion: toolchain.zephyrSdkDir ?? 'detected',
      artifactPath: buildResult.artifactPath,
      uf2Path: buildResult.uf2Path,
      uf2Available: Boolean(buildResult.uf2Path),
      missingTools: [],
    };
    sendEvent('done', response);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log('ERROR', 'west-build', 'Streaming build handler crashed', { projectId: detail.id, error: msg });
    sendEvent('error', { error: msg });
  } finally {
    if (!res.writableEnded) res.end();
  }
});

const preferenceSchema = z.object({
  rightPanelWidth: z.number().finite().min(260).max(620).optional(),
  bottomPanelHeight: z.number().finite().min(96).max(540).optional(),
  boardTarget: z.enum(['nrf52840dk/nrf52840', 'nice_nano@2.0.0/nrf52840']).optional(),
});

apiRouter.get('/preferences', (_req, res) => {
  const rows = db.select().from(uiPreferences).all();
  const map: Record<string, string> = {};
  for (const r of rows) map[r.key] = r.value;
  res.json({
    rightPanelWidth: Number(map.rightPanelWidth) || 332,
    bottomPanelHeight: Number(map.bottomPanelHeight) || 160,
    boardTarget: normalizeBoardTarget(map.boardTarget),
  });
});

apiRouter.put('/preferences', (req, res) => {
  const parsed = preferenceSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid preferences payload', details: parsed.error.flatten() });
    return;
  }
  const now = new Date().toISOString();
  const upsertNum = (key: string, val: number | undefined) => {
    if (val === undefined) return;
    db.insert(uiPreferences)
      .values({ key, value: String(Math.round(val)), updatedAt: now })
      .onConflictDoUpdate({
        target: uiPreferences.key,
        set: { value: String(Math.round(val)), updatedAt: now },
      })
      .run();
  };
  upsertNum('rightPanelWidth', parsed.data.rightPanelWidth);
  upsertNum('bottomPanelHeight', parsed.data.bottomPanelHeight);
  if (parsed.data.boardTarget) {
    db.insert(uiPreferences)
      .values({ key: 'boardTarget', value: parsed.data.boardTarget, updatedAt: now })
      .onConflictDoUpdate({
        target: uiPreferences.key,
        set: { value: parsed.data.boardTarget, updatedAt: now },
      })
      .run();
  }

  const rows = db.select().from(uiPreferences).all();
  const map: Record<string, string> = {};
  for (const r of rows) map[r.key] = r.value;
  res.json({
    rightPanelWidth: Number(map.rightPanelWidth) || 332,
    bottomPanelHeight: Number(map.bottomPanelHeight) || 160,
    boardTarget: normalizeBoardTarget(map.boardTarget),
  });
});

const jlinkSettingsSchema = z.object({
  runner: z.enum(['auto', 'jlink', 'nrfjprog']).optional(),
  device: z.string().trim().regex(/^[a-zA-Z0-9_-]{3,40}$/, 'Invalid target device').optional(),
  interface: z.literal('SWD').optional(),
  speedKhz: z.number().int().min(100).max(50000).optional(),
  serialNumber: z.string().trim().regex(/^\d{0,16}$/, 'Serial number must contain digits only').optional(),
  verifyAfterFlash: z.boolean().optional(),
  resetAfterFlash: z.boolean().optional(),
});

function loadJlinkSettings(): JlinkSettings {
  const row = db.select().from(uiPreferences).where(eq(uiPreferences.key, 'jlinkSettings')).get();
  if (!row) return { ...DEFAULT_JLINK_SETTINGS };
  try {
    const parsed = JSON.parse(row.value) as Partial<JlinkSettings>;
    return {
      runner: parsed.runner === 'jlink' || parsed.runner === 'nrfjprog' ? parsed.runner : 'auto',
      device:
        typeof parsed.device === 'string' && /^[a-zA-Z0-9_-]{3,40}$/.test(parsed.device)
          ? parsed.device
          : DEFAULT_JLINK_SETTINGS.device,
      interface: 'SWD',
      speedKhz:
        typeof parsed.speedKhz === 'number' && parsed.speedKhz >= 100 && parsed.speedKhz <= 50000
          ? Math.round(parsed.speedKhz)
          : DEFAULT_JLINK_SETTINGS.speedKhz,
      serialNumber:
        typeof parsed.serialNumber === 'string' && /^\d{0,16}$/.test(parsed.serialNumber)
          ? parsed.serialNumber
          : '',
      verifyAfterFlash: typeof parsed.verifyAfterFlash === 'boolean' ? parsed.verifyAfterFlash : true,
      resetAfterFlash: typeof parsed.resetAfterFlash === 'boolean' ? parsed.resetAfterFlash : true,
    };
  } catch {
    return { ...DEFAULT_JLINK_SETTINGS };
  }
}

function saveJlinkSettings(next: JlinkSettings): JlinkSettings {
  const now = new Date().toISOString();
  db.insert(uiPreferences)
    .values({ key: 'jlinkSettings', value: JSON.stringify(next), updatedAt: now })
    .onConflictDoUpdate({
      target: uiPreferences.key,
      set: { value: JSON.stringify(next), updatedAt: now },
    })
    .run();
  return next;
}

// GET /api/jlink/status
apiRouter.get('/jlink/status', async (_req, res) => {
  try {
    const settings = loadJlinkSettings();
    const status = await inspectJlinkStatus(settings);
    res.json(status);
  } catch (err) {
    log('ERROR', 'jlink', 'Failed to inspect J-Link SWD status', {
      error: err instanceof Error ? err.message : String(err),
    });
    res.status(500).json({ error: 'Failed to inspect J-Link SWD status' });
  }
});

// PUT /api/jlink/settings
apiRouter.put('/jlink/settings', async (req, res) => {
  const parsed = jlinkSettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid J-Link SWD settings', details: parsed.error.flatten() });
    return;
  }
  const current = loadJlinkSettings();
  const merged: JlinkSettings = {
    ...current,
    ...parsed.data,
    interface: 'SWD',
  };
  saveJlinkSettings(merged);
  const status = await inspectJlinkStatus(merged);
  res.json(status);
});

// POST /api/jlink/detect
apiRouter.post('/jlink/detect', async (req, res) => {
  const parsed = jlinkSettingsSchema.safeParse(req.body ?? {});
  const settings = parsed.success ? { ...loadJlinkSettings(), ...parsed.data, interface: 'SWD' as const } : loadJlinkSettings();
  try {
    const result = await detectJlinkProbes(settings);
    res.json(result);
  } catch (err) {
    log('ERROR', 'jlink', 'Probe detection failed', {
      error: err instanceof Error ? err.message : String(err),
    });
    res.status(500).json({ error: 'Failed to scan for J-Link SWD probes' });
  }
});

// POST /api/jlink/read-target
apiRouter.post('/jlink/read-target', async (req, res) => {
  const parsed = jlinkSettingsSchema.safeParse(req.body ?? {});
  const settings = parsed.success ? { ...loadJlinkSettings(), ...parsed.data, interface: 'SWD' as const } : loadJlinkSettings();
  try {
    const result = await readNrf52840Target(settings);
    res.json(result);
  } catch (err) {
    log('ERROR', 'jlink', 'Target read failed', {
      error: err instanceof Error ? err.message : String(err),
    });
    res.status(500).json({ error: 'Failed to read nRF52840 target over SWD' });
  }
});

// POST /api/projects/:id/flash-jlink
apiRouter.post('/projects/:id/flash-jlink', async (req, res) => {
  const idParsed = projectIdSchema.safeParse(req.params.id);
  if (!idParsed.success) {
    res.status(400).json({ error: 'Invalid project ID' });
    return;
  }
  const existing = db.select().from(projects).where(eq(projects.id, idParsed.data)).get();
  if (!existing) {
    res.status(404).json({ error: 'Project not found' });
    return;
  }
  const parsed = jlinkSettingsSchema.safeParse(req.body ?? {});
  const settings = parsed.success ? { ...loadJlinkSettings(), ...parsed.data, interface: 'SWD' as const } : loadJlinkSettings();
  const force = Boolean(req.body?.force);
  try {
    const result = await flashViaJlinkSwd(idParsed.data, settings, {
      projectUpdatedAt: existing.updatedAt,
      force,
    });
    res.json(result);
  } catch (err) {
    log('ERROR', 'jlink', 'Flash via J-Link SWD failed', {
      projectId: idParsed.data,
      error: err instanceof Error ? err.message : String(err),
    });
    res.status(500).json({ error: 'Failed to execute J-Link SWD flash' });
  }
});

// GET /api/workspace/status
apiRouter.get('/workspace/status', (_req, res) => {
  res.json(getWorkspaceStatus());
});

// PUT /api/workspace/settings — strictly enforces path outside application directory
apiRouter.put('/workspace/settings', (req, res) => {
  const schema = z.object({ workspaceRoot: z.string().min(1).max(512) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Workspace path is required' });
    return;
  }
  const result = saveWorkspaceRoot(parsed.data.workspaceRoot);
  if (!result.valid) {
    res.status(400).json({ error: result.error ?? 'Invalid workspace path' });
    return;
  }
  log('INFO', 'workspace', 'Updated external workspace root', { root: result.resolvedPath });
  res.json(getWorkspaceStatus());
});

// POST /api/workspace/sync-all — mirrors all DB projects (project.json, .cysch, generated code) to external workspace
apiRouter.post('/workspace/sync-all', (_req, res) => {
  const rows = db.select().from(projects).all();
  const synced: string[] = [];
  const errors: string[] = [];
  for (const row of rows) {
    const detail = loadProjectDetail(row.id);
    if (!detail) continue;
    try {
      const dir = syncProjectToExternalWorkspace(detail);
      synced.push(dir);
    } catch (err) {
      errors.push(`${row.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  // If old internal app-dir workspace/ existed, remove only once confirmed outside
  let resolvedRoot = '';
  try {
    resolvedRoot = resolveProjectDir('_probe');
  } catch {
    resolvedRoot = '';
  }
  log('INFO', 'workspace', 'Synced projects to external workspace', {
    count: synced.length,
    errors: errors.length,
    sample: resolvedRoot,
  });
  res.json({
    syncedCount: synced.length,
    syncedDirs: synced,
    errors,
    status: getWorkspaceStatus(),
  });
});

apiRouter.get('/health', (_req, res) => {
  res.json({ ok: true, database: 'sqlite-drizzle', targetBoard: TARGET_BOARD, authProtected: Boolean(process.env.STUDIO_ACCESS_TOKEN?.trim()) });
});

// Scoped API error handler so unexpected errors always return traceable JSON
apiRouter.use((err: unknown, req: import('express').Request, res: import('express').Response, next: import('express').NextFunction) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  const reqId = (res.locals as { requestId?: string }).requestId;
  log('ERROR', 'api', 'Unhandled API route error', {
    reqId,
    method: req.method,
    path: req.originalUrl,
    error: err instanceof Error ? err.message : String(err),
  });
  res.status(500).json({ error: 'Unexpected server error', requestId: reqId });
});
