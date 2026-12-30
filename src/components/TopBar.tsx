import { useState, useRef, useEffect, useMemo } from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  Code2,
  Cpu,
  Download,
  FolderOpen,
  LayoutGrid,
  Settings,
  Zap,
  Loader2,
  TerminalSquare,
  FileCode2,
} from 'lucide-react';
import { TARGET_BOARD_NAME } from '../data/componentLibrary';
import {
  EXAMPLE_CATEGORIES,
  type ExampleCategory,
  type PresetExampleMeta,
} from '../data/examples';
import type { WorkspaceTab } from '../types/schematic';

interface TopBarProps {
  projectName: string;
  filename: string;
  activeTab: WorkspaceTab;
  isBuilding: boolean;
  isSaving: boolean;
  isLoadingExample?: boolean;
  examples: PresetExampleMeta[];
  onChangeTab: (tab: WorkspaceTab) => void;
  onGenerateCode: () => void;
  onBuild: () => void;
  onBuildAndGenerate: () => void;
  onCleanBuild: () => void;
  onOpenFlash: () => void;
  onOpenExport: () => void;
  onOpenProjects: () => void;
  onOpenSettings: () => void;
  onLoadExample: (exampleId: string) => void;
}

export function TopBar({
  projectName,
  filename,
  activeTab,
  isBuilding,
  isSaving,
  isLoadingExample = false,
  examples,
  onChangeTab,
  onGenerateCode,
  onBuild,
  onBuildAndGenerate,
  onCleanBuild,
  onOpenFlash,
  onOpenExport,
  onOpenProjects,
  onOpenSettings,
  onLoadExample,
}: TopBarProps) {
  const [buildMenuOpen, setBuildMenuOpen] = useState(false);
  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const [examplesSubmenuOpen, setExamplesSubmenuOpen] = useState(false);
  const [activeExampleCat, setActiveExampleCat] = useState<ExampleCategory>('Basic');

  const buildRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (buildRef.current && !buildRef.current.contains(e.target as Node)) {
        setBuildMenuOpen(false);
      }
      if (fileRef.current && !fileRef.current.contains(e.target as Node)) {
        setFileMenuOpen(false);
        setExamplesSubmenuOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setBuildMenuOpen(false);
        setFileMenuOpen(false);
        setExamplesSubmenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onEsc);
    };
  }, []);

  const visibleExamples = useMemo(
    () => examples.filter((ex) => ex.category === activeExampleCat),
    [examples, activeExampleCat]
  );

  return (
    <header className="relative h-[52px] bg-gradient-to-r from-[#0070C5] via-[#0070C5] to-[#9454DB] border-b border-[#005191]/60 px-3.5 flex items-center justify-between gap-2 shrink-0 select-none z-40 shadow-[0_1px_4px_rgba(0,78,138,0.2)]">
      {/* Left Zone: Logo, File Menu (w/ Examples submenu), Breadcrumb, Fixed Target Badge */}
      <div className="flex items-center gap-2 min-w-0">
        <button
          onClick={() => onChangeTab('design')}
          className="flex items-center gap-2 shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/80 rounded-md"
          title="Zephyr Creator Studio"
        >
          <div className="w-7 h-7 rounded-[7px] bg-white shadow-[0_1px_3px_rgba(0,0,0,0.18)] flex items-center justify-center shrink-0">
            <svg width="17" height="17" viewBox="0 0 64 64" fill="none" aria-hidden="true">
              <defs>
                <linearGradient id="z-logo-grad" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
                  <stop offset="0%" stopColor="#0070C5" />
                  <stop offset="100%" stopColor="#9454DB" />
                </linearGradient>
              </defs>
              <path d="M15 17 H49 L21 47 H49" stroke="url(#z-logo-grad)" strokeWidth="8.5" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="15" cy="17" r="5" fill="#338DD1" />
              <circle cx="49" cy="47" r="5" fill="#7929D2" />
            </svg>
          </div>
          <span className="text-[13.5px] font-bold tracking-[-0.015em] text-white whitespace-nowrap">
            Zephyr <span className="text-[#7DD2F7]">Creator</span> <span className="text-white/90 font-semibold">Studio</span>
          </span>
        </button>

        {/* File Menu with cascading Examples submenu */}
        <div className="relative shrink-0" ref={fileRef}>
          <button
            type="button"
            onClick={() => {
              setFileMenuOpen((v) => {
                if (v) setExamplesSubmenuOpen(false);
                return !v;
              });
            }}
            aria-haspopup="menu"
            aria-expanded={fileMenuOpen}
            className={`h-[30px] px-2.5 rounded-md border text-[12px] font-medium flex items-center gap-1 whitespace-nowrap transition-colors ${
              fileMenuOpen
                ? 'border-white bg-white text-[#0070C5]'
                : 'border-white/25 bg-white/15 text-white hover:bg-white/25 hover:border-white/40'
            }`}
          >
            {isLoadingExample && (
              <Loader2 className={`w-3 h-3 animate-spin ${fileMenuOpen ? 'text-[#0070C5]' : 'text-[#7DD2F7]'}`} />
            )}
            <span>File</span>
            <ChevronDown
              className={`w-3.5 h-3.5 ${fileMenuOpen ? 'text-[#0070C5]' : 'text-white/80'}`}
              strokeWidth={1.75}
            />
          </button>

          {fileMenuOpen && (
            <div
              role="menu"
              className="absolute left-0 top-[34px] w-[228px] bg-white border border-[#E2E8F0] rounded-lg shadow-lg py-1 z-50"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setFileMenuOpen(false);
                  setExamplesSubmenuOpen(false);
                  onOpenProjects();
                }}
                className="w-full px-3 py-1.5 text-left text-[12px] text-slate-700 hover:bg-slate-50 flex items-center gap-2"
              >
                <FolderOpen className="w-3.5 h-3.5 text-slate-500" />
                <span>Open / Manage Projects…</span>
              </button>

              {/* Examples submenu trigger */}
              <div
                className="relative"
                onMouseEnter={() => setExamplesSubmenuOpen(true)}
              >
                <button
                  type="button"
                  role="menuitem"
                  aria-haspopup="menu"
                  aria-expanded={examplesSubmenuOpen}
                  onClick={() => setExamplesSubmenuOpen((v) => !v)}
                  className={`w-full px-3 py-1.5 text-left text-[12px] flex items-center justify-between gap-2 transition-colors ${
                    examplesSubmenuOpen ? 'bg-[#0070C5]/10 text-[#0070C5]' : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <BookOpen className="w-3.5 h-3.5 text-[#0070C5]" />
                    <span>Examples</span>
                  </span>
                  <span className="flex items-center gap-1 text-[10.5px] font-mono text-slate-400">
                    <span>{examples.length}</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </span>
                </button>

                {examplesSubmenuOpen && (
                  <div
                    role="menu"
                    className="absolute left-[calc(100%+4px)] top-[-5px] w-[520px] max-w-[calc(100vw-240px)] bg-white border border-[#E2E8F0] rounded-lg shadow-xl overflow-hidden flex z-50"
                  >
                    {/* Categories column */}
                    <div className="w-[172px] shrink-0 bg-[#F8FAFC] border-r border-[#E2E8F0] py-1.5 px-1.5 space-y-0.5">
                      <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        Categories
                      </div>
                      {EXAMPLE_CATEGORIES.map((cat) => {
                        const count = examples.filter((e) => e.category === cat).length;
                        const active = cat === activeExampleCat;
                        return (
                          <button
                            key={cat}
                            type="button"
                            onMouseEnter={() => setActiveExampleCat(cat)}
                            onClick={() => setActiveExampleCat(cat)}
                            className={`w-full px-2 py-1.5 rounded-md text-left text-[11.5px] flex items-center justify-between gap-1 transition-colors ${
                              active
                                ? 'bg-white text-[#0F172A] font-medium shadow-sm border border-[#E2E8F0]'
                                : 'text-slate-600 hover:bg-slate-100 border border-transparent'
                            }`}
                          >
                            <span className="truncate">{cat}</span>
                            <span className="text-[10px] font-mono text-slate-400 shrink-0">{count}</span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Examples list column */}
                    <div className="flex-1 min-w-0 max-h-[410px] overflow-y-auto p-1.5 space-y-1">
                      <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 flex items-center justify-between">
                        <span>{activeExampleCat}</span>
                        <span className="font-mono normal-case font-normal">nRF52840 ProMicro</span>
                      </div>
                      {visibleExamples.map((ex) => (
                        <button
                          key={ex.id}
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setFileMenuOpen(false);
                            setExamplesSubmenuOpen(false);
                            onLoadExample(ex.id);
                          }}
                          className="w-full text-left px-2.5 py-2 rounded-md border border-transparent hover:border-sky-200 hover:bg-sky-50/60 transition-colors"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[12px] font-semibold text-[#0F172A] truncate">
                              {ex.name}
                            </span>
                            <span
                              className={`text-[9.5px] font-mono shrink-0 ${
                                ex.difficulty === 'Beginner'
                                  ? 'text-emerald-700'
                                  : ex.difficulty === 'Intermediate'
                                  ? 'text-sky-700'
                                  : 'text-indigo-700'
                              }`}
                            >
                              {ex.difficulty}
                            </span>
                          </div>
                          <div className="text-[10.5px] text-slate-500 mt-0.5 leading-snug">
                            {ex.description}
                          </div>
                          <div className="mt-1 text-[9.5px] font-mono text-slate-400 flex items-center gap-2">
                            <span>{ex.blocksCount} blocks</span>
                            <span>·</span>
                            <span>{ex.pinsCount} pins</span>
                            <span>·</span>
                            <span className="truncate">{ex.uses.slice(0, 4).join(', ')}</span>
                          </div>
                        </button>
                      ))}
                      {visibleExamples.length === 0 && (
                        <div className="px-3 py-6 text-center text-[11.5px] text-slate-400">
                          Loading examples…
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="my-1 border-t border-slate-100" />

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setFileMenuOpen(false);
                  setExamplesSubmenuOpen(false);
                  onOpenExport();
                }}
                className="w-full px-3 py-1.5 text-left text-[12px] text-slate-700 hover:bg-slate-50 flex items-center gap-2"
              >
                <Download className="w-3.5 h-3.5 text-slate-500" />
                <span>Export west-ready ZIP…</span>
              </button>
            </div>
          )}
        </div>

        <div className="hidden xl:flex items-center gap-1.5 text-[12px] text-white/75 min-w-0">
          <span className="text-white/40">/</span>
          <span className="truncate max-w-[140px] font-medium text-white/90 whitespace-nowrap" title={projectName}>
            {projectName}
          </span>
          <span className="text-white/40">/</span>
          <span className="font-mono text-[11.5px] text-white whitespace-nowrap">{filename}</span>
          {isSaving && (
            <span className="text-[10.5px] text-[#7DD2F7] ml-1 whitespace-nowrap">Saving…</span>
          )}
        </div>

        {/* Dedicated Target Hardware Badge (nRF52840 ProMicro only) */}
        <div
          className="ml-0.5 h-[30px] px-2.5 rounded-md border border-white/25 bg-white/15 text-[12px] font-medium text-white flex items-center gap-1.5 whitespace-nowrap shrink-0"
          title="Dedicated target hardware: nRF52840 Pro Micro (nice!nano v2 / SuperMini compatible)"
        >
          <Cpu className="w-3.5 h-3.5 text-[#7DD2F7] shrink-0" strokeWidth={1.75} />
          <span className="font-mono text-[11.5px]">{TARGET_BOARD_NAME}</span>
        </div>
      </div>

      {/* Center Zone: Segmented Tab Switcher */}
      <nav
        aria-label="Workspace views"
        className="flex items-center p-[2px] rounded-md border border-white/20 bg-black/15 shrink-0"
      >
        <button
          onClick={() => onChangeTab('design')}
          className={`h-[26px] px-2.5 rounded-[4px] text-[12px] font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
            activeTab === 'design'
              ? 'bg-white text-[#0070C5] shadow-[0_1px_2px_rgba(0,0,0,0.18)] font-semibold'
              : 'text-white/85 hover:text-white hover:bg-white/15'
          }`}
        >
          <LayoutGrid className="w-3.5 h-3.5" strokeWidth={1.75} />
          <span>Design</span>
        </button>
        <button
          onClick={() => onChangeTab('pin-planner')}
          className={`h-[26px] px-2.5 rounded-[4px] text-[12px] font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
            activeTab === 'pin-planner'
              ? 'bg-white text-[#0070C5] shadow-[0_1px_2px_rgba(0,0,0,0.18)] font-semibold'
              : 'text-white/85 hover:text-white hover:bg-white/15'
          }`}
        >
          <Cpu className="w-3.5 h-3.5" strokeWidth={1.75} />
          <span>Pin Planner</span>
        </button>
        <button
          onClick={() => onChangeTab('code')}
          className={`h-[26px] px-2.5 rounded-[4px] text-[12px] font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
            activeTab === 'code'
              ? 'bg-white text-[#0070C5] shadow-[0_1px_2px_rgba(0,0,0,0.18)] font-semibold'
              : 'text-white/85 hover:text-white hover:bg-white/15'
          }`}
        >
          <FileCode2 className="w-3.5 h-3.5" strokeWidth={1.75} />
          <span>Code</span>
        </button>
      </nav>

      {/* Right Zone: Unique Non-Duplicate Actions */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          onClick={onGenerateCode}
          className="h-[30px] px-2.5 rounded-md border border-white/25 bg-white/15 hover:bg-white/25 hover:border-white/40 text-[12px] font-medium text-white flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
        >
          <Code2 className="w-3.5 h-3.5 text-[#7DD2F7]" strokeWidth={1.75} />
          <span className="hidden lg:inline">Generate Code</span>
        </button>

        <div className="relative flex items-center shrink-0" ref={buildRef}>
          <button
            onClick={onBuild}
            disabled={isBuilding}
            className="h-[30px] px-3 rounded-l-md bg-white hover:bg-[#F0F7FD] disabled:opacity-75 text-[#0070C5] text-[12px] font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors shadow-[0_1px_2px_rgba(0,0,0,0.18)]"
          >
            {isBuilding && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>Build (Zephyr C/C++)</span>
          </button>
          <button
            onClick={() => setBuildMenuOpen((v) => !v)}
            aria-label="Build options"
            className="h-[30px] w-[24px] rounded-r-md bg-white hover:bg-[#F0F7FD] border-l border-[#66A9DC]/45 text-[#0070C5] flex items-center justify-center shrink-0 transition-colors shadow-[0_1px_2px_rgba(0,0,0,0.18)]"
          >
            <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.85} />
          </button>

          {buildMenuOpen && (
            <div className="absolute right-0 top-[34px] w-[224px] bg-white border border-[#E2E8F0] rounded-lg shadow-lg py-1 z-50">
              <button
                onClick={() => {
                  setBuildMenuOpen(false);
                  onBuildAndGenerate();
                }}
                className="w-full px-3 py-1.5 text-left text-[12px] text-slate-700 hover:bg-[#0070C5]/6 hover:text-[#0070C5] flex items-center gap-2"
              >
                <Code2 className="w-3.5 h-3.5 text-[#0070C5]" />
                <span>Sync Code &amp; Build</span>
              </button>
              <button
                onClick={() => {
                  setBuildMenuOpen(false);
                  onCleanBuild();
                }}
                className="w-full px-3 py-1.5 text-left text-[12px] text-slate-700 hover:bg-[#0070C5]/6 hover:text-[#0070C5] flex items-center gap-2 border-t border-slate-100 mt-0.5 pt-1.5"
              >
                <TerminalSquare className="w-3.5 h-3.5 text-[#338DD1]" />
                <span>Pristine rebuild (-p always)</span>
              </button>
            </div>
          )}
        </div>

        <button
          onClick={onOpenFlash}
          title="Flash nRF52840 Pro Micro via J-Link SWD"
          className="h-[30px] px-2.5 rounded-md border border-white/30 bg-[#7929D2] hover:bg-[#641DB3] text-[12px] font-medium text-white flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors shadow-[0_1px_3px_rgba(0,0,0,0.2)]"
        >
          <Zap className="w-3.5 h-3.5 text-[#7DD2F7]" strokeWidth={2} />
          <span className="hidden lg:inline">Flash (J-Link SWD)</span>
        </button>

        <button
          onClick={onOpenSettings}
          title="Settings — J-Link SWD & Host Toolchain"
          aria-label="Settings — J-Link SWD and Host Toolchain"
          className="h-[30px] w-[30px] rounded-md border border-white/25 bg-white/15 hover:bg-white/25 hover:border-white/40 text-white flex items-center justify-center shrink-0 transition-colors"
        >
          <Settings className="w-3.5 h-3.5" strokeWidth={1.75} />
        </button>
      </div>
    </header>
  );
}
