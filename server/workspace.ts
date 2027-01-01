import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { db } from './db';
import { uiPreferences } from './schema';
import type {
  ProjectDetail,
  WorkspaceProjectEntry,
  WorkspaceStatusResponse,
} from '../src/types/schematic';

export const WORKSPACE_FOLDER_NAME = 'zephyr_creator_studio_workspace';
const PREF_KEY = 'workspaceRoot';

export function getAppRoot(): string {
  const cwd = path.resolve(process.cwd());
  try {
    return fs.realpathSync(cwd);
  } catch {
    return cwd;
  }
}

export function getDefaultWorkspaceRoot(): string {
  // On Windows, prefer USERPROFILE (e.g. C:\Users\<User>\zephyr_creator_studio_workspace)
  // On macOS / Linux, use os.homedir() (e.g. /Users/<User>/zephyr_creator_studio_workspace or /home/<User>/zephyr_creator_studio_workspace)
  const baseHome =
    process.platform === 'win32'
      ? process.env.USERPROFILE || os.homedir()
      : os.homedir();
  const candidate = path.resolve(baseHome, WORKSPACE_FOLDER_NAME);

  // Safety net: if HOME somehow sits inside the app directory, fall back to the parent directory of the app folder
  if (isPathInsideDir(candidate, getAppRoot())) {
    return path.resolve(path.dirname(getAppRoot()), WORKSPACE_FOLDER_NAME);
  }
  return candidate;
}

function normalizeForCompare(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function resolveNearestExistingRealPath(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  const missingSegments: string[] = [];
  let current = resolved;

  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) break;
    missingSegments.unshift(path.basename(current));
    current = parent;
  }

  let realBase = current;
  try {
    if (fs.existsSync(current)) {
      realBase = fs.realpathSync(current);
    }
  } catch {
    realBase = current;
  }

  return missingSegments.length > 0 ? path.join(realBase, ...missingSegments) : realBase;
}

export function isPathInsideDir(candidatePath: string, parentDir: string): boolean {
  const normCandidate = normalizeForCompare(resolveNearestExistingRealPath(candidatePath));
  const normParent = normalizeForCompare(resolveNearestExistingRealPath(parentDir));
  return normCandidate === normParent || normCandidate.startsWith(normParent + path.sep);
}

export interface WorkspaceValidationResult {
  valid: boolean;
  resolvedPath: string;
  error: string | null;
}

export function validateWorkspaceRoot(candidate: string): WorkspaceValidationResult {
  const trimmed = candidate.trim();
  if (!trimmed) {
    return { valid: false, resolvedPath: '', error: 'Workspace path cannot be empty.' };
  }
  if (trimmed.includes('\0')) {
    return { valid: false, resolvedPath: '', error: 'Workspace path contains invalid characters.' };
  }
  // Reject relative paths so projects always live at an explicit location outside the app folder
  if (!path.isAbsolute(trimmed)) {
    return {
      valid: false,
      resolvedPath: '',
      error: `Workspace path must be an absolute path (e.g. ${getDefaultWorkspaceRoot()}).`,
    };
  }

  const appRoot = getAppRoot();
  const resolved = resolveNearestExistingRealPath(trimmed);

  if (isPathInsideDir(resolved, appRoot)) {
    return {
      valid: false,
      resolvedPath: resolved,
      error: `Workspace directory must be located OUTSIDE the application folder (${appRoot}).`,
    };
  }

  return { valid: true, resolvedPath: resolved, error: null };
}

function getStoredWorkspacePreference(): string | null {
  try {
    const row = db.select().from(uiPreferences).where(eq(uiPreferences.key, PREF_KEY)).get();
    return row?.value?.trim() || null;
  } catch {
    return null;
  }
}

export function getWorkspaceRoot(): string {
  // Precedence: DB user setting (if valid & outside app dir) -> env ZEPHYR_WORKSPACE_ROOT -> OS home default
  const candidates = [
    getStoredWorkspacePreference(),
    process.env.ZEPHYR_WORKSPACE_ROOT?.trim() || null,
    getDefaultWorkspaceRoot(),
  ];

  for (const c of candidates) {
    if (!c) continue;
    const check = validateWorkspaceRoot(c);
    if (check.valid) return check.resolvedPath;
  }

  return getDefaultWorkspaceRoot();
}

export function saveWorkspaceRoot(candidate: string): WorkspaceValidationResult {
  const check = validateWorkspaceRoot(candidate);
  if (!check.valid) return check;

  // Ensure the external workspace folder can be created and written to
  try {
    fs.mkdirSync(check.resolvedPath, { recursive: true });
    fs.accessSync(check.resolvedPath, fs.constants.W_OK);
  } catch (err) {
    return {
      valid: false,
      resolvedPath: check.resolvedPath,
      error: `Cannot create or write to workspace directory: ${
        err instanceof Error ? err.message : String(err)
      }`,
    };
  }

  const now = new Date().toISOString();
  db.insert(uiPreferences)
    .values({ key: PREF_KEY, value: check.resolvedPath, updatedAt: now })
    .onConflictDoUpdate({
      target: uiPreferences.key,
      set: { value: check.resolvedPath, updatedAt: now },
    })
    .run();

  return check;
}

