import { useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  Download,
  FolderOpen,
  FolderPlus,
  Grid3x3,
  Play,
  RefreshCw,
  Settings,
  Terminal,
  Trash2,
  X,
  XCircle,
  Zap,
  AlertCircle,
} from 'lucide-react';
import type {
  BuildResponse,
  GenerateCodeResponse,
  JlinkDetectResponse,
  JlinkFlashResponse,
  JlinkSettings,
  JlinkStatusResponse,
  JlinkTargetResponse,
  ProjectSummary,
  ToolchainStatusResponse,
  WorkspaceStatusResponse,
} from '../types/schematic';

interface ProjectsModalProps {
  open: boolean;
  projects: ProjectSummary[];
  activeProjectId: string;
  onClose: () => void;
  onSelectProject: (id: string) => void;
  onCreateProject: (name: string, description: string, template: 'reference' | 'blank') => void;
  onDeleteProject: (id: string) => void;
}

export function ProjectsModal({
  open,
  projects,
  activeProjectId,
  onClose,
  onSelectProject,
  onCreateProject,
  onDeleteProject,
}: ProjectsModalProps) {
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [template, setTemplate] = useState<'reference' | 'blank'>('reference');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    onCreateProject(name.trim(), desc.trim(), template);
    setName('');
    setDesc('');
  };

  return (
    <div className="fixed inset-0 bg-slate-900/30 backdrop-blur-[1px] z-50 flex items-center justify-center p-4">
      <div className="w-full max-w-[600px] bg-white border border-[#E2E8F0] rounded-xl shadow-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-[#E2E8F0] flex items-center justify-between bg-[#F8FAFC]">
          <h3 className="text-[13.5px] font-semibold text-[#0F172A]">Projects (SQLite + External Workspace)</h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 max-h-[75vh] overflow-y-auto">
          <div className="space-y-2">
            {projects.map((p) => {
              const isCurrent = p.id === activeProjectId;
              const isConfirming = confirmDeleteId === p.id;
              return (
                <div
                  key={p.id}
                  className={`p-3 rounded-lg border flex flex-col gap-2 ${
                    isCurrent ? 'border-sky-300 bg-sky-50/40' : 'border-[#E2E8F0] bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <button
                      onClick={() => {
                        onSelectProject(p.id);
                        onClose();
                      }}
                      className="text-left min-w-0 flex-1"
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[12.5px] font-semibold text-[#0F172A] truncate">
                          {p.name}
                        </span>
                        {isCurrent && (
                          <span className="text-[10px] font-medium text-sky-700 flex items-center gap-0.5">
                            <Check className="w-3 h-3" /> Active
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                        {p.description || p.filename} · {p.activePinsCount} active pins · nRF52840 ProMicro
                      </div>
                    </button>
                    {projects.length > 1 && !isCurrent && !isConfirming && (
                      <button
                        onClick={() => setConfirmDeleteId(p.id)}
                        className="p-1.5 rounded hover:bg-rose-50 text-slate-400 hover:text-rose-600"
                        title="Delete project"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  {isConfirming && (
                    <div className="pt-2 border-t border-rose-200 flex items-center justify-between gap-2 text-[11px] text-rose-800">
                      <span>Delete project from SQLite &amp; external workspace folder?</span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="h-[24px] px-2 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onDeleteProject(p.id);
                            setConfirmDeleteId(null);
                          }}
                          className="h-[24px] px-2.5 rounded bg-rose-600 hover:bg-rose-700 text-white font-medium"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <form onSubmit={handleSubmit} className="pt-3 border-t border-[#E2E8F0] space-y-2.5">
            <div className="text-[12px] font-semibold text-[#0F172A] flex items-center gap-1.5">
              <FolderPlus className="w-3.5 h-3.5 text-slate-500" />
              <span>Create New nRF52840 ProMicro Project</span>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="my_nrf52840_node"
                className="h-[32px] px-2.5 rounded-md border border-[#E2E8F0] font-mono text-[12px] focus:outline-none focus:border-sky-400"
                required
              />
              <select
                value={template}
                onChange={(e) => setTemplate(e.target.value as 'reference' | 'blank')}
                className="h-[32px] px-2.5 rounded-md border border-[#E2E8F0] text-[12px] bg-white"
              >
                <option value="reference">nRF52840 Reference Schematic</option>
                <option value="blank">Blank Canvas</option>
              </select>
            </div>
            <input
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              placeholder="Optional description..."
              className="w-full h-[32px] px-2.5 rounded-md border border-[#E2E8F0] text-[12px] focus:outline-none focus:border-sky-400"
            />
            <div className="flex justify-end">
              <button
                type="submit"
                className="h-[32px] px-3.5 rounded-md bg-[#0F172A] hover:bg-[#1E293B] text-white text-[12px] font-medium"
              >
                Create Project
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

interface FlashModalProps {
  open: boolean;
  projectId: string;
  lastBuild: BuildResponse | null;
  jlinkStatus: JlinkStatusResponse | null;
  onClose: () => void;
  onOpenExport: () => void;
  onOpenSettings: () => void;
  onRebuild?: () => void;
  onFlashComplete: (res: JlinkFlashResponse) => void;
}

export function FlashModal({
  open,
  projectId,
  lastBuild,
  jlinkStatus,
  onClose,
  onOpenExport,
  onOpenSettings,
  onRebuild,
  onFlashComplete,
}: FlashModalProps) {
  const [isFlashing, setIsFlashing] = useState(false);
  const [result, setResult] = useState<JlinkFlashResponse | null>(null);

  if (!open) return null;

  const settings = jlinkStatus?.settings;

  const handleFlash = async (force = false) => {
    setIsFlashing(true);
    setResult(null);
    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/flash-jlink`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(settings ?? {}), force }),
      });
      const data = (await res.json()) as JlinkFlashResponse;
      setResult(data);
      onFlashComplete(data);
    } catch (err) {
      const fallback: JlinkFlashResponse = {
        ok: false,
        flashed: false,
        toolAvailable: false,
        artifactExists: false,
        artifactPath: null,
        runner: null,
        command: 'west flash --runner jlink',
        durationMs: 0,
        message: err instanceof Error ? err.message : 'Network error calling J-Link SWD flash endpoint.',
        logs: [],
        errors: ['Request failed'],
        checkedAt: new Date().toISOString(),
      };
      setResult(fallback);
      onFlashComplete(fallback);
    } finally {
      setIsFlashing(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-900/35 backdrop-blur-[1px] z-50 flex items-center justify-center p-4">
      <div className="w-full max-w-[540px] bg-white border border-[#E2E8F0] rounded-xl shadow-xl overflow-hidden">
        <div className="h-[2.5px] bg-gradient-to-r from-[#0070C5] via-[#338DD1] to-[#9454DB]" />
        <div className="px-4 py-3 border-b border-[#E2E8F0] flex items-center justify-between bg-[#F8FAFC]">
          <h3 className="text-[13.5px] font-semibold text-[#0F172A] flex items-center gap-1.5">
            <Play className="w-3.5 h-3.5 fill-[#9454DB] text-[#9454DB]" />
            <span>Flash via J-Link SWD — nRF52840 ProMicro</span>
          </h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 text-[12px] text-slate-600">
          {/* Active J-Link SWD Configuration Summary */}
          <div className="rounded-lg border border-[#AF7FE4]/50 bg-[#9454DB]/[0.05] p-3 flex items-start justify-between gap-3">
            <div className="space-y-1 font-mono text-[11px] text-slate-700 min-w-0">
              <div className="flex items-center gap-2 font-sans font-semibold text-[12px] text-[#7929D2]">
                <span>J-Link SWD Target</span>
                <span className="text-[10.5px] font-mono font-normal text-slate-500">
                  {jlinkStatus?.available
                    ? `(${jlinkStatus.activeRunner} ready)`
                    : '(CLI missing on host)'}
                </span>
              </div>
              <div>
                Device: <span className="text-[#0F172A] font-medium">{settings?.device ?? 'nRF52840_xxAA'}</span> · If: <span className="text-[#0F172A] font-medium">SWD</span> · Speed: <span className="text-[#0F172A] font-medium">{settings?.speedKhz ?? 4000} kHz</span>
              </div>
              <div className="truncate">
                Probe SN: <span className="text-[#0F172A] font-medium">{settings?.serialNumber || 'Auto-detect'}</span> · Verify: {settings?.verifyAfterFlash !== false ? 'On' : 'Off'} · Reset: {settings?.resetAfterFlash !== false ? 'On' : 'Off'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSettings();
              }}
              className="shrink-0 h-[26px] px-2 rounded border border-[#AF7FE4] bg-white hover:bg-[#9454DB]/10 text-[11px] font-medium text-[#7929D2] flex items-center gap-1"
            >
              <Settings className="w-3 h-3" />
              <span>Configure</span>
            </button>
          </div>

          {!jlinkStatus?.available && (
            <div className="p-2.5 rounded-lg bg-sky-50 border border-sky-200 text-sky-900 text-[11px] leading-relaxed">
              <strong>Cloud / Remote Host Mode:</strong> J-Link CLI (<span className="font-mono">JLinkExe</span> / <span className="font-mono">nrfjprog</span>) is not installed on this server. To flash physical hardware, run Zephyr Creator Studio locally or export the ZIP project and run <span className="font-mono">west flash --runner jlink</span>.
            </div>
          )}

          {lastBuild?.compiled && lastBuild.artifactPath ? (
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 font-mono text-[11px] text-emerald-800 space-y-1.5">
              <div className="font-semibold">Compiled binary ready</div>
              <div className="truncate">{lastBuild.artifactPath}</div>
              <div>
                Flash: {lastBuild.flashBytes.toLocaleString()} B ({lastBuild.flashPercent}%) · SRAM:{' '}
                {lastBuild.sramBytes.toLocaleString()} B ({lastBuild.sramPercent}%)
              </div>
              {lastBuild.uf2Available && (
                <a
                  href={`/api/projects/${encodeURIComponent(projectId)}/firmware/uf2`}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-emerald-300 bg-white hover:bg-emerald-100 text-emerald-800 font-sans font-medium text-[11px]"
                >
                  <Download className="w-3 h-3" />
                  <span>Download UF2 (Drag &amp; Drop Bootloader)</span>
                </a>
              )}
            </div>
          ) : (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="leading-relaxed">
                No compiled <span className="font-mono">zephyr.hex</span> / <span className="font-mono">zephyr.elf</span> binary exists on this host yet. Export the ZIP project and run <span className="font-mono">west build &amp;&amp; west flash --runner jlink</span> locally.
              </div>
            </div>
          )}

          {result && (
            <div
              className={`rounded-lg border p-2.5 space-y-1.5 ${
                result.flashed
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : result.staleArtifact
                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                  : 'border-rose-200 bg-rose-50/70 text-rose-900'
              }`}
            >
              <div className="flex items-center gap-1.5 font-semibold text-[11.5px]">
                {result.flashed ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                ) : result.staleArtifact ? (
                  <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                ) : (
                  <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                )}
                <span>{result.message}</span>
              </div>
              {result.staleArtifact && (
                <div className="flex items-center gap-2 pt-1">
                  {onRebuild && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onRebuild();
                      }}
                      className="h-[26px] px-2.5 rounded bg-[#0070C5] hover:bg-[#005EA6] text-white text-[11px] font-medium"
                    >
                      Rebuild Firmware
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={isFlashing || !jlinkStatus?.available}
                    onClick={() => void handleFlash(true)}
                    className="h-[26px] px-2.5 rounded border border-amber-400 bg-white hover:bg-amber-100 text-amber-900 text-[11px] font-medium"
                  >
                    Force Flash Anyway
                  </button>
                </div>
              )}
              {result.logs.length > 0 && (
                <pre className="p-2 rounded bg-[#0F172A] text-slate-200 font-mono text-[10px] overflow-x-auto max-h-[140px] whitespace-pre-wrap">
                  {result.logs.join('\n')}
                </pre>
              )}
              {!result.flashed && (
                <div className="font-mono text-[10px] text-slate-600 truncate">
                  CLI: {result.command}
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              onClick={() => {
                onClose();
                onOpenExport();
              }}
              className="h-[32px] px-3 rounded-md border border-[#E2E8F0] bg-white hover:bg-slate-50 text-slate-800 font-medium"
            >
              Export Project ZIP
            </button>
            <button
              onClick={() => void handleFlash(false)}
              disabled={isFlashing || !jlinkStatus?.available}
              title={!jlinkStatus?.available ? 'Install SEGGER J-Link or nrfjprog on local host to enable SWD flashing' : undefined}
              className="h-[32px] px-3.5 rounded-md bg-[#9454DB] hover:bg-[#7929D2] disabled:opacity-50 disabled:cursor-not-allowed text-white font-medium flex items-center gap-1.5 shadow-[0_1px_2px_rgba(121,41,210,0.25)]"
            >
              {isFlashing ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3 h-3 fill-[#7DD2F7] text-[#7DD2F7]" />
              )}
              <span>{isFlashing ? 'Flashing via SWD…' : 'Flash Firmware (J-Link SWD)'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

interface ExportModalProps {
  open: boolean;
  projectId: string;
  projectName: string;
  generated: GenerateCodeResponse | null;
  onClose: () => void;
  onGenerate: () => void;
  onBeforeExport?: () => Promise<void>;
}

export function ExportModal({
  open,
  projectId,
  projectName,
  generated,
  onClose,
  onGenerate,
  onBeforeExport,
}: ExportModalProps) {
  const [isExporting, setIsExporting] = useState(false);

  if (!open) return null;

  const handleDownloadZip = async () => {
    setIsExporting(true);
    try {
      if (onBeforeExport) await onBeforeExport();
      const a = document.createElement('a');
      a.href = `/api/projects/${encodeURIComponent(projectId)}/export`;
      a.download = `${projectName}.zip`;
      a.click();
    } finally {
      setIsExporting(false);
    }
  };

  const downloadText = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 bg-slate-900/30 backdrop-blur-[1px] z-50 flex items-center justify-center p-4">
      <div className="w-full max-w-[480px] bg-white border border-[#E2E8F0] rounded-xl shadow-xl overflow-hidden">
        <div className="h-[2.5px] bg-gradient-to-r from-[#0070C5] via-[#338DD1] to-[#9454DB]" />
        <div className="px-4 py-3 border-b border-[#E2E8F0] flex items-center justify-between bg-[#F8FAFC]">
          <h3 className="text-[13.5px] font-semibold text-[#0F172A] flex items-center gap-1.5">
            <Download className="w-4 h-4 text-[#0070C5]" />
            <span>Export Zephyr Project &amp; Installers</span>
          </h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-2.5 max-h-[75vh] overflow-y-auto">
          <button
            type="button"
            disabled={isExporting}
            onClick={() => void handleDownloadZip()}
            className="w-full h-[38px] rounded-md bg-[#0070C5] hover:bg-[#005EA6] disabled:opacity-60 text-white text-[12px] font-medium flex items-center justify-center gap-2 transition-colors"
          >
            {isExporting ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            <span>{isExporting ? 'Saving & preparing ZIP…' : `Download Complete west-ready ZIP (${projectName})`}</span>
          </button>
          <p className="text-[11px] text-slate-500 text-center">
            Includes <span className="font-mono">src/main.cpp</span>, <span className="font-mono">.overlay</span>, <span className="font-mono">prj.conf</span>, <span className="font-mono">CMakeLists.txt</span>, <span className="font-mono">west.yml</span>, schematic JSON, and Linux/Windows installers.
          </p>

          <div className="pt-2 border-t border-[#E2E8F0] grid grid-cols-2 gap-2">
            <a
              href="/api/scripts/setup-zephyr.sh"
              className="px-2.5 py-2 rounded-md border border-[#E2E8F0] hover:bg-slate-50 text-[11px] font-mono text-slate-800 flex items-center justify-between"
            >
              <span>setup-zephyr.sh</span>
              <Download className="w-3 h-3 text-slate-500" />
            </a>
            <a
              href="/api/scripts/setup-zephyr.ps1"
              className="px-2.5 py-2 rounded-md border border-[#E2E8F0] hover:bg-slate-50 text-[11px] font-mono text-slate-800 flex items-center justify-between"
            >
              <span>setup-zephyr.ps1</span>
              <Download className="w-3 h-3 text-slate-500" />
            </a>
          </div>

          {generated ? (
            <div className="pt-2 border-t border-[#E2E8F0] space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span className="font-medium">Individual Generated Files</span>
                <span className="text-[10px] text-slate-400">ZIP preserves exact subfolders</span>
              </div>
              {generated.files.map((f) => {
                const safeFlatName = f.path.replace(/\//g, '__');
                return (
                  <button
                    key={f.path}
                    onClick={() => downloadText(safeFlatName, f.content)}
                    title={`Download as ${safeFlatName} (use ZIP above to keep ${f.path} folder structure)`}
                    className="w-full px-3 py-1.5 rounded-md border border-[#E2E8F0] hover:bg-slate-50 flex items-center justify-between text-left gap-2"
                  >
                    <span className="font-mono text-[11px] text-[#0F172A] truncate">{f.path}</span>
                    <Download className="w-3 h-3 text-slate-400 shrink-0" />
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="pt-2 text-center">
              <button
                onClick={onGenerate}
                className="text-[11.5px] text-[#0070C5] hover:underline font-medium"
              >
                Preview generated files in Code tab
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

interface SettingsModalProps {
  open: boolean;
  showGrid: boolean;
  snapToGrid: boolean;
  boardTarget?: 'nrf52840dk/nrf52840' | 'nice_nano@2.0.0/nrf52840';
  onChangeBoardTarget?: (target: 'nrf52840dk/nrf52840' | 'nice_nano@2.0.0/nrf52840') => void;
  toolchain: ToolchainStatusResponse | null;
  jlinkStatus: JlinkStatusResponse | null;
  workspaceStatus: WorkspaceStatusResponse | null;
  onRefreshToolchain: () => void;
  onRefreshJlink: () => void;
  onRefreshWorkspace: () => void;
  onSaveJlinkSettings: (patch: Partial<JlinkSettings>) => Promise<void>;
  onSaveWorkspaceRoot: (nextRoot: string) => Promise<{ ok: boolean; error?: string }>;
  onSyncAllWorkspace: () => Promise<void>;
  onToggleGrid: () => void;
  onToggleSnap: () => void;
  onClose: () => void;
}

type SettingsSectionId = 'jlink' | 'hardware' | 'workspace' | 'toolchain' | 'grid';

interface SettingsTreeGroup {
  id: string;
  label: string;
  items: Array<{
    id: SettingsSectionId;
    label: string;
    icon: typeof Zap;
  }>;
}

const SETTINGS_TREE: SettingsTreeGroup[] = [
  {
    id: 'grp_hw',
    label: 'Hardware & Flash',
    items: [
      { id: 'jlink', label: 'J-Link SWD Probe', icon: Zap },
      { id: 'hardware', label: 'nRF52840 Resources', icon: Cpu },
    ],
  },
  {
    id: 'grp_build',
    label: 'Build & Workspace',
    items: [
      { id: 'workspace', label: 'Project Workspace', icon: FolderOpen },
      { id: 'toolchain', label: 'Host Toolchain', icon: Terminal },
    ],
  },
  {
    id: 'grp_editor',
    label: 'Editor',
    items: [
      { id: 'grid', label: 'Grid & Routing', icon: Grid3x3 },
    ],
  },
];

export function SettingsModal({
  open,
  showGrid,
  snapToGrid,
  boardTarget = 'nrf52840dk/nrf52840',
  onChangeBoardTarget,
  toolchain,
  jlinkStatus,
  workspaceStatus,
  onRefreshToolchain,
  onRefreshJlink,
  onRefreshWorkspace,
  onSaveJlinkSettings,
  onSaveWorkspaceRoot,
  onSyncAllWorkspace,
  onToggleGrid,
  onToggleSnap,
  onClose,
}: SettingsModalProps) {
  const [activeSection, setActiveSection] = useState<SettingsSectionId>('jlink');
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({
    grp_hw: true,
    grp_build: true,
    grp_editor: true,
  });
  const [detectResult, setDetectResult] = useState<JlinkDetectResponse | null>(null);
  const [targetResult, setTargetResult] = useState<JlinkTargetResponse | null>(null);
  const [isDetecting, setIsDetecting] = useState(false);
  const [isReadingTarget, setIsReadingTarget] = useState(false);
  const [isSavingCfg, setIsSavingCfg] = useState(false);
  const [workspaceDraft, setWorkspaceDraft] = useState<string | null>(null);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [workspaceMsg, setWorkspaceMsg] = useState<string | null>(null);
  const [isSavingWorkspace, setIsSavingWorkspace] = useState(false);
  const [isSyncingWorkspace, setIsSyncingWorkspace] = useState(false);

  if (!open) return null;

  const toggleGroup = (groupId: string) => {
    setExpandedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const activeGroup = SETTINGS_TREE.find((g) => g.items.some((i) => i.id === activeSection));
  const activeItem = activeGroup?.items.find((i) => i.id === activeSection);

  const currentWorkspaceInput = workspaceDraft !== null ? workspaceDraft : workspaceStatus?.root ?? '';

  const cfg: JlinkSettings = jlinkStatus?.settings ?? {
    runner: 'auto',
    device: 'nRF52840_xxAA',
    interface: 'SWD',
    speedKhz: 4000,
    serialNumber: '',
    verifyAfterFlash: true,
    resetAfterFlash: true,
  };

  const handlePatch = async (patch: Partial<JlinkSettings>) => {
    setIsSavingCfg(true);
    try {
      await onSaveJlinkSettings(patch);
    } finally {
      setIsSavingCfg(false);
    }
  };

  const handleDetect = async () => {
    setIsDetecting(true);
    setDetectResult(null);
    try {
      const res = await fetch('/api/jlink/detect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cfg),
      });
      const data = (await res.json()) as JlinkDetectResponse;
      setDetectResult(data);
      if (data.probes.length === 1 && !cfg.serialNumber) {
        await handlePatch({ serialNumber: data.probes[0].serialNumber });
      }
    } catch (err) {
      setDetectResult({
        ok: false,
        toolAvailable: false,
        runner: null,
        probes: [],
        message: err instanceof Error ? err.message : 'Failed to scan J-Link probes.',
        logs: [],
        checkedAt: new Date().toISOString(),
      });
    } finally {
      setIsDetecting(false);
    }
  };

  const handleReadTarget = async () => {
    setIsReadingTarget(true);
    setTargetResult(null);
    try {
      const res = await fetch('/api/jlink/read-target', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cfg),
      });
      const data = (await res.json()) as JlinkTargetResponse;
      setTargetResult(data);
    } catch (err) {
      setTargetResult({
        ok: false,
        connected: false,
        isNrf52840: false,
        toolAvailable: false,
        runner: null,
        device: cfg.device,
        interface: 'SWD',
        speedKhz: cfg.speedKhz,
        vtrefVolts: null,
        partCode: null,
        variant: null,
        deviceId: null,
        flashKb: null,
        ramKb: null,
        message: err instanceof Error ? err.message : 'Failed to read nRF52840 target over SWD.',
        logs: [],
        checkedAt: new Date().toISOString(),
      });
    } finally {
      setIsReadingTarget(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-900/35 backdrop-blur-[1px] z-50 flex items-center justify-center p-4">
      <div className="w-full max-w-[780px] bg-white border border-[#E2E8F0] rounded-xl shadow-xl overflow-hidden flex flex-col max-h-[84vh]">
        <div className="h-[2.5px] bg-gradient-to-r from-[#0070C5] via-[#338DD1] to-[#9454DB] shrink-0" />
        <div className="px-4 py-3 border-b border-[#E2E8F0] flex items-center justify-between bg-[#F8FAFC] shrink-0">
          <h3 className="text-[13.5px] font-semibold text-[#0F172A] flex items-center gap-1.5">
            <Settings className="w-4 h-4 text-[#9454DB]" />
            <span>Settings</span>
            {activeGroup && activeItem && (
              <span className="text-[12px] font-normal text-slate-400 flex items-center gap-1 ml-1">
                <span>/</span>
                <span>{activeGroup.label}</span>
                <span>/</span>
                <span className="text-slate-600 font-medium">{activeItem.label}</span>
              </span>
            )}
          </h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700" title="Close">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Eclipse-style two-pane body: Left category tree + Right detail page */}
        <div className="flex flex-1 min-h-[380px] max-h-[520px] overflow-hidden">
          {/* Left Navigation Tree */}
          <nav
            aria-label="Settings categories"
            className="w-[228px] shrink-0 bg-[#F8FAFC] border-r border-[#E2E8F0] p-2 overflow-y-auto select-none space-y-1"
          >
            {SETTINGS_TREE.map((group) => {
              const isExpanded = expandedGroups[group.id] !== false;
              return (
                <div key={group.id} className="space-y-0.5">
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.id)}
                    className="w-full flex items-center gap-1.5 px-1.5 py-1.5 rounded-md text-[11px] font-semibold text-slate-600 hover:bg-slate-200/60 transition-colors"
                  >
                    {isExpanded ? (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    )}
                    <span className="truncate">{group.label}</span>
                  </button>

                  {isExpanded && (
                    <div className="pl-3 space-y-0.5 border-l border-slate-200 ml-[10px]">
                      {group.items.map((item) => {
                        const Icon = item.icon;
                        const active = activeSection === item.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => setActiveSection(item.id)}
                            className={`relative w-full flex items-center gap-2 px-2.5 py-1.5 rounded-md text-[12px] transition-colors text-left ${
                              active
                                ? 'bg-[#0070C5]/[0.1] text-[#0070C5] font-medium'
                                : 'text-slate-700 hover:bg-slate-200/55'
                            }`}
                          >
                            {active && (
                              <span className="absolute left-0 top-1 bottom-1 w-[2.5px] rounded-full bg-[#0070C5]" />
                            )}
                            <Icon
                              className={`w-3.5 h-3.5 shrink-0 ${
                                active
                                  ? item.id === 'jlink'
                                    ? 'text-[#9454DB]'
                                    : 'text-[#0070C5]'
                                  : 'text-slate-400'
                              }`}
                            />
                            <span className="truncate">{item.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>

          {/* Right Detail Pane */}
          <div className="flex-1 min-w-0 p-5 text-[12px] overflow-y-auto bg-white">
            {/* Section 1 (default): J-Link SWD Probe & nRF52840 Target */}
            {activeSection === 'jlink' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-[#E2E8F0]">
                  <div className="flex items-center gap-2">
                    <Zap className="w-4 h-4 text-[#9454DB]" />
                    <div>
                      <div className="font-semibold text-[13px] text-[#0F172A] leading-tight">
                        J-Link SWD Probe &amp; Target
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Configure SWD flashing runner, clock speed, and target verification.
                      </div>
                    </div>
                    {isSavingCfg && <span className="text-[10px] text-slate-400 ml-1">Saving…</span>}
                  </div>
                  <button
                    type="button"
                    onClick={onRefreshJlink}
                    className="text-[11px] text-[#0070C5] hover:underline flex items-center gap-1 shrink-0"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Re-check CLI</span>
                  </button>
                </div>

                {/* Host J-Link CLI availability */}
                <div className="rounded-lg border border-[#E2E8F0] bg-[#FCFDFF] p-2.5 font-mono text-[10.5px] flex flex-wrap items-center gap-x-4 gap-y-1">
                  {(jlinkStatus?.tools ?? [
                    { name: 'JLinkExe', found: false },
                    { name: 'nrfjprog', found: false },
                  ]).map((t) => (
                    <span key={t.name} className="flex items-center gap-1 text-slate-700">
                      {t.found ? (
                        <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                      ) : (
                        <XCircle className="w-3 h-3 text-amber-500 shrink-0" />
                      )}
                      <span>{t.name}</span>
                      <span className="text-slate-400">{t.found ? '(found)' : '(missing)'}</span>
                    </span>
                  ))}
                </div>

                {/* J-Link Config Fields */}
                <div className="grid grid-cols-2 gap-3">
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-500 font-medium">Flash Runner</span>
                    <select
                      value={cfg.runner}
                      onChange={(e) => void handlePatch({ runner: e.target.value as JlinkSettings['runner'] })}
                      className="w-full h-[30px] px-2 rounded-md border border-[#E2E8F0] bg-white text-[11.5px] focus:outline-none focus:border-[#0070C5]"
                    >
                      <option value="auto">Auto (JLinkExe → nrfjprog)</option>
                      <option value="jlink">SEGGER JLinkExe</option>
                      <option value="nrfjprog">Nordic nrfjprog</option>
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-500 font-medium">Target Device</span>
                    <input
                      value={cfg.device}
                      onChange={(e) => void handlePatch({ device: e.target.value.replace(/[^a-zA-Z0-9_-]/g, '') })}
                      className="w-full h-[30px] px-2 rounded-md border border-[#E2E8F0] font-mono text-[11.5px] focus:outline-none focus:border-[#0070C5]"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-500 font-medium">SWD Clock Speed (kHz)</span>
                    <select
                      value={cfg.speedKhz}
                      onChange={(e) => void handlePatch({ speedKhz: Number(e.target.value) })}
                      className="w-full h-[30px] px-2 rounded-md border border-[#E2E8F0] bg-white font-mono text-[11.5px] focus:outline-none focus:border-[#0070C5]"
                    >
                      <option value={1000}>1000 kHz (1 MHz)</option>
                      <option value={2000}>2000 kHz (2 MHz)</option>
                      <option value={4000}>4000 kHz (4 MHz · Default)</option>
                      <option value={8000}>8000 kHz (8 MHz)</option>
                      <option value={12000}>12000 kHz (12 MHz)</option>
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-500 font-medium">Probe Serial (optional)</span>
                    <input
                      value={cfg.serialNumber}
                      placeholder="Auto-detect"
                      onChange={(e) => void handlePatch({ serialNumber: e.target.value.replace(/\D/g, '').slice(0, 16) })}
                      className="w-full h-[30px] px-2 rounded-md border border-[#E2E8F0] font-mono text-[11.5px] focus:outline-none focus:border-[#0070C5]"
                    />
                  </label>
                </div>

                <div className="flex items-center gap-5 pt-0.5 text-[11.5px] text-slate-700">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfg.verifyAfterFlash}
                      onChange={(e) => void handlePatch({ verifyAfterFlash: e.target.checked })}
                      className="rounded border-slate-300 accent-[#0070C5]"
                    />
                    <span>Verify after flash</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cfg.resetAfterFlash}
                      onChange={(e) => void handlePatch({ resetAfterFlash: e.target.checked })}
                      className="rounded border-slate-300 accent-[#0070C5]"
                    />
                    <span>Reset &amp; run after flash</span>
                  </label>
                </div>

                {/* Real Detect & Target Read Buttons */}
                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => void handleDetect()}
                    disabled={isDetecting}
                    className="h-[32px] px-3 rounded-md border border-[#0070C5] bg-[#0070C5]/[0.06] hover:bg-[#0070C5]/[0.12] text-[#0070C5] font-medium flex items-center justify-center gap-1.5 disabled:opacity-60"
                  >
                    {isDetecting ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Zap className="w-3.5 h-3.5" />}
                    <span>{isDetecting ? 'Scanning USB…' : 'Detect J-Link'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleReadTarget()}
                    disabled={isReadingTarget}
                    className="h-[32px] px-3 rounded-md bg-[#9454DB] hover:bg-[#7929D2] text-white font-medium flex items-center justify-center gap-1.5 disabled:opacity-60"
                  >
                    {isReadingTarget ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#7DD2F7]" />
                    )}
                    <span>{isReadingTarget ? 'Reading SWD…' : 'Read nRF52840 Target'}</span>
                  </button>
                </div>

                {/* Detect Result Readout */}
                {detectResult && (
                  <div
                    className={`rounded-lg border p-2.5 space-y-1.5 text-[11px] ${
                      detectResult.ok
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        : 'border-amber-200 bg-amber-50/70 text-amber-900'
                    }`}
                  >
                    <div className="font-medium flex items-center gap-1.5">
                      {detectResult.ok ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      ) : (
                        <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      )}
                      <span>{detectResult.message}</span>
                    </div>
                    {detectResult.probes.length > 0 && (
                      <div className="space-y-1 pt-1">
                        {detectResult.probes.map((p) => (
                          <button
                            key={p.serialNumber}
                            type="button"
                            onClick={() => void handlePatch({ serialNumber: p.serialNumber })}
                            className={`w-full px-2 py-1 rounded border text-left font-mono text-[10.5px] flex items-center justify-between ${
                              cfg.serialNumber === p.serialNumber
                                ? 'border-[#0070C5] bg-white text-[#0070C5]'
                                : 'border-emerald-300 bg-white/80 text-slate-800 hover:bg-white'
                            }`}
                          >
                            <span>{p.productName} ({p.connection})</span>
                            <span>SN: {p.serialNumber}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Target Read Result Readout */}
                {targetResult && (
                  <div
                    className={`rounded-lg border p-2.5 space-y-1.5 text-[11px] ${
                      targetResult.isNrf52840
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        : 'border-rose-200 bg-rose-50/70 text-rose-900'
                    }`}
                  >
                    <div className="font-medium flex items-center gap-1.5">
                      {targetResult.isNrf52840 ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                      )}
                      <span>{targetResult.message}</span>
                    </div>
                    {targetResult.connected && (
                      <div className="grid grid-cols-3 gap-2 pt-1 font-mono text-[10px]">
                        <div className="bg-white/80 border border-slate-200 rounded px-2 py-1">
                          <div className="text-slate-400">FICR PART</div>
                          <div className="font-semibold text-slate-800">{targetResult.partCode ?? '—'}</div>
                        </div>
                        <div className="bg-white/80 border border-slate-200 rounded px-2 py-1">
                          <div className="text-slate-400">VTref</div>
                          <div className="font-semibold text-slate-800">
                            {targetResult.vtrefVolts !== null ? `${targetResult.vtrefVolts.toFixed(2)} V` : '—'}
                          </div>
                        </div>
                        <div className="bg-white/80 border border-slate-200 rounded px-2 py-1">
                          <div className="text-slate-400">FLASH / RAM</div>
                          <div className="font-semibold text-slate-800">
                            {targetResult.flashKb ?? '—'}K / {targetResult.ramKb ?? '—'}K
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Section 2: nRF52840 ProMicro Hardware Resources */}
            {activeSection === 'hardware' && (
              <div className="space-y-3">
                <div className="flex items-center gap-2 pb-2 border-b border-[#E2E8F0]">
                  <Cpu className="w-4 h-4 text-[#0070C5]" />
                  <div>
                    <div className="font-semibold text-[13px] text-[#0F172A] leading-tight">
                      nRF52840 ProMicro Resources
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Hardware budget and shared peripheral base address reference.
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono text-[11px] tabular-nums">
                  <div className="p-3 rounded-lg bg-slate-50 border border-[#E2E8F0]">
                    <div className="text-[10px] text-slate-400 uppercase tracking-wide">Core</div>
                    <div className="text-slate-800 font-semibold mt-0.5">M4F 64MHz</div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 border border-[#E2E8F0]">
                    <div className="text-[10px] text-slate-400 uppercase tracking-wide">Flash</div>
                    <div className="text-slate-800 font-semibold mt-0.5">1024 KB</div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 border border-[#E2E8F0]">
                    <div className="text-[10px] text-slate-400 uppercase tracking-wide">SRAM</div>
                    <div className="text-slate-800 font-semibold mt-0.5">256 KB</div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 border border-[#E2E8F0]">
                    <div className="text-[10px] text-slate-400 uppercase tracking-wide">SAADC Pins</div>
                    <div className="text-slate-800 font-semibold mt-0.5">0.02/29/31</div>
                  </div>
                </div>

                <div className="rounded-lg border border-[#E2E8F0] bg-[#FCFDFF] p-3 space-y-2 text-[11.5px] text-slate-600 leading-relaxed">
                  <div>
                    <span className="font-semibold text-slate-800">Shared peripheral base addresses:</span>{' '}
                    <span className="font-mono text-slate-700">i2c0/spi0</span> (0x40003000) and{' '}
                    <span className="font-mono text-slate-700">i2c1/spi1</span> (0x40004000) cannot be used simultaneously with the same base address.
                  </div>
                  <div>
                    <span className="font-semibold text-slate-800">Dedicated NFC pads:</span>{' '}
                    <span className="font-mono text-slate-700">P0.09</span> and <span className="font-mono text-slate-700">P0.10</span> default to NFC-A; assigning GPIO emits <span className="font-mono text-slate-700">nfct-pins-as-gpios</span> in UICR automatically.
                  </div>
                </div>
              </div>
            )}

            {/* Section 3: External Project Workspace */}
            {activeSection === 'workspace' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#E2E8F0]">
                  <div className="flex items-center gap-2 min-w-0">
                    <FolderOpen className="w-4 h-4 text-[#0070C5] shrink-0" />
                    <div className="min-w-0">
                      <div className="font-semibold text-[13px] text-[#0F172A] leading-tight flex items-center gap-2">
                        <span className="truncate">Project Workspace</span>
                        {workspaceStatus?.outsideAppDir ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-mono text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5 shrink-0 font-normal">
                            <CheckCircle2 className="w-2.5 h-2.5" />
                            Outside App
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[10px] font-mono text-rose-700 bg-rose-50 border border-rose-200 rounded px-1.5 py-0.5 shrink-0 font-normal">
                            <XCircle className="w-2.5 h-2.5" />
                            Verify Path
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        External directory storing project files, generated code, and builds.
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onRefreshWorkspace}
                    className="text-[11px] text-[#0070C5] hover:underline flex items-center gap-1 shrink-0"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Verify</span>
                  </button>
                </div>

                <div className="space-y-1">
                  <span className="text-[11px] text-slate-500 font-medium">
                    Root Folder (stores <span className="font-mono">project.json</span>, <span className="font-mono">main.cysch</span>, generated code, and <span className="font-mono">build/</span>)
                  </span>
                  <input
                    value={currentWorkspaceInput}
                    onChange={(e) => {
                      setWorkspaceDraft(e.target.value);
                      setWorkspaceError(null);
                      setWorkspaceMsg(null);
                    }}
                    placeholder={workspaceStatus?.defaultRoot ?? ''}
                    className="w-full h-[32px] px-2.5 rounded-md border border-[#E2E8F0] font-mono text-[11px] focus:outline-none focus:border-[#0070C5]"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isSavingWorkspace}
                    onClick={async () => {
                      setIsSavingWorkspace(true);
                      setWorkspaceError(null);
                      setWorkspaceMsg(null);
                      const res = await onSaveWorkspaceRoot(currentWorkspaceInput);
                      setIsSavingWorkspace(false);
                      if (res.ok) {
                        setWorkspaceDraft(null);
                        setWorkspaceMsg('Workspace verified & saved outside app folder.');
                      } else {
                        setWorkspaceError(res.error ?? 'Invalid workspace directory.');
                      }
                    }}
                    className="h-[30px] px-3 rounded-md bg-[#0070C5] hover:bg-[#005EA6] text-white text-[11.5px] font-medium disabled:opacity-60"
                  >
                    {isSavingWorkspace ? 'Saving…' : 'Save & Verify Path'}
                  </button>
                  <button
                    type="button"
                    disabled={isSavingWorkspace || !workspaceStatus?.defaultRoot}
                    onClick={async () => {
                      if (!workspaceStatus?.defaultRoot) return;
                      setIsSavingWorkspace(true);
                      setWorkspaceError(null);
                      setWorkspaceMsg(null);
                      const res = await onSaveWorkspaceRoot(workspaceStatus.defaultRoot);
                      setIsSavingWorkspace(false);
                      if (res.ok) {
                        setWorkspaceDraft(null);
                        setWorkspaceMsg('Reset to default user profile workspace.');
                      } else {
                        setWorkspaceError(res.error ?? 'Could not reset workspace.');
                      }
                    }}
                    className="h-[30px] px-3 rounded-md border border-[#E2E8F0] bg-white hover:bg-slate-50 text-slate-700 text-[11.5px] font-medium"
                  >
                    Use Default
                  </button>
                  <button
                    type="button"
                    disabled={isSyncingWorkspace}
                    onClick={async () => {
                      setIsSyncingWorkspace(true);
                      setWorkspaceError(null);
                      setWorkspaceMsg(null);
                      try {
                        await onSyncAllWorkspace();
                        setWorkspaceMsg('All projects synced to external workspace.');
                      } finally {
                        setIsSyncingWorkspace(false);
                      }
                    }}
                    className="h-[30px] px-3 rounded-md border border-[#66A9DC] bg-[#0070C5]/[0.06] hover:bg-[#0070C5]/[0.12] text-[#0070C5] text-[11.5px] font-medium flex items-center gap-1 disabled:opacity-60"
                  >
                    {isSyncingWorkspace && <RefreshCw className="w-3 h-3 animate-spin" />}
                    <span>Sync All Projects</span>
                  </button>
                </div>

                {workspaceError && (
                  <div className="rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-800 flex items-start gap-1.5">
                    <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-rose-600" />
                    <span>{workspaceError}</span>
                  </div>
                )}
                {workspaceMsg && (
                  <div className="rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] text-emerald-800 flex items-start gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-600" />
                    <span>{workspaceMsg}</span>
                  </div>
                )}

                {workspaceStatus && (
                  <div className="rounded-lg border border-[#E2E8F0] bg-[#FCFDFF] p-3 font-mono text-[10.5px] text-slate-600 space-y-1.5">
                    <div className="truncate">
                      <span className="text-slate-400">App Dir:   </span>
                      <span className="text-slate-700">{workspaceStatus.appRoot}</span>
                    </div>
                    <div className="truncate">
                      <span className="text-slate-400">Workspace: </span>
                      <span className="text-[#0070C5] font-medium">{workspaceStatus.root}</span>
                    </div>
                    <div className="flex items-center justify-between pt-1 border-t border-slate-200/80 text-slate-500">
                      <span>
                        Folders: {workspaceStatus.projects.length} · Writable: {workspaceStatus.writable ? 'Yes' : 'No'}
                      </span>
                      {workspaceStatus.legacyInsideAppExists && (
                        <span className="text-amber-600">Legacy app/workspace exists</span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Section 4: Host Zephyr Toolchain Probe */}
            {activeSection === 'toolchain' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-[#E2E8F0]">
                  <div className="flex items-center gap-2">
                    <Terminal className="w-4 h-4 text-[#0070C5]" />
                    <div>
                      <div className="font-semibold text-[13px] text-[#0F172A] leading-tight">
                        Host Zephyr Toolchain Probe
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Verify west, CMake, Ninja, SDK paths, or download setup scripts.
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onRefreshToolchain}
                    className="text-[11px] text-[#0070C5] hover:underline flex items-center gap-1 shrink-0"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Re-check</span>
                  </button>
                </div>

                {toolchain ? (
                  <div className="rounded-lg border border-[#E2E8F0] bg-[#FCFDFF] p-3 space-y-1.5 font-mono text-[10.5px]">
                    {toolchain.tools.map((t) => (
                      <div key={t.name} className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 text-slate-700">
                          {t.found ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          ) : (
                            <XCircle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                          )}
                          {t.name}
                        </span>
                        <span className="text-slate-500 truncate max-w-[260px]">
                          {t.found ? t.version || t.path : t.required ? 'missing (required)' : 'optional'}
                        </span>
                      </div>
                    ))}
                    <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200">
                      <span className="flex items-center gap-1.5 text-slate-700">
                        {toolchain.zephyrBase ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                        )}
                        ZEPHYR_BASE
                      </span>
                      <span className="text-slate-500 truncate max-w-[260px]">
                        {toolchain.zephyrBase ?? 'not set'}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="text-[11px] text-slate-400">Inspecting host toolchain…</div>
                )}

                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <a
                    href="/api/scripts/setup-zephyr.sh"
                    className="h-[32px] px-3 rounded-md border border-[#E2E8F0] hover:bg-slate-50 text-[11px] font-mono text-slate-800 flex items-center justify-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Linux setup.sh</span>
                  </a>
                  <a
                    href="/api/scripts/setup-zephyr.ps1"
                    className="h-[32px] px-3 rounded-md border border-[#E2E8F0] hover:bg-slate-50 text-[11px] font-mono text-slate-800 flex items-center justify-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Windows setup.ps1</span>
                  </a>
                </div>
              </div>
            )}

            {/* Section 5: Grid, Routing & Build Target */}
            {activeSection === 'grid' && (
              <div className="space-y-3">
                <div className="flex items-center gap-2 pb-2 border-b border-[#E2E8F0]">
                  <Grid3x3 className="w-4 h-4 text-[#0070C5]" />
                  <div>
                    <div className="font-semibold text-[13px] text-[#0F172A] leading-tight">
                      Grid &amp; Routing Options
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Canvas grid behavior, snapping, and HWMv2 Zephyr build target.
                    </div>
                  </div>
                </div>

                <div className="space-y-2.5">
                  {onChangeBoardTarget && (
                    <label className="flex items-center justify-between gap-3 p-2.5 rounded-lg border border-[#E2E8F0] bg-[#FCFDFF]">
                      <div>
                        <div className="text-slate-800 font-medium">Zephyr Board Target (HWMv2)</div>
                        <div className="text-[10.5px] text-slate-500">Passed directly to <span className="font-mono">west build -b</span>.</div>
                      </div>
                      <select
                        value={boardTarget}
                        onChange={(e) =>
                          onChangeBoardTarget(e.target.value as 'nrf52840dk/nrf52840' | 'nice_nano@2.0.0/nrf52840')
                        }
                        className="h-[30px] px-2.5 rounded-md border border-[#E2E8F0] bg-white font-mono text-[11px] focus:outline-none focus:border-[#0070C5]"
                      >
                        <option value="nrf52840dk/nrf52840">nrf52840dk/nrf52840</option>
                        <option value="nice_nano@2.0.0/nrf52840">nice_nano@2.0.0/nrf52840</option>
                      </select>
                    </label>
                  )}

                  <label className="flex items-center justify-between cursor-pointer p-2.5 rounded-lg border border-[#E2E8F0] bg-[#FCFDFF]">
                    <div>
                      <div className="text-slate-800 font-medium">Show 16px orthogonal dot grid</div>
                      <div className="text-[10.5px] text-slate-500">Visual alignment dots across the schematic canvas.</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={showGrid}
                      onChange={onToggleGrid}
                      className="rounded border-slate-300 accent-[#0070C5]"
                    />
                  </label>

                  <label className="flex items-center justify-between cursor-pointer p-2.5 rounded-lg border border-[#E2E8F0] bg-[#FCFDFF]">
                    <div>
                      <div className="text-slate-800 font-medium">Snap blocks to 16px grid</div>
                      <div className="text-[10.5px] text-slate-500">Locks dragged components and tracks to exact grid increments.</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={snapToGrid}
                      onChange={onToggleSnap}
                      className="rounded border-slate-300 accent-[#0070C5]"
                    />
                  </label>
                </div>

                <div className="text-[11px] text-slate-500 pt-1">
                  Orthogonal Manhattan routing with live overlap checking and crossing jump markers is always enabled.
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Fixed footer */}
        <div className="px-4 py-2.5 border-t border-[#E2E8F0] bg-[#F8FAFC] flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="h-[30px] px-4 rounded-md bg-[#0070C5] hover:bg-[#005EA6] text-white text-[12px] font-medium"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
