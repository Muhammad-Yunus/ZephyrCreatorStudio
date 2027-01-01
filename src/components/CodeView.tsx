import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, Check, Copy, Download, FileCode2, RefreshCw, Search, X } from 'lucide-react';
import type { GenerateCodeResponse, SchematicNode } from '../types/schematic';

interface CodeViewProps {
  generated: GenerateCodeResponse | null;
  isGenerating: boolean;
  isStale?: boolean;
  nodes?: SchematicNode[];
  onJumpToNode?: (nodeId: string) => void;
  onRegenerate: () => void;
}

const C_KEYWORDS = new Set([
  'auto', 'bool', 'break', 'case', 'char', 'const', 'constexpr', 'continue', 'default', 'do',
  'double', 'else', 'enum', 'extern', 'false', 'float', 'for', 'goto', 'if', 'inline', 'int',
  'int8_t', 'int16_t', 'int32_t', 'int64_t', 'long', 'namespace', 'nullptr', 'return', 'short',
  'signed', 'sizeof', 'static', 'struct', 'switch', 'true', 'typedef', 'uint8_t', 'uint16_t',
  'uint32_t', 'uint64_t', 'unsigned', 'using', 'void', 'volatile', 'while', 'size_t', 'atomic_t',
]);

const ZEPHYR_CALLS = /^(?:LOG_(?:INF|WRN|ERR|DBG)|k_[a-z0-9_]+|gpio_[a-z0-9_]+|pwm_[a-z0-9_]+|adc_[a-z0-9_]+|i2c_[a-z0-9_]+|spi_[a-z0-9_]+|uart_[a-z0-9_]+|bt_[a-z0-9_]+|nrfx_[a-z0-9_]+|atomic_[a-z0-9_]+|DT_[A-Z0-9_]+|CONFIG_[A-Z0-9_]+)$/;

function detectLang(path: string): 'c' | 'dts' | 'conf' | 'cmake' | 'yaml' | 'md' | 'plain' {
  const lower = path.toLowerCase();
  if (/\.(c|cc|cpp|cxx|h|hpp)$/.test(lower)) return 'c';
  if (/\.(overlay|dts|dtsi)$/.test(lower)) return 'dts';
  if (/\.conf$/.test(lower)) return 'conf';
  if (lower.endsWith('cmakelists.txt') || lower.endsWith('.cmake')) return 'cmake';
  if (/\.(yml|yaml)$/.test(lower)) return 'yaml';
  if (/\.md$/.test(lower)) return 'md';
  return 'plain';
}