export function resolveProjectDir(projectId: string): string {
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(projectId)) {
    throw new Error('Invalid project ID');
  }
  const root = getWorkspaceRoot();
  const appRoot = getAppRoot();
  const projDir = path.resolve(root, projectId);
  if (!projDir.startsWith(root + path.sep)) {
    throw new Error('Invalid workspace project path');
  }
  if (isPathInsideDir(projDir, appRoot)) {
    throw new Error(`Refusing to write project inside application directory (${appRoot}).`);
  }
  return projDir;
}

export function deleteProjectDirFromWorkspace(projectId: string): { deleted: boolean; path: string | null } {
  const projDir = resolveProjectDir(projectId);
  const root = getWorkspaceRoot();
  const appRoot = getAppRoot();
  if (!projDir.startsWith(root + path.sep) || isPathInsideDir(projDir, appRoot)) {
    throw new Error('Refusing to delete path outside external workspace.');
  }
  if (!fs.existsSync(projDir)) {
    return { deleted: false, path: null };
  }
  fs.rmSync(projDir, { recursive: true, force: true });
  return { deleted: true, path: projDir };
}

export function writeProjectBundleToWorkspace(
  detail: ProjectDetail,
  generatedFiles: { path: string; content: string }[]
): string {
  const projDir = resolveProjectDir(detail.id);
  fs.mkdirSync(projDir, { recursive: true });

  // 1. Write project metadata (project.json)
  const projectManifest = {
    schemaVersion: 1,
    id: detail.id,
    name: detail.name,
    description: detail.description,
    targetBoard: detail.targetBoard,
    schematicFilename: detail.schematic.filename,
    pinMappings: detail.pinMappings.map((p) => ({
      gpioPin: p.gpioPin,
      alias: p.alias,
      peripheralNodeId: p.peripheralNodeId,
      zephyrNodeLabel: p.zephyrNodeLabel,
    })),
    createdAt: detail.createdAt,
    updatedAt: detail.updatedAt,
    syncedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(projDir, 'project.json'), JSON.stringify(projectManifest, null, 2), 'utf-8');

  // 2. Write schematic canvas JSON file (e.g. main.cysch) safely confined inside projDir
  const safeSchematicName = path.basename(detail.schematic.filename || 'main.cysch');
  const schPath = path.resolve(projDir, safeSchematicName);
  if (!schPath.startsWith(projDir + path.sep)) {
    throw new Error(`Unsafe schematic filename: ${detail.schematic.filename}`);
  }
  fs.writeFileSync(schPath, JSON.stringify(detail.schematic.canvasState, null, 2), 'utf-8');

  // 3. Write generated Zephyr firmware files (src/main.cpp, boards/*.overlay, prj.conf, CMakeLists.txt, west.yml, etc.)
  for (const file of generatedFiles) {
    const resolved = path.resolve(projDir, file.path);
    if (!resolved.startsWith(projDir + path.sep)) {
      throw new Error(`Unsafe generated file path: ${file.path}`);
    }
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fs.writeFileSync(resolved, file.content, 'utf-8');
  }

  return projDir;
}

export function getWorkspaceStatus(): WorkspaceStatusResponse {
  const appRoot = getAppRoot();
  const defaultRoot = getDefaultWorkspaceRoot();
  const root = getWorkspaceRoot();
  const outsideAppDir = !isPathInsideDir(root, appRoot);
  const exists = fs.existsSync(root);

  let writable = false;
  if (exists) {
    try {
      fs.accessSync(root, fs.constants.W_OK);
      writable = true;
    } catch {
      writable = false;
    }
  } else {
    // Check if nearest existing parent is writable so folder can be created on first save
    try {
      const parent = resolveNearestExistingRealPath(path.dirname(root));
      fs.accessSync(parent, fs.constants.W_OK);
      writable = true;
    } catch {
      writable = false;
    }
  }

  const projects: WorkspaceProjectEntry[] = [];
  if (exists) {
    try {
      const entries = fs.readdirSync(root, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const projPath = path.join(root, entry.name);
        const hexPath = path.join(projPath, 'build', 'zephyr', 'zephyr.hex');
        const elfPath = path.join(projPath, 'build', 'zephyr', 'zephyr.elf');
        const uf2PathCandidate = path.join(projPath, 'build', 'zephyr', 'zephyr.uf2');
        const firmwarePath = fs.existsSync(hexPath)
          ? hexPath
          : fs.existsSync(elfPath)
          ? elfPath
          : null;
        const uf2Path = fs.existsSync(uf2PathCandidate) ? uf2PathCandidate : null;

        projects.push({
          id: entry.name,
          path: projPath,
          hasProjectFile: fs.existsSync(path.join(projPath, 'project.json')),
          hasGeneratedCode: fs.existsSync(path.join(projPath, 'src', 'main.cpp')),
          hasBuildDir: fs.existsSync(path.join(projPath, 'build')),
          hasFirmwareArtifact: firmwarePath !== null,
          firmwarePath,
          uf2Available: uf2Path !== null,
          uf2Path,
        });
      }
      projects.sort((a, b) => a.id.localeCompare(b.id));
    } catch {
      // ignore directory read errors cleanly
    }
  }

  const legacyInsideAppPath = path.join(appRoot, 'workspace');
  return {
    root,
    defaultRoot,
    appRoot,
    outsideAppDir,
    exists,
    writable,
    legacyInsideAppExists: fs.existsSync(legacyInsideAppPath),
    legacyInsideAppPath,
    platform: process.platform,
    projects,
  };
}
