/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { TopBar } from './components/TopBar';
import { SchematicCanvas } from './components/SchematicCanvas';
import { PinPlannerSidebar, type RightSidebarTab } from './components/PinPlannerSidebar';
import { BottomPanel } from './components/BottomPanel';
import { PinPlannerFullView } from './components/PinPlannerFullView';
import { CodeView } from './components/CodeView';
import {
  ExportModal,
  FlashModal,
  ProjectsModal,
  SettingsModal,
} from './components/ProjectModals';
import { runElectricalRuleCheck } from './utils/erc';
import type { PresetExampleMeta } from './data/examples';
import type {
  BottomTab,
  BuildResponse,
  CanvasState,
  GenerateCodeResponse,
  JlinkFlashResponse,
  JlinkSettings,
  JlinkStatusResponse,
  PinMappingRecord,
  ProjectDetail,
  ProjectSummary,
  ToolchainStatusResponse,
  WorkspaceStatusResponse,
  WorkspaceTab,
} from './types/schematic';

export default function App() {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [examples, setExamples] = useState<PresetExampleMeta[]>([]);
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [canvasState, setCanvasState] = useState<CanvasState | null>(null);
  const [pinMappings, setPinMappings] = useState<PinMappingRecord[]>([]);
  const [toolchain, setToolchain] = useState<ToolchainStatusResponse | null>(null);
  const [jlinkStatus, setJlinkStatus] = useState<JlinkStatusResponse | null>(null);
  const [workspaceStatus, setWorkspaceStatus] = useState<WorkspaceStatusResponse | null>(null);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('design');
  const [rightSidebarTab, setRightSidebarTab] = useState<RightSidebarTab>('pin-planner');
  const [rightSidebarCollapsed, setRightSidebarCollapsed] = useState(false);
  const [bottomTab, setBottomTab] = useState<BottomTab>('terminal');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [highlightedNodeId, setHighlightedNodeId] = useState<string | null>(null);

  const [showGrid, setShowGrid] = useState(true);
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [rightPanelWidth, setRightPanelWidth] = useState<number>(332);
  const [bottomPanelHeight, setBottomPanelHeight] = useState<number>(160);
  const [boardTarget, setBoardTarget] = useState<'nrf52840dk/nrf52840' | 'nice_nano@2.0.0/nrf52840'>(
    'nrf52840dk/nrf52840'
  );
  const [isCodeStale, setIsCodeStale] = useState(false);
  const [pendingExample, setPendingExample] = useState<PresetExampleMeta | null>(null);
  const [newExampleProjectName, setNewExampleProjectName] = useState('');
  const [exampleNameError, setExampleNameError] = useState<string | null>(null);

  const prefSaveTimerRef = useRef<number | null>(null);
  const historyPastRef = useRef<CanvasState[]>([]);
  const historyFutureRef = useRef<CanvasState[]>([]);
  const pendingSaveRef = useRef<{
    projId: string;
    payload: { canvasState?: CanvasState; pinMappings?: PinMappingRecord[] };
  } | null>(null);

  const schedulePersistPrefs = useCallback(
    (patch: {
      rightPanelWidth?: number;
      bottomPanelHeight?: number;
      boardTarget?: 'nrf52840dk/nrf52840' | 'nice_nano@2.0.0/nrf52840';
    }) => {
      if (prefSaveTimerRef.current) window.clearTimeout(prefSaveTimerRef.current);
      prefSaveTimerRef.current = window.setTimeout(() => {
        void fetch('/api/preferences', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        }).catch(() => {});
      }, 250);
    },
    []
  );

  const handleChangeRightWidth = useCallback(
    (nextWidth: number) => {
      setRightPanelWidth(nextWidth);
      schedulePersistPrefs({ rightPanelWidth: nextWidth });
    },
    [schedulePersistPrefs]
  );

  const handleChangeBottomHeight = useCallback(
    (nextHeight: number) => {
      setBottomPanelHeight(nextHeight);
      schedulePersistPrefs({ bottomPanelHeight: nextHeight });
    },
    [schedulePersistPrefs]
  );

  const [terminalLogs, setTerminalLogs] = useState<string[]>([
    'Target: nRF52840 ProMicro | Inspecting host Zephyr toolchain…',
  ]);
  const [outputSummary, setOutputSummary] = useState<string[]>([]);
  const [generatedCode, setGeneratedCode] = useState<GenerateCodeResponse | null>(null);
  const [lastBuild, setLastBuild] = useState<BuildResponse | null>(null);
  const [buildCancelled, setBuildCancelled] = useState(false);

  const [flashBytes, setFlashBytes] = useState(0);
  const [flashPercent, setFlashPercent] = useState(0);
  const [sramBytes, setSramBytes] = useState(0);
  const [sramPercent, setSramPercent] = useState(0);
  const [statusMessage, setStatusMessage] = useState('Initializing workspace…');

  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isBuilding, setIsBuilding] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [isLoadingExample, setIsLoadingExample] = useState(false);

  const [projectsModalOpen, setProjectsModalOpen] = useState(false);
  const [flashModalOpen, setFlashModalOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);

  const saveTimerRef = useRef<number | null>(null);

  const refreshToolchain = useCallback(async (force = false) => {
    try {
      const res = await fetch(force ? '/api/toolchain/status?refresh=1' : '/api/toolchain/status');
      if (!res.ok) return null;
      const data = (await res.json()) as ToolchainStatusResponse;
      setToolchain(data);
      const summaryLines = [
        `Target: nRF52840 ProMicro | Host: ${data.platform} | Toolchain: ${
          data.ready ? 'READY (west build enabled)' : 'NOT INSTALLED (preflight & codegen mode)'
        }`,
        ...data.tools
          .filter((t) => t.required)
          .map((t) =>
            t.found
              ? `[ok]   ${t.name.padEnd(22)} ${t.version || t.path}`
              : `[miss] ${t.name.padEnd(22)} not found — run scripts/setup-zephyr.${data.platform.startsWith('win') ? 'ps1' : 'sh'}`
          ),
        data.zephyrBase
          ? `[ok]   ZEPHYR_BASE            ${data.zephyrBase}`
          : `[miss] ZEPHYR_BASE            not configured`,
      ];
      setTerminalLogs(summaryLines);
      return data;
    } catch {
      return null;
    }
  }, []);

  const refreshJlink = useCallback(async () => {
    try {
      const res = await fetch('/api/jlink/status');
      if (!res.ok) return null;
      const data = (await res.json()) as JlinkStatusResponse;
      setJlinkStatus(data);
      return data;
    } catch {
      return null;
    }
  }, []);

  const saveJlinkSettings = useCallback(async (patch: Partial<JlinkSettings>) => {
    const res = await fetch('/api/jlink/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    if (!res.ok) {
      setStatusMessage('Failed to save J-Link SWD settings');
      return;
    }
    const data = (await res.json()) as JlinkStatusResponse;
    setJlinkStatus(data);
    setStatusMessage(`J-Link SWD saved (${data.settings.device} @ ${data.settings.speedKhz} kHz)`);
  }, []);

  const handleFlashComplete = useCallback((res: JlinkFlashResponse) => {
    const lines = res.logs.length > 0 ? res.logs : [`[jlink] ${res.message}`];
    setTerminalLogs((prev) => [...prev, ...lines]);
    setBottomTab('terminal');
    setStatusMessage(
      res.flashed
        ? `Flashed nRF52840 ProMicro via J-Link SWD (${(res.durationMs / 1000).toFixed(2)}s)`
        : res.message
    );
  }, []);

  const refreshWorkspace = useCallback(async () => {
    try {
      const res = await fetch('/api/workspace/status');
      if (!res.ok) return null;
      const data = (await res.json()) as WorkspaceStatusResponse;
      setWorkspaceStatus(data);
      return data;
    } catch {
      return null;
    }
  }, []);

  const saveWorkspaceRoot = useCallback(
    async (nextRoot: string): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await fetch('/api/workspace/settings', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ workspaceRoot: nextRoot }),
        });
        const data = (await res.json()) as WorkspaceStatusResponse & { error?: string };
        if (!res.ok) {
          return { ok: false, error: data.error ?? 'Invalid workspace path.' };
        }
        setWorkspaceStatus(data);
        setStatusMessage(`Workspace set outside app: ${data.root}`);
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Network error updating workspace path.',
        };
      }
    },
    []
  );

  const syncAllWorkspace = useCallback(async () => {
    const res = await fetch('/api/workspace/sync-all', { method: 'POST' });
    if (!res.ok) {
      setStatusMessage('Failed to sync projects to external workspace');
      return;
    }
    const data = (await res.json()) as {
      syncedCount: number;
      status: WorkspaceStatusResponse;
    };
    setWorkspaceStatus(data.status);
    setStatusMessage(`Synced ${data.syncedCount} project(s) to ${data.status.root}`);
  }, []);

  const fetchProjectsList = useCallback(async () => {
    const res = await fetch('/api/projects');
    if (!res.ok) throw new Error('Failed to load projects');
    const data = (await res.json()) as { projects: ProjectSummary[] };
    setProjects(data.projects);
    return data.projects;
  }, []);

  const loadProject = useCallback(async (id: string) => {
    const res = await fetch(`/api/projects/${encodeURIComponent(id)}`);
    if (!res.ok) throw new Error('Failed to load project');
    const detail = (await res.json()) as ProjectDetail;
    setProject(detail);
    setCanvasState(detail.schematic.canvasState);
    historyPastRef.current = [];
    historyFutureRef.current = [];
    setPinMappings(detail.pinMappings);
    setSelectedNodeId(detail.schematic.canvasState.nodes[0]?.id ?? null);
    setGeneratedCode(null);
    setLastBuild(null);
    setBuildCancelled(false);
    setIsCodeStale(false);

    // Sync real memory estimate immediately from generator
    const genRes = await fetch(`/api/projects/${encodeURIComponent(id)}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        canvasState: detail.schematic.canvasState,
        pinMappings: detail.pinMappings,
      }),
    });
    if (genRes.ok) {
      const gen = (await genRes.json()) as GenerateCodeResponse;
      setGeneratedCode(gen);
      setFlashBytes(gen.summary.flashEstimateBytes);
      setFlashPercent(gen.summary.flashPercent);
      setSramBytes(gen.summary.sramEstimateBytes);
      setSramPercent(gen.summary.sramPercent);
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const [list, tc, prefRes, exRes] = await Promise.all([
          fetchProjectsList(),
          refreshToolchain(),
          fetch('/api/preferences').catch(() => null),
          fetch('/api/examples').catch(() => null),
          refreshJlink(),
          refreshWorkspace(),
        ]);
        if (exRes?.ok) {
          const exData = (await exRes.json()) as { examples?: PresetExampleMeta[] };
          if (Array.isArray(exData.examples)) setExamples(exData.examples);
        }
        if (prefRes?.ok) {
          const prefs = (await prefRes.json()) as {
            rightPanelWidth?: number;
            bottomPanelHeight?: number;
            boardTarget?: 'nrf52840dk/nrf52840' | 'nice_nano@2.0.0/nrf52840';
          };
          if (prefs.rightPanelWidth) setRightPanelWidth(prefs.rightPanelWidth);
          if (prefs.bottomPanelHeight) setBottomPanelHeight(prefs.bottomPanelHeight);
          if (prefs.boardTarget === 'nice_nano@2.0.0/nrf52840' || prefs.boardTarget === 'nrf52840dk/nrf52840') {
            setBoardTarget(prefs.boardTarget);
          }
        }
        if (list.length > 0) {
          const preferred = list.find((p) => p.id === 'zephyr-pro-micro-app') ?? list[0];
          await loadProject(preferred.id);
        }
        setStatusMessage(
          tc?.ready
            ? 'Ready — local west toolchain detected'
            : 'Ready — Codegen active (export ZIP or install Zephyr locally to compile)'
        );
      } catch (err) {
        setStatusMessage(err instanceof Error ? err.message : 'Unable to reach backend API');
      } finally {
        setIsLoading(false);
      }
    })();
  }, [fetchProjectsList, loadProject, refreshToolchain, refreshJlink, refreshWorkspace]);

  const persistProject = useCallback(
    async (
      projId: string,
      payload: { canvasState?: CanvasState; pinMappings?: PinMappingRecord[] }
    ) => {
      setIsSaving(true);
      try {
        const res = await fetch(`/api/projects/${encodeURIComponent(projId)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            canvasState: payload.canvasState,
            pinMappings: payload.pinMappings?.map((p) => ({
              gpioPin: p.gpioPin,
              alias: p.alias,
              peripheralNodeId: p.peripheralNodeId,
              zephyrNodeLabel: p.zephyrNodeLabel,
            })),
          }),
        });
        if (!res.ok) {
          setStatusMessage('Save failed — check server logs');
        }
      } catch {
        setStatusMessage('Network error while saving schematic');
      } finally {
        setIsSaving(false);
      }
    },
    []
  );

  const schedulePersist = useCallback(
    (projId: string, payload: { canvasState?: CanvasState; pinMappings?: PinMappingRecord[] }) => {
      pendingSaveRef.current = { projId, payload };
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        pendingSaveRef.current = null;
        void persistProject(projId, payload);
      }, 300);
    },
    [persistProject]
  );

  const flushSave = useCallback(async () => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = pendingSaveRef.current;
    if (pending) {
      pendingSaveRef.current = null;
      await persistProject(pending.projId, pending.payload);
    }
  }, [persistProject]);

  const handleChangeCanvas = useCallback(
    (next: CanvasState, persist = false) => {
      setCanvasState((prev) => {
        if (persist && prev) {
          const contentChanged =
            prev.nodes.length !== next.nodes.length ||
            prev.edges.length !== next.edges.length ||
            prev.nodes !== next.nodes ||
            prev.edges !== next.edges;
          if (contentChanged) {
            historyPastRef.current = [...historyPastRef.current.slice(-39), prev];
            historyFutureRef.current = [];
            setIsCodeStale(true);
          }
        }
        return next;
      });
      if (persist && project) {
        schedulePersist(project.id, { canvasState: next });
      }
    },
    [project, schedulePersist]
  );

  const handleUndo = useCallback(() => {
    if (!canvasState || !project) return;
    const prev = historyPastRef.current.pop();
    if (!prev) return;
    historyFutureRef.current = [...historyFutureRef.current.slice(-39), canvasState];
    setCanvasState(prev);
    setIsCodeStale(true);
    schedulePersist(project.id, { canvasState: prev });
    setStatusMessage('Undo canvas edit');
  }, [canvasState, project, schedulePersist]);

  const handleRedo = useCallback(() => {
    if (!canvasState || !project) return;
    const next = historyFutureRef.current.pop();
    if (!next) return;
    historyPastRef.current = [...historyPastRef.current.slice(-39), canvasState];
    setCanvasState(next);
    setIsCodeStale(true);
    schedulePersist(project.id, { canvasState: next });
    setStatusMessage('Redo canvas edit');
  }, [canvasState, project, schedulePersist]);

  // Cascade delete node + attached wires + orphaned pinMappings cleanly
  const handleDeleteNode = useCallback(
    (nodeId: string) => {
      if (!canvasState || !project) return;
      const target = canvasState.nodes.find((n) => n.id === nodeId);
      if (!target) return;

      const nextNodes = canvasState.nodes.filter((n) => n.id !== nodeId);
      const nextEdges = canvasState.edges.filter((e) => e.source !== nodeId && e.target !== nodeId);
      const nextPins = pinMappings.filter(
        (pm) => pm.peripheralNodeId !== nodeId && pm.alias !== target.instanceName
      );
      const nextCanvas = { ...canvasState, nodes: nextNodes, edges: nextEdges };

      historyPastRef.current = [...historyPastRef.current.slice(-39), canvasState];
      historyFutureRef.current = [];
      setCanvasState(nextCanvas);
      setPinMappings(nextPins);
      setSelectedNodeId(null);
      setIsCodeStale(true);
      setStatusMessage(`Removed ${target.instanceName} and linked wires`);
      schedulePersist(project.id, { canvasState: nextCanvas, pinMappings: nextPins });
    },
    [canvasState, project, pinMappings, schedulePersist]
  );

  const handleUpdateNodeProperty = useCallback(
    (
      nodeId: string,
      updates: {
        instanceName?: string;
        subtitle?: string;
        gpioPin?: string;
        properties?: Record<string, string | number | boolean>;
      }
    ) => {
      if (!canvasState || !project) return;
      const nextNodes = canvasState.nodes.map((n) => {
        if (n.id !== nodeId) return n;
        const mergedProps = updates.properties ? { ...n.properties, ...updates.properties } : n.properties;
        return {
          ...n,
          instanceName: updates.instanceName ?? n.instanceName,
          subtitle: updates.subtitle ?? (n.type === 'pin' ? n.subtitle : updates.instanceName ?? n.subtitle),
          gpioPin: updates.gpioPin ?? n.gpioPin,
          properties: mergedProps,
        };
      });
      const nextCanvas = { ...canvasState, nodes: nextNodes };
      setCanvasState(nextCanvas);

      const prevNode = canvasState.nodes.find((n) => n.id === nodeId);
      const updatedNode = nextNodes.find((n) => n.id === nodeId);
      let nextPins = pinMappings;
      if (updatedNode?.type === 'pin' && updatedNode.gpioPin) {
        nextPins = pinMappings.map((pm) =>
          pm.peripheralNodeId === nodeId || (prevNode && pm.alias === prevNode.instanceName)
            ? { ...pm, gpioPin: updatedNode.gpioPin!, alias: updatedNode.instanceName }
            : pm
        );
        setPinMappings(nextPins);
      } else if (updatedNode && updates.properties) {
        // Sync Pin Planner live when user changes a peripheral's real GPIO/TX/RX/SDA/SCL pin in Properties
        if (typeof updates.properties.gpioPin === 'string') {
          const targetPin = updates.properties.gpioPin;
          const idx = nextPins.findIndex(
            (pm) =>
              pm.peripheralNodeId === nodeId &&
              (updatedNode.type === 'adc' || updatedNode.type === 'battery_mon'
                ? /adc|saadc|bat/i.test(pm.alias)
                : true)
          );
          if (idx >= 0) {
            nextPins = nextPins.map((pm, i) => (i === idx ? { ...pm, gpioPin: targetPin } : pm));
            setPinMappings(nextPins);
          }
        }
        const pinAliasRules: Array<{ prop: string; pattern: RegExp }> = [
          { prop: 'txPin', pattern: /tx/i },
          { prop: 'rxPin', pattern: /rx/i },
          { prop: 'sdaPin', pattern: /sda/i },
          { prop: 'sclPin', pattern: /scl/i },
          { prop: 'sckPin', pattern: /sck/i },
          { prop: 'mosiPin', pattern: /mosi/i },
          { prop: 'misoPin', pattern: /miso/i },
          { prop: 'csPin', pattern: /cs/i },
          { prop: 'pinA', pattern: /pin_?a|phase_?a/i },
          { prop: 'pinB', pattern: /pin_?b|phase_?b/i },
          { prop: 'clkPin', pattern: /clk/i },
          { prop: 'dinPin', pattern: /din/i },
          { prop: 'lrckPin', pattern: /lrck/i },
          { prop: 'sdoutPin', pattern: /sdout/i },
        ];
        let changed = false;
        for (const rule of pinAliasRules) {
          const val = updates.properties[rule.prop];
          if (typeof val === 'string') {
            nextPins = nextPins.map((pm) =>
              pm.peripheralNodeId === nodeId && rule.pattern.test(pm.alias)
                ? { ...pm, gpioPin: val }
                : pm
            );
            changed = true;
          }
        }
        if (changed) setPinMappings(nextPins);
      }

      setIsCodeStale(true);
      schedulePersist(project.id, { canvasState: nextCanvas, pinMappings: nextPins });
    },
    [canvasState, project, pinMappings, schedulePersist]
  );

  const handleChangePinMappings = useCallback(
    (nextPins: PinMappingRecord[]) => {
      setPinMappings(nextPins);
      setIsCodeStale(true);
      let nextCanvas = canvasState;
      if (canvasState) {
        const pinByNode = new Map<string, PinMappingRecord[]>();
        for (const pm of nextPins) {
          const list = pinByNode.get(pm.peripheralNodeId) ?? [];
          list.push(pm);
          pinByNode.set(pm.peripheralNodeId, list);
        }
        const nextNodes = canvasState.nodes.map((n) => {
          const mapped = pinByNode.get(n.id);
          if (!mapped || mapped.length === 0) return n;
          if (n.type === 'pin') {
            const m = mapped[0];
            return {
              ...n,
              gpioPin: m.gpioPin,
              subtitle: `${m.gpioPin} / ${m.boardLabel ?? m.gpioPin}`,
              properties: { ...n.properties, gpioPin: m.gpioPin },
            };
          }
          const nextProps = { ...n.properties };
          const propRules: Array<{ prop: string; pattern: RegExp }> = [
            { prop: 'txPin', pattern: /tx/i },
            { prop: 'rxPin', pattern: /rx/i },
            { prop: 'sdaPin', pattern: /sda/i },
            { prop: 'sclPin', pattern: /scl/i },
            { prop: 'sckPin', pattern: /sck/i },
            { prop: 'mosiPin', pattern: /mosi/i },
            { prop: 'misoPin', pattern: /miso/i },
            { prop: 'csPin', pattern: /cs/i },
            { prop: 'pinA', pattern: /pin_?a|phase_?a/i },
            { prop: 'pinB', pattern: /pin_?b|phase_?b/i },
            { prop: 'clkPin', pattern: /clk/i },
            { prop: 'dinPin', pattern: /din/i },
            { prop: 'lrckPin', pattern: /lrck/i },
            { prop: 'sdoutPin', pattern: /sdout/i },
          ];
          let updated = false;
          for (const rule of propRules) {
            if (rule.prop in nextProps) {
              const hit = mapped.find((m) => rule.pattern.test(m.alias));
              if (hit && nextProps[rule.prop] !== hit.gpioPin) {
                nextProps[rule.prop] = hit.gpioPin;
                updated = true;
              }
            }
          }
          if (!updated && 'gpioPin' in nextProps && mapped[0].gpioPin !== nextProps.gpioPin) {
            nextProps.gpioPin = mapped[0].gpioPin;
            updated = true;
          }
          return updated ? { ...n, properties: nextProps } : n;
        });
        nextCanvas = { ...canvasState, nodes: nextNodes };
        setCanvasState(nextCanvas);
      }
      if (project) {
        schedulePersist(project.id, {
          ...(nextCanvas ? { canvasState: nextCanvas } : {}),
          pinMappings: nextPins,
        });
      }
    },
    [canvasState, project, schedulePersist]
  );

  const handleGenerateCode = useCallback(
    async (switchToCodeTab = true) => {
      if (!project || !canvasState) return;
      setIsGenerating(true);
      setStatusMessage('Synthesizing 1:1 Zephyr C++17, DeviceTree, and Kconfig…');
      try {
        const res = await fetch(`/api/projects/${encodeURIComponent(project.id)}/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ canvasState, pinMappings }),
        });
        if (!res.ok) throw new Error('Code generation failed');
        const data = (await res.json()) as GenerateCodeResponse;
        setGeneratedCode(data);
        setIsCodeStale(false);
        setFlashBytes(data.summary.flashEstimateBytes);
        setFlashPercent(data.summary.flashPercent);
        setSramBytes(data.summary.sramEstimateBytes);
        setSramPercent(data.summary.sramPercent);
        setOutputSummary([
          `Synthesized ${data.files.length} files at ${new Date(data.generatedAt).toLocaleTimeString()}`,
          ...data.files.map((f) => `  [OK] ${f.path} — ${f.description}`),
          `Active Kconfig flags: ${data.kconfigFlags.length} | Blocks: ${data.summary.peripherals} | Pins: ${data.summary.activePins} | Nets: ${data.summary.wires}`,
        ]);
        setStatusMessage(`Generated ${data.files.length} Zephyr files from current schematic`);
        if (switchToCodeTab) setActiveTab('code');
      } catch (err) {
        setStatusMessage(err instanceof Error ? err.message : 'Generation error');
      } finally {
        setIsGenerating(false);
      }
    },
    [project, canvasState, pinMappings]
  );

  const buildAbortRef = useRef<AbortController | null>(null);

  const handleCancelBuild = useCallback(async () => {
    buildAbortRef.current?.abort();
    buildAbortRef.current = null;
    if (!project) return;
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(project.id)}/build/cancel`, {
        method: 'POST',
      });
      const data = (await res.json().catch(() => ({}))) as { cancelled?: boolean; message?: string };
      setTerminalLogs((prev) => [
        ...prev,
        `[miss] ${data.message || (data.cancelled ? 'Build cancelled by user.' : 'No active build to cancel.')}`,
      ]);
      if (data.cancelled) setBuildCancelled(true);
      setStatusMessage(data.cancelled ? 'Build cancelled' : 'No active build running');
    } catch {
      setStatusMessage('Failed to send build cancel request');
    } finally {
      setIsBuilding(false);
    }
  }, [project]);

  const handleBuild = useCallback(
    async (alsoGenerate = false, clean = false) => {
      if (!project || !canvasState) return;
      buildAbortRef.current?.abort();
      const ctrl = new AbortController();
      buildAbortRef.current = ctrl;
      setIsBuilding(true);
      setBuildCancelled(false);
      setLastBuild(null);
      setBottomTab('terminal');
      setStatusMessage(clean ? 'Running pristine west build…' : 'Running preflight & west build…');
      setTerminalLogs([clean ? '[info] Starting pristine west build stream…' : '[info] Starting west build stream…']);

      const applyBuildData = (data: BuildResponse) => {
        setBuildCancelled(false);
        setLastBuild(data);
        setTerminalLogs(data.logs);
        setFlashBytes(data.flashBytes);
        setFlashPercent(data.flashPercent);
        setSramBytes(data.sramBytes);
        setSramPercent(data.sramPercent);

        if (!data.toolchainAvailable) {
          setStatusMessage('Toolchain missing on host — export ZIP & run setup-zephyr script locally');
        } else if (data.compiled) {
          setStatusMessage(`west build succeeded (${(data.durationMs / 1000).toFixed(2)}s)`);
        } else {
          setStatusMessage('west build failed — inspect Terminal logs');
        }
      };

      try {
        if (alsoGenerate && (isCodeStale || !generatedCode)) {
          await handleGenerateCode(false);
        }

        const streamRes = await fetch(`/api/projects/${encodeURIComponent(project.id)}/build/stream`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ canvasState, pinMappings, clean, boardTarget }),
          signal: ctrl.signal,
        });

        const contentType = streamRes.headers.get('content-type') ?? '';
        if (streamRes.ok && streamRes.body && contentType.includes('text/event-stream')) {
          const reader = streamRes.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          let receivedDone = false;

          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const blocks = buffer.split('\n\n');
            buffer = blocks.pop() ?? '';

            for (const block of blocks) {
              const lines = block.split('\n');
              let eventName = 'message';
              let dataStr = '';
              for (const line of lines) {
                if (line.startsWith('event:')) eventName = line.slice(6).trim();
                else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
              }
              if (!dataStr) continue;
              let payload: unknown;
              try {
                payload = JSON.parse(dataStr);
              } catch {
                continue;
              }
              if (eventName === 'log') {
                const line = (payload as { line?: string }).line;
                if (typeof line === 'string') {
                  setTerminalLogs((prev) => [...prev.slice(-999), line]);
                }
              } else if (eventName === 'done') {
                receivedDone = true;
                applyBuildData(payload as BuildResponse);
              } else if (eventName === 'error') {
                const msg = (payload as { error?: string; message?: string }).error || (payload as { message?: string }).message || 'Build stream error';
                setTerminalLogs((prev) => [...prev, `[error] ${msg}`]);
                setStatusMessage(`Build error — ${msg}`);
              }
            }
          }

          if (!receivedDone && !ctrl.signal.aborted) {
            setStatusMessage('Build stream ended unexpectedly — inspect Terminal logs');
          }
          return;
        }

        // Clean fallback to non-streaming endpoint if proxy/host disables SSE
        const res = await fetch(`/api/projects/${encodeURIComponent(project.id)}/build`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ canvasState, pinMappings, clean, boardTarget }),
          signal: ctrl.signal,
        });
        if (!res.ok) throw new Error('Build request failed');
        const data = (await res.json()) as BuildResponse;
        applyBuildData(data);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        setStatusMessage(err instanceof Error ? err.message : 'Build error');
      } finally {
        if (buildAbortRef.current === ctrl) buildAbortRef.current = null;
        setIsBuilding(false);
      }
    },
    [project, canvasState, pinMappings, isCodeStale, generatedCode, boardTarget, handleGenerateCode]
  );

  const handleCreateProject = useCallback(
    async (name: string, description: string, template: 'reference' | 'blank') => {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, description, template }),
      });
      if (!res.ok) return;
      const created = (await res.json()) as ProjectDetail;
      await fetchProjectsList();
      await loadProject(created.id);
      setProjectsModalOpen(false);
      setStatusMessage(`Created project ${created.name}`);
    },
    [fetchProjectsList, loadProject]
  );

  const handleDeleteProject = useCallback(
    async (id: string) => {
      const res = await fetch(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok) return;
      await fetchProjectsList();
    },
    [fetchProjectsList]
  );

  const handleCreateProjectFromExample = useCallback(
    async (example: PresetExampleMeta, requestedName: string) => {
      const trimmedName = requestedName.trim();
      if (!trimmedName) {
        setExampleNameError('Project name is required.');
        return;
      }
      if (trimmedName.length > 80) {
        setExampleNameError('Project name must be 80 characters or fewer.');
        return;
      }
      setExampleNameError(null);
      setIsLoadingExample(true);
      setStatusMessage(`Creating project "${trimmedName}" from example "${example.name}"…`);
      try {
        const res = await fetch('/api/examples/create-project', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ exampleId: example.id, name: trimmedName }),
        });
        if (!res.ok) {
          const errBody = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(errBody?.error || 'Failed to create project from example');
        }
        const data = (await res.json()) as { project: ProjectDetail; example: PresetExampleMeta };
        const detail = data.project;
        setPendingExample(null);
        setProject(detail);
        setCanvasState(detail.schematic.canvasState);
        historyPastRef.current = [];
        historyFutureRef.current = [];
        setPinMappings(detail.pinMappings);
        setSelectedNodeId(detail.schematic.canvasState.nodes[0]?.id ?? null);
        setActiveTab('design');
        setLastBuild(null);
        setBuildCancelled(false);
        setIsCodeStale(false);

        // Sync 1:1 generated Zephyr C++17, DeviceTree, and Kconfig immediately
        const genRes = await fetch(`/api/projects/${encodeURIComponent(detail.id)}/generate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            canvasState: detail.schematic.canvasState,
            pinMappings: detail.pinMappings,
          }),
        });
        if (genRes.ok) {
          const gen = (await genRes.json()) as GenerateCodeResponse;
          setGeneratedCode(gen);
          setFlashBytes(gen.summary.flashEstimateBytes);
          setFlashPercent(gen.summary.flashPercent);
          setSramBytes(gen.summary.sramEstimateBytes);
          setSramPercent(gen.summary.sramPercent);
          setOutputSummary([
            `Created project "${detail.name}" from example "${data.example.name}" (${data.example.blocksCount} blocks, ${data.example.pinsCount} pins)`,
            ...gen.files.map((f) => `  [OK] ${f.path} — ${f.description}`),
            `Active Kconfig flags: ${gen.kconfigFlags.length} | Nets: ${gen.summary.wires}`,
          ]);
        }
        await fetchProjectsList();
        setStatusMessage(`Created project "${detail.name}" from ${data.example.name}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to create project from example';
        setExampleNameError(msg);
        setStatusMessage(msg);
      } finally {
        setIsLoadingExample(false);
      }
    },
    [fetchProjectsList]
  );

  const selectedNode = useMemo(
    () => canvasState?.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [canvasState, selectedNodeId]
  );

  const problems = useMemo(
    () => (canvasState ? runElectricalRuleCheck(canvasState, pinMappings) : []),
    [canvasState, pinMappings]
  );

  if (isLoading || !project || !canvasState) {
    return (
      <div className="h-screen w-screen bg-white flex flex-col items-center justify-center gap-2 text-slate-600">
        <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#0070C5] via-[#338DD1] to-[#9454DB] flex items-center justify-center shadow-[0_1px_3px_rgba(0,112,197,0.3)]">
          <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
        </div>
        <div className="text-[13px] font-medium text-[#0F172A]">Loading Zephyr Creator Studio…</div>
        <div className="text-[11.5px] font-mono text-slate-400">Connecting to SQLite &amp; probing toolchain</div>
      </div>
    );
  }

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-white">
      <TopBar
        projectName={project.name}
        activeTab={activeTab}
        isBuilding={isBuilding}
        isSaving={isSaving}
        isLoadingExample={isLoadingExample}
        examples={examples}
        onChangeTab={(nextTab) => {
          setActiveTab(nextTab);
          if (nextTab === 'code') {
            void handleGenerateCode(false);
          }
        }}
        onBuild={() => void handleBuild(false, false)}
        onBuildAndGenerate={() => void handleBuild(true, false)}
        onCleanBuild={() => void handleBuild(true, true)}
        onOpenFlash={() => setFlashModalOpen(true)}
        onOpenExport={() => setExportModalOpen(true)}
        onOpenProjects={() => setProjectsModalOpen(true)}
        onOpenSettings={() => setSettingsModalOpen(true)}
        onLoadExample={(exId) => {
          const found = examples.find((e) => e.id === exId);
          if (!found) return;
          setNewExampleProjectName(found.name);
          setExampleNameError(null);
          setPendingExample(found);
        }}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        {activeTab === 'design' && (
          <>
            <SchematicCanvas
              canvasState={canvasState}
              selectedNodeId={selectedNodeId}
              highlightedNodeId={highlightedNodeId}
              showGrid={showGrid}
              snapToGrid={snapToGrid}
              onSelectNode={setSelectedNodeId}
              onDoubleClickNode={(nodeId) => {
                setSelectedNodeId(nodeId);
                setRightSidebarTab('properties');
                setRightSidebarCollapsed(false);
              }}
              onDeleteNode={handleDeleteNode}
              onChangeCanvas={handleChangeCanvas}
              onUndo={handleUndo}
              onRedo={handleRedo}
            />
            <PinPlannerSidebar
              activeTab={rightSidebarTab}
              onChangeTab={setRightSidebarTab}
              width={rightPanelWidth}
              onChangeWidth={handleChangeRightWidth}
              collapsed={rightSidebarCollapsed}
              onToggleCollapsed={(next) =>
                setRightSidebarCollapsed((prev) => (typeof next === 'boolean' ? next : !prev))
              }
              pinMappings={pinMappings}
              nodes={canvasState.nodes}
              edges={canvasState.edges}
              selectedNode={selectedNode}
              highlightedNodeId={highlightedNodeId}
              onHighlightNode={setHighlightedNodeId}
              onSelectNode={(nodeId) => setSelectedNodeId(nodeId)}
              onUpdateNodeProperty={handleUpdateNodeProperty}
            />
          </>
        )}

        {activeTab === 'pin-planner' && (
          <PinPlannerFullView
            pinMappings={pinMappings}
            nodes={canvasState.nodes}
            onChangePinMappings={handleChangePinMappings}
          />
        )}

        {activeTab === 'code' && (
          <CodeView
            generated={generatedCode}
            isGenerating={isGenerating}
            isStale={isCodeStale}
            nodes={canvasState.nodes}
            onJumpToNode={(nodeId) => {
              setActiveTab('design');
              setSelectedNodeId(nodeId);
              setHighlightedNodeId(nodeId);
              window.setTimeout(() => {
                setHighlightedNodeId((curr) => (curr === nodeId ? null : curr));
              }, 1600);
            }}
            onRegenerate={() => void handleGenerateCode(false)}
          />
        )}
      </div>

      <BottomPanel
        activeTab={bottomTab}
        height={bottomPanelHeight}
        onChangeHeight={handleChangeBottomHeight}
        terminalLogs={terminalLogs}
        outputSummary={outputSummary}
        problems={problems}
        flashBytes={flashBytes}
        flashPercent={flashPercent}
        sramBytes={sramBytes}
        sramPercent={sramPercent}
        statusMessage={statusMessage}
        toolchainReady={Boolean(toolchain?.ready)}
        isBuilding={isBuilding}
        buildStatus={
          isBuilding
            ? 'building'
            : buildCancelled
            ? 'cancelled'
            : lastBuild
            ? lastBuild.compiled
              ? 'success'
              : 'failed'
            : 'idle'
        }
        buildDurationMs={lastBuild?.durationMs ?? null}
        onCancelBuild={() => void handleCancelBuild()}
        onChangeTab={setBottomTab}
        onSelectProblemNode={(nodeId) => {
          if (nodeId) {
            setActiveTab('design');
            setSelectedNodeId(nodeId);
          }
        }}
      />

      <ProjectsModal
        open={projectsModalOpen}
        projects={projects}
        activeProjectId={project.id}
        onClose={() => setProjectsModalOpen(false)}
        onSelectProject={(id) => void loadProject(id)}
        onCreateProject={(name, desc, tpl) => void handleCreateProject(name, desc, tpl)}
        onDeleteProject={(id) => void handleDeleteProject(id)}
      />

      <FlashModal
        open={flashModalOpen}
        projectId={project.id}
        lastBuild={lastBuild}
        jlinkStatus={jlinkStatus}
        onClose={() => setFlashModalOpen(false)}
        onOpenExport={() => setExportModalOpen(true)}
        onOpenSettings={() => setSettingsModalOpen(true)}
        onRebuild={() => void handleBuild(true, false)}
        onFlashComplete={handleFlashComplete}
      />

      <ExportModal
        open={exportModalOpen}
        projectId={project.id}
        projectName={project.name}
        generated={generatedCode}
        onClose={() => setExportModalOpen(false)}
        onBeforeExport={flushSave}
        onGenerate={() => {
          setExportModalOpen(false);
          void handleGenerateCode(true);
        }}
      />

      <SettingsModal
        open={settingsModalOpen}
        showGrid={showGrid}
        snapToGrid={snapToGrid}
        boardTarget={boardTarget}
        onChangeBoardTarget={(next) => {
          setBoardTarget(next);
          schedulePersistPrefs({ boardTarget: next });
        }}
        toolchain={toolchain}
        jlinkStatus={jlinkStatus}
        workspaceStatus={workspaceStatus}
        onRefreshToolchain={() => void refreshToolchain(true)}
        onRefreshJlink={() => void refreshJlink()}
        onRefreshWorkspace={() => void refreshWorkspace()}
        onSaveJlinkSettings={saveJlinkSettings}
        onSaveWorkspaceRoot={saveWorkspaceRoot}
        onSyncAllWorkspace={syncAllWorkspace}
        onToggleGrid={() => setShowGrid((v) => !v)}
        onToggleSnap={() => setSnapToGrid((v) => !v)}
        onClose={() => setSettingsModalOpen(false)}
      />

      {pendingExample && (
        <div
          className="fixed inset-0 bg-slate-900/35 backdrop-blur-[1px] z-50 flex items-center justify-center p-4"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !isLoadingExample) setPendingExample(null);
          }}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleCreateProjectFromExample(pendingExample, newExampleProjectName);
            }}
            className="w-full max-w-[440px] bg-white border border-[#E2E8F0] rounded-xl shadow-xl p-5 space-y-3.5"
          >
            <div className="space-y-1">
              <h3 className="text-[14px] font-semibold text-[#0F172A]">Create Project from Example</h3>
              <p className="text-[12px] text-slate-600 leading-relaxed">
                This creates a new project based on <span className="font-medium text-[#0F172A]">{pendingExample.name}</span> without modifying <span className="font-mono">{project.name}</span>.
              </p>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="example-project-name" className="block text-[11.5px] font-medium text-slate-700">
                Project Name
              </label>
              <input
                id="example-project-name"
                type="text"
                autoFocus
                maxLength={80}
                value={newExampleProjectName}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => {
                  setNewExampleProjectName(e.target.value);
                  if (exampleNameError) setExampleNameError(null);
                }}
                placeholder={pendingExample.name}
                disabled={isLoadingExample}
                className="w-full h-[34px] px-3 rounded-md border border-[#CBD5E1] bg-white text-[12.5px] text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#0070C5]/30 focus:border-[#0070C5] disabled:bg-slate-50"
              />
              {exampleNameError && (
                <p className="text-[11px] text-rose-600">{exampleNameError}</p>
              )}
              <p className="text-[11px] text-slate-500">
                {pendingExample.blocksCount} blocks · {pendingExample.pinsCount} pins · {pendingExample.category}
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={isLoadingExample}
                onClick={() => setPendingExample(null)}
                className="h-[32px] px-3 rounded-md border border-[#E2E8F0] bg-white hover:bg-slate-50 text-[12px] text-slate-700 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isLoadingExample || !newExampleProjectName.trim()}
                className="h-[32px] px-3.5 rounded-md bg-[#0070C5] hover:bg-[#005EA6] text-white text-[12px] font-medium disabled:opacity-50"
              >
                {isLoadingExample ? 'Creating…' : 'Create Project'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