function renderCTokens(line: string, keyPrefix: string): ReactNode[] {
  const trimmed = line.trimStart();
  if (trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')) {
    return [<span key={`${keyPrefix}-c`} className="text-slate-400 italic">{line}</span>];
  }
  if (trimmed.startsWith('#')) {
    const m = line.match(/^(\s*#[a-z]+)(.*)$/i);
    if (m) {
      return [
        <span key={`${keyPrefix}-p1`} className="text-indigo-700 font-medium">{m[1]}</span>,
        <span key={`${keyPrefix}-p2`} className="text-emerald-700">{m[2]}</span>,
      ];
    }
    return [<span key={`${keyPrefix}-p`} className="text-indigo-700">{line}</span>];
  }

  const out: ReactNode[] = [];
  const tokenRe = /(\/\/.*$|\/\*.*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|0x[0-9a-fA-F]+|\b\d+(?:\.\d+)?[uUlLfF]*\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;
  let lastIdx = 0;
  let idx = 0;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(line)) !== null) {
    if (m.index > lastIdx) {
      out.push(line.slice(lastIdx, m.index));
    }
    const tok = m[0];
    if (tok.startsWith('//') || tok.startsWith('/*')) {
      out.push(<span key={`${keyPrefix}-${idx++}`} className="text-slate-400 italic">{tok}</span>);
    } else if (tok.startsWith('"') || tok.startsWith("'")) {
      out.push(<span key={`${keyPrefix}-${idx++}`} className="text-emerald-700">{tok}</span>);
    } else if (/^(?:0x|\d)/.test(tok)) {
      out.push(<span key={`${keyPrefix}-${idx++}`} className="text-amber-700">{tok}</span>);
    } else if (C_KEYWORDS.has(tok)) {
      out.push(<span key={`${keyPrefix}-${idx++}`} className="text-violet-700 font-medium">{tok}</span>);
    } else if (ZEPHYR_CALLS.test(tok)) {
      out.push(<span key={`${keyPrefix}-${idx++}`} className="text-sky-700 font-medium">{tok}</span>);
    } else {
      out.push(tok);
    }
    lastIdx = m.index + tok.length;
  }
  if (lastIdx < line.length) {
    out.push(line.slice(lastIdx));
  }
  return out;
}

function renderLineTokens(line: string, lang: ReturnType<typeof detectLang>, keyPrefix: string): ReactNode {
  if (!line) return ' ';
  if (lang === 'c' || lang === 'dts') {
    if (lang === 'dts') {
      const trimmed = line.trimStart();
      if (trimmed.startsWith('&') || /^[a-z0-9_,-]+\s*\{/.test(trimmed)) {
        return <span className="text-sky-800 font-medium">{line}</span>;
      }
      if (trimmed.includes('=') && !trimmed.startsWith('//') && !trimmed.startsWith('/*')) {
        const eq = line.indexOf('=');
        return (
          <>
            <span className="text-violet-700">{line.slice(0, eq)}</span>
            <span>=</span>
            <span className="text-emerald-700">{line.slice(eq + 1)}</span>
          </>
        );
      }
    }
    return renderCTokens(line, keyPrefix);
  }
  if (lang === 'conf') {
    const trimmed = line.trimStart();
    if (trimmed.startsWith('#')) return <span className="text-slate-400 italic">{line}</span>;
    const eq = line.indexOf('=');
    if (eq > 0) {
      return (
        <>
          <span className="text-sky-700 font-medium">{line.slice(0, eq)}</span>
          <span>=</span>
          <span className="text-emerald-700">{line.slice(eq + 1)}</span>
        </>
      );
    }
    return line;
  }
  if (lang === 'cmake' || lang === 'yaml') {
    const trimmed = line.trimStart();
    if (trimmed.startsWith('#')) return <span className="text-slate-400 italic">{line}</span>;
    if (lang === 'yaml') {
      const colon = line.indexOf(':');
      if (colon > 0) {
        return (
          <>
            <span className="text-sky-700 font-medium">{line.slice(0, colon)}</span>
            <span>:</span>
            <span className="text-emerald-700">{line.slice(colon + 1)}</span>
          </>
        );
      }
    }
    const fn = line.match(/^(\s*[a-z_][a-z0-9_]*)(\(.*)$/i);
    if (lang === 'cmake' && fn) {
      return (
        <>
          <span className="text-violet-700 font-medium">{fn[1]}</span>
          <span>{fn[2]}</span>
        </>
      );
    }
    return line;
  }
  if (lang === 'md') {
    if (line.startsWith('#')) return <span className="text-sky-800 font-semibold">{line}</span>;
    if (line.trimStart().startsWith('- ')) return <span className="text-slate-700">{line}</span>;
    return line;
  }
  return line;
}

export function CodeView({
  generated,
  isGenerating,
  isStale = false,
  nodes = [],
  onJumpToNode,
  onRegenerate,
}: CodeViewProps) {
  const [selectedPath, setSelectedPath] = useState<string>('src/main.cpp');
  const [copied, setCopied] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);

  const files = generated?.files ?? [];
  const activeFile = files.find((f) => f.path === selectedPath) ?? files[0];
  const lang = activeFile ? detectLang(activeFile.path) : 'plain';

  const lines = useMemo(() => (activeFile ? activeFile.content.split('\n') : []), [activeFile]);
  const queryLower = searchQuery.trim().toLowerCase();
  const matchCount = useMemo(() => {
    if (!queryLower) return 0;
    return lines.reduce((acc, l) => acc + (l.toLowerCase().includes(queryLower) ? 1 : 0), 0);
  }, [lines, queryLower]);

  // Pre-build longest-first node matcher so clicking any line referencing a block jumps straight to Design view
  const searchableNodes = useMemo(
    () =>
      nodes
        .filter((n) => n.instanceName && n.instanceName.trim().length >= 2)
        .sort((a, b) => b.instanceName.length - a.instanceName.length)
        .map((n) => ({
          id: n.id,
          name: n.instanceName,
          lower: n.instanceName.toLowerCase(),
        })),
    [nodes]
  );

  const findLinkedNode = (line: string): { id: string; name: string } | null => {
    if (!onJumpToNode || searchableNodes.length === 0) return null;
    const lower = line.toLowerCase();
    for (const candidate of searchableNodes) {
      if (lower.includes(candidate.lower)) return { id: candidate.id, name: candidate.name };
    }
    return null;
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && activeFile) {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeFile]);

  const handleCopy = async () => {
    if (!activeFile) return;
    try {
      await navigator.clipboard.writeText(activeFile.content);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = activeFile.content;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const handleDownloadFile = () => {
    if (!activeFile) return;
    const blob = new Blob([activeFile.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = activeFile.path.replace(/\//g, '__');
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex-1 h-full bg-white flex overflow-hidden">
      {/* File Tree Sidebar */}
      <aside className="w-[260px] border-r border-[#E2E8F0] bg-[#FCFDFF] flex flex-col shrink-0">
        <div className="px-3.5 py-3 border-b border-[#E2E8F0] flex items-center justify-between">
          <span className="text-[12px] font-semibold text-[#0F172A]">Generated Firmware</span>
          <button
            onClick={onRegenerate}
            disabled={isGenerating}
            className={`h-[24px] px-2 rounded border text-[11px] font-medium flex items-center gap-1 ${
              isStale
                ? 'border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800'
                : 'border-[#E2E8F0] bg-white hover:bg-slate-50 text-slate-700'
            }`}
          >
            <RefreshCw className={`w-3 h-3 ${isGenerating ? 'animate-spin' : ''}`} />
            <span>{isStale ? 'Resync' : 'Sync'}</span>
          </button>
        </div>

        {isStale && (
          <div className="mx-2 mt-2 px-2.5 py-1.5 rounded-md bg-amber-50 border border-amber-200 text-[10.5px] text-amber-800 flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600" />
            <span>Out of sync — click Resync</span>
          </div>
        )}

        <div className="p-2 space-y-0.5 overflow-y-auto flex-1">
          {files.length === 0 ? (
            <div className="p-3 text-[12px] text-slate-500 leading-relaxed">
              Click <strong>Sync</strong> or <strong>Generate Code</strong> to synthesize Zephyr C/C++ firmware from your schematic.
            </div>
          ) : (
            files.map((f) => (
              <button
                key={f.path}
                onClick={() => setSelectedPath(f.path)}
                className={`w-full text-left px-2.5 py-2 rounded-md flex items-center gap-2 transition-colors ${
                  activeFile?.path === f.path
                    ? 'bg-[#E0F2FE]/70 text-[#0F172A]'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <FileCode2 className="w-3.5 h-3.5 shrink-0 text-slate-500" />
                <div className="min-w-0">
                  <div className="font-mono text-[11px] font-medium truncate">{f.path}</div>
                  <div className="text-[10px] text-slate-400 truncate">{f.description}</div>
                </div>
              </button>
            ))
          )}
        </div>

        {generated && (
          <div className="p-3 border-t border-[#E2E8F0] bg-white text-[11px] text-slate-500 space-y-1 tabular-nums">
            <div className="flex justify-between">
              <span>Peripherals</span>
              <span className="font-mono text-slate-800">{generated.summary.peripherals}</span>
            </div>
            <div className="flex justify-between">
              <span>Active Pins</span>
              <span className="font-mono text-slate-800">{generated.summary.activePins}</span>
            </div>
            <div className="flex justify-between">
              <span>Est. Flash (approx.)</span>
              <span className="font-mono text-slate-800">
                {generated.summary.flashEstimateBytes.toLocaleString()} B
              </span>
            </div>
          </div>
        )}
      </aside>

      {/* Code Viewer Pane */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden bg-white">
        {activeFile ? (
          <>
            <div className="h-[42px] px-4 border-b border-[#E2E8F0] flex items-center justify-between gap-2 bg-[#F8FAFC] shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-mono text-[12px] font-semibold text-[#0F172A] truncate">
                  {activeFile.path}
                </span>
                <span className="text-[11px] text-slate-400">·</span>
                <span className="text-[11.5px] text-slate-500 truncate hidden md:inline">{activeFile.description}</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <div className="relative flex items-center">
                  <Search className="w-3 h-3 text-slate-400 absolute left-2 pointer-events-none" />
                  <input
                    ref={searchInputRef}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Find (Ctrl+F)…"
                    className="h-[28px] w-[150px] pl-6 pr-6 rounded border border-[#E2E8F0] bg-white text-[11px] font-mono text-slate-700 focus:outline-none focus:border-sky-400"
                  />
                  {searchQuery && (
                    <button
                      onClick={() => setSearchQuery('')}
                      className="absolute right-1.5 text-slate-400 hover:text-slate-700"
                      title="Clear search"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
                {queryLower && (
                  <span className="text-[10.5px] font-mono text-slate-500 tabular-nums px-1">
                    {matchCount} line{matchCount === 1 ? '' : 's'}
                  </span>
                )}
                <button
                  onClick={handleCopy}
                  className="h-[28px] px-2.5 rounded border border-[#E2E8F0] bg-white hover:bg-slate-50 text-[11.5px] font-medium text-slate-700 flex items-center gap-1.5"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
                <button
                  onClick={handleDownloadFile}
                  className="h-[28px] px-2.5 rounded border border-[#E2E8F0] bg-white hover:bg-slate-50 text-[11.5px] font-medium text-slate-700 flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-auto p-4 bg-[#FCFDFF]">
              <pre className="font-mono text-[12px] leading-[1.6] text-slate-800 whitespace-pre">
                <code>
                  {lines.map((line, idx) => {
                    const isMatch = Boolean(queryLower && line.toLowerCase().includes(queryLower));
                    const linkedNode = findLinkedNode(line);
                    return (
                      <div
                        key={idx}
                        onClick={linkedNode && onJumpToNode ? () => onJumpToNode(linkedNode.id) : undefined}
                        title={linkedNode ? `Jump to block "${linkedNode.name}" on canvas` : undefined}
                        className={`flex px-1 rounded-sm ${
                          isMatch ? 'bg-amber-100/90' : 'hover:bg-slate-100/70'
                        } ${linkedNode && onJumpToNode ? 'cursor-pointer group' : ''}`}
                      >
                        <span className="w-10 text-right pr-4 text-slate-400 select-none shrink-0 tabular-nums">
                          {idx + 1}
                        </span>
                        <span className="flex-1 text-slate-800">
                          {renderLineTokens(line, lang, `L${idx}`)}
                        </span>
                        {linkedNode && onJumpToNode && (
                          <span className="ml-3 text-[10px] text-sky-600 opacity-0 group-hover:opacity-100 transition-opacity select-none shrink-0">
                            ↗ {linkedNode.name}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </code>
              </pre>
            </div>
          </>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <FileCode2 className="w-10 h-10 text-slate-300 mb-3" />
            <h3 className="text-[14px] font-semibold text-[#0F172A]">No generated firmware yet</h3>
            <p className="text-[12px] text-slate-500 mt-1 max-w-[340px]">
              Synthesize 1:1 Zephyr C/C++ source, DeviceTree overlay, and header definitions directly from your schematic.
            </p>
            <button
              onClick={onRegenerate}
              className="mt-4 h-[34px] px-4 rounded-md bg-[#0F172A] text-white text-[12px] font-medium hover:bg-[#1E293B]"
            >
              Generate Zephyr C/C++ Code
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
