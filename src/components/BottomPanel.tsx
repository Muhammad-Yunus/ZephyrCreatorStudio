import { useState, useRef, useEffect, useCallback } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  Info,
  Loader2,
  Play,
  Plug,
  Send,
  Square,
  Terminal,
  Trash2,
  Unplug,
  Usb,
  XCircle,
} from 'lucide-react';
import type { BottomTab, ErcProblem } from '../types/schematic';

interface BottomPanelProps {
  activeTab: BottomTab;
  height: number;
  onChangeHeight: (nextHeight: number) => void;
  terminalLogs: string[];
  outputSummary: string[];
  problems: ErcProblem[];
  flashBytes: number;
  flashPercent: number;
  sramBytes: number;
  sramPercent: number;
  statusMessage: string;
  toolchainReady: boolean;
  isBuilding?: boolean;
  buildStatus?: 'idle' | 'building' | 'success' | 'failed' | 'cancelled';
  buildDurationMs?: number | null;
  onCancelBuild?: () => void;
  onChangeTab: (tab: BottomTab) => void;
  onSelectProblemNode: (nodeId?: string) => void;
}

type LineEndingMode = 'crlf' | 'lf' | 'cr' | 'none';

interface SerialEntry {
  id: number;
  ts: string;
  dir: 'rx' | 'tx' | 'sys' | 'err';
  text: string;
}

interface TelemetrySample {
  key: string;
  value: number;
  ts: string;
}

interface WebSerialPortLike {
  open: (options: { baudRate: number }) => Promise<void>;
  close: () => Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  getInfo?: () => { usbVendorId?: number; usbProductId?: number };
}

const BAUD_RATES = [9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600];

const LINE_ENDING_MAP: Record<LineEndingMode, string> = {
  crlf: '\r\n',
  lf: '\n',
  cr: '\r',
  none: '',
};

function formatNowTs(): string {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const ms = String(d.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

export function BottomPanel({
  activeTab,
  height,
  onChangeHeight,
  terminalLogs,
  outputSummary,
  problems,
  flashBytes,
  flashPercent,
  sramBytes,
  sramPercent,
  statusMessage,
  toolchainReady,
  isBuilding = false,
  buildStatus = 'idle',
  buildDurationMs = null,
  onCancelBuild,
  onChangeTab,
  onSelectProblemNode,
}: BottomPanelProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [resizingHeight, setResizingHeight] = useState(false);

  // Shared real Web Serial state (used by Serial tab + Live Telemetry parser)
  const [baudRate, setBaudRate] = useState<number>(115200);
  const [lineEnding, setLineEnding] = useState<LineEndingMode>('crlf');
  const [autoscroll, setAutoscroll] = useState(true);
  const [terminalAutoscroll, setTerminalAutoscroll] = useState(true);
  const [showTimestamps, setShowTimestamps] = useState(true);
  const [serialConnected, setSerialConnected] = useState(false);
  const [serialConnecting, setSerialConnecting] = useState(false);
  const [portLabel, setPortLabel] = useState<string>('');
  const [serialEntries, setSerialEntries] = useState<SerialEntry[]>([]);
  const [serialError, setSerialError] = useState<string | null>(null);
  const [txInput, setTxInput] = useState('');
  const [txHistory, setTxHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState<number>(-1);
  const [telemetrySamples, setTelemetrySamples] = useState<Record<string, TelemetrySample[]>>({});

  const entrySeqRef = useRef(1);
  const portRef = useRef<WebSerialPortLike | null>(null);
  const readerRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const keepReadingRef = useRef(false);
  const rxLineBufferRef = useRef('');
  const serialScrollRef = useRef<HTMLDivElement>(null);
  const terminalScrollRef = useRef<HTMLDivElement>(null);

  const hasWebSerial = typeof navigator !== 'undefined' && 'serial' in navigator;

  const appendEntry = useCallback((dir: SerialEntry['dir'], text: string) => {
    const entry: SerialEntry = {
      id: entrySeqRef.current++,
      ts: formatNowTs(),
      dir,
      text,
    };
    setSerialEntries((prev) => [...prev.slice(-499), entry]);

    if (dir === 'rx') {
      // Parse real key=value or key:value numeric pairs, ignoring common log/error/config tokens
      const ignoredKeys = new Set([
        'rc', 'err', 'ret', 'errno', 'code', 'pin', 'line', 'addr', 'reg', 'idx', 'port', 'id',
        'len', 'size', 'status', 'ch', 'irq', 'bus', 'bit', 'bps', 'hz', 'khz', 'mhz', 'ms',
        'us', 'ns', 'kb', 'mb', 'baud', 'ver', 'crc',
      ]);
      const matches = text.matchAll(/\b([a-zA-Z_][a-zA-Z0-9_]{0,18})\s*[:=]\s*(-?\d+(?:\.\d+)?)/g);
      const updates: TelemetrySample[] = [];
      for (const m of matches) {
        if (ignoredKeys.has(m[1].toLowerCase())) continue;
        const val = Number(m[2]);
        if (Number.isFinite(val)) {
          updates.push({ key: m[1], value: val, ts: entry.ts });
        }
      }
      if (updates.length > 0) {
        setTelemetrySamples((prev) => {
          const next = { ...prev };
          for (const u of updates) {
            const existing = next[u.key] ?? [];
            next[u.key] = [...existing.slice(-39), u];
          }
          return next;
        });
      }
    }
  }, []);

  // Auto-scroll Serial output when enabled
  useEffect(() => {
    if (autoscroll && activeTab === 'serial' && !collapsed && serialScrollRef.current) {
      serialScrollRef.current.scrollTop = serialScrollRef.current.scrollHeight;
    }
  }, [serialEntries, autoscroll, activeTab, collapsed]);

  // Auto-scroll Terminal logs when enabled
  useEffect(() => {
    if (terminalAutoscroll && activeTab === 'terminal' && !collapsed && terminalScrollRef.current) {
      terminalScrollRef.current.scrollTop = terminalScrollRef.current.scrollHeight;
    }
  }, [terminalLogs, terminalAutoscroll, activeTab, collapsed]);

  // Drag handle on top edge to resize bottom docking panel height
  useEffect(() => {
    if (!resizingHeight) return;
    document.body.style.cursor = 'row-resize';
    document.body.style.userSelect = 'none';
    const onMove = (e: MouseEvent) => {
      // Subtract tab bar (34px) + footer (28px) = 62px from distance to bottom
      const rawContentH = window.innerHeight - e.clientY - 62;
      const clamped = Math.max(96, Math.min(Math.min(540, window.innerHeight - 180), Math.round(rawContentH)));
      onChangeHeight(clamped);
      if (collapsed && clamped > 60) {
        setCollapsed(false);
      }
    };
    const onUp = () => {
      setResizingHeight(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [resizingHeight, onChangeHeight, collapsed]);

  const disconnectSerial = useCallback(async () => {
    keepReadingRef.current = false;
    try {
      if (readerRef.current) {
        await readerRef.current.cancel();
        readerRef.current.releaseLock();
        readerRef.current = null;
      }
    } catch {
      // Ignore cancel errors during forced unplug
    }
    try {
      if (portRef.current) {
        await portRef.current.close();
      }
    } catch {
      // Ignore close errors
    }
    portRef.current = null;
    rxLineBufferRef.current = '';
    setSerialConnected(false);
    setPortLabel('');
    appendEntry('sys', 'Disconnected.');
  }, [appendEntry]);

  // Reset UI cleanly if USB serial cable is physically unplugged
  useEffect(() => {
    if (!hasWebSerial) return;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const serial = (navigator as any).serial;
    if (!serial?.addEventListener) return;
    const onDisconnect = (ev: Event) => {
      const targetPort = (ev as unknown as { target?: unknown }).target;
      if (portRef.current && targetPort === (portRef.current as unknown)) {
        keepReadingRef.current = false;
        portRef.current = null;
        readerRef.current = null;
        rxLineBufferRef.current = '';
        setSerialConnected(false);
        setPortLabel('');
        appendEntry('err', 'USB Serial device disconnected.');
      }
    };
    serial.addEventListener('disconnect', onDisconnect);
    return () => {
      serial.removeEventListener?.('disconnect', onDisconnect);
    };
  }, [hasWebSerial, appendEntry]);

  // Clean up USB serial port cleanly on unmount
  useEffect(() => {
    return () => {
      keepReadingRef.current = false;
      void readerRef.current?.cancel().catch(() => {});
      void portRef.current?.close().catch(() => {});
    };
  }, []);

  const connectSerial = async () => {
    setSerialError(null);
    if (!hasWebSerial) {
      const msg =
        'Web Serial API is unavailable in this browser or restricted iframe. Open this app directly in Chrome/Edge (HTTPS or localhost), or connect locally via `minicom -D /dev/ttyACM0 -b ' +
        baudRate +
        '`.';
      setSerialError(msg);
      appendEntry('err', msg);
      return;
    }

    setSerialConnecting(true);
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const port = (await (navigator as any).serial.requestPort()) as WebSerialPortLike;
      await port.open({ baudRate });
      portRef.current = port;

      const info = port.getInfo?.();
      const label =
        info?.usbVendorId !== undefined
          ? `USB ${info.usbVendorId.toString(16).padStart(4, '0').toUpperCase()}:${(
              info.usbProductId ?? 0
            )
              .toString(16)
              .padStart(4, '0')
              .toUpperCase()}`
          : 'USB Serial Device';
      setPortLabel(label);
      setSerialConnected(true);
      setSerialConnecting(false);
      appendEntry('sys', `Connected to ${label} @ ${baudRate} baud`);

      keepReadingRef.current = true;
      const decoder = new TextDecoder();

      while (port.readable && keepReadingRef.current) {
        const reader = port.readable.getReader();
        readerRef.current = reader;
        try {
          while (keepReadingRef.current) {
            const { value, done } = await reader.read();
            if (done) {
              keepReadingRef.current = false;
              break;
            }
            if (value) {
              rxLineBufferRef.current += decoder.decode(value, { stream: true });
              const lines = rxLineBufferRef.current.split(/\r\n|\n|\r/);
              rxLineBufferRef.current = lines.pop() ?? '';
              for (const line of lines) {
                if (line.length > 0) appendEntry('rx', line);
              }
            }
          }
        } catch (readErr) {
          if (keepReadingRef.current) {
            const errMsg = readErr instanceof Error ? readErr.message : 'USB serial read error';
            setSerialError(errMsg);
            appendEntry('err', errMsg);
          }
        } finally {
          reader.releaseLock();
          readerRef.current = null;
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Serial connection cancelled or failed';
      if (!/no port selected/i.test(msg)) {
        setSerialError(msg);
        appendEntry('err', msg);
      }
      setSerialConnected(false);
      setPortLabel('');
    } finally {
      setSerialConnecting(false);
    }
  };

  const handleSendSerial = async () => {
    if (!serialConnected || !portRef.current?.writable) return;
    const payload = txInput + LINE_ENDING_MAP[lineEnding];
    if (payload.length === 0) return;

    try {
      const writer = portRef.current.writable.getWriter();
      const encoded = new TextEncoder().encode(payload);
      await writer.write(encoded);
      writer.releaseLock();

      appendEntry('tx', txInput || `<${lineEnding.toUpperCase()}>`);
      if (txInput.trim().length > 0) {
        setTxHistory((prev) => [txInput, ...prev.filter((h) => h !== txInput)].slice(0, 30));
      }
      setTxInput('');
      setHistoryIdx(-1);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to write to serial port';
      setSerialError(msg);
      appendEntry('err', msg);
    }
  };

  const handleDownloadSerialLog = () => {
    const content = serialEntries
      .map((e) => `[${e.ts}] [${e.dir.toUpperCase()}] ${e.text}`)
      .join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `zephyr_serial_${new Date().toISOString().replace(/[:.]/g, '-')}.log`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const telemetryKeys = Object.keys(telemetrySamples);

  return (
    <div className="bg-white border-t border-[#E2E8F0] flex flex-col shrink-0 z-30 relative">
      {/* Top-edge vertical resize handle */}
      <div
        onMouseDown={(e) => {
          e.preventDefault();
          setResizingHeight(true);
        }}
        title="Drag to resize bottom panel"
        className="absolute -top-[3px] left-0 right-0 h-[6px] cursor-row-resize z-40 hover:bg-sky-400/35 transition-colors"
      />

      {/* Tab Bar */}
      <div className="h-[34px] px-3.5 border-b border-[#E2E8F0] flex items-center justify-between bg-white select-none">
        <div className="flex items-center gap-5 h-full overflow-x-auto">
          <button
            onClick={() => {
              onChangeTab('output');
              setCollapsed(false);
            }}
            className={`h-full text-[12px] font-medium flex items-center gap-1.5 border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'output'
                ? 'border-[#0F172A] text-[#0F172A]'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <Play className="w-3 h-3" strokeWidth={1.75} />
            <span>Output</span>
          </button>

          <button
            onClick={() => {
              onChangeTab('terminal');
              setCollapsed(false);
            }}
            className={`h-full text-[12px] font-medium flex items-center gap-1.5 border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'terminal'
                ? 'border-[#0F172A] text-[#0F172A]'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>Terminal</span>
          </button>

          <button
            onClick={() => {
              onChangeTab('problems');
              setCollapsed(false);
            }}
            className={`h-full text-[12px] font-medium flex items-center gap-1.5 border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'problems'
                ? 'border-[#0F172A] text-[#0F172A]'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <Clock className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>Problems</span>
            {problems.length > 0 && (
              <span
                className={`text-[10px] font-mono tabular-nums ${
                  problems.some((p) => p.severity === 'error')
                    ? 'text-rose-600'
                    : 'text-amber-600'
                }`}
              >
                ({problems.length})
              </span>
            )}
          </button>

          <button
            onClick={() => {
              onChangeTab('telemetry');
              setCollapsed(false);
            }}
            className={`h-full text-[12px] font-medium flex items-center gap-1.5 border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'telemetry'
                ? 'border-[#0F172A] text-[#0F172A]'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <Activity className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>Telemetry</span>
          </button>

          <button
            onClick={() => {
              onChangeTab('serial');
              setCollapsed(false);
            }}
            className={`h-full text-[12px] font-medium flex items-center gap-1.5 border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'serial'
                ? 'border-[#0F172A] text-[#0F172A]'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <Usb className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>Serial</span>
            {serialConnected && (
              <span className="w-2 h-2 rounded-full bg-emerald-500" title="USB Serial Connected" />
            )}
          </button>
        </div>

        <button
          onClick={() => setCollapsed((v) => !v)}
          title={collapsed ? 'Expand panel' : 'Collapse panel'}
          className="w-6 h-6 rounded hover:bg-slate-100 flex items-center justify-center text-slate-500 shrink-0"
        >
          {collapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>
      </div>

      {/* Resizable Content Area */}
      {!collapsed && (
        <div
          style={{ height: `${height}px` }}
          className="bg-white overflow-hidden flex flex-col"
        >
          {activeTab === 'terminal' && (
            <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
              <div
                className={`px-3.5 py-1 border-b border-[#E2E8F0] flex items-center justify-between gap-2 shrink-0 ${
                  isBuilding
                    ? 'bg-sky-50/70'
                    : buildStatus === 'success'
                    ? 'bg-emerald-50/75'
                    : buildStatus === 'failed'
                    ? 'bg-rose-50/75'
                    : buildStatus === 'cancelled'
                    ? 'bg-amber-50/75'
                    : 'bg-[#F8FAFC]'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {isBuilding ? (
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-sky-800 truncate">
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 text-sky-600" />
                      <span>west build running — streaming live logs…</span>
                    </span>
                  ) : buildStatus === 'success' ? (
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-mono font-semibold text-emerald-700 truncate">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
                      <span>
                        BUILD SUCCESS
                        {buildDurationMs !== null ? ` (${(buildDurationMs / 1000).toFixed(1)}s)` : ''}
                      </span>
                    </span>
                  ) : buildStatus === 'failed' ? (
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-mono font-semibold text-rose-700 truncate">
                      <XCircle className="w-3.5 h-3.5 shrink-0 text-rose-600" />
                      <span>BUILD FAILED</span>
                    </span>
                  ) : buildStatus === 'cancelled' ? (
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-mono font-semibold text-amber-700 truncate">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                      <span>BUILD CANCELLED</span>
                    </span>
                  ) : null}
                  <span className="text-[11px] font-mono text-slate-500 shrink-0 tabular-nums">
                    {buildStatus !== 'idle' && !isBuilding ? '· ' : ''}
                    {!isBuilding ? `${terminalLogs.length} ${terminalLogs.length === 1 ? 'line' : 'lines'}` : ''}
                  </span>
                </div>
                <div className="flex items-center gap-2.5 text-[11px] text-slate-600 shrink-0">
                  <label className="flex items-center gap-1 cursor-pointer select-none whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={terminalAutoscroll}
                      onChange={(e) => setTerminalAutoscroll(e.target.checked)}
                      className="rounded border-slate-300 text-sky-600"
                    />
                    <span>Auto-scroll</span>
                  </label>
                  {isBuilding && onCancelBuild && (
                    <button
                      type="button"
                      onClick={onCancelBuild}
                      className="h-[22px] px-2 rounded border border-rose-300 bg-white hover:bg-rose-50 text-rose-700 text-[10.5px] font-medium flex items-center gap-1"
                    >
                      <Square className="w-2.5 h-2.5 fill-current" />
                      <span>Cancel Build</span>
                    </button>
                  )}
                </div>
              </div>
              <div
                ref={terminalScrollRef}
                className="flex-1 overflow-y-auto px-4 py-2.5 font-mono text-[11.5px] leading-[1.58] text-slate-700 space-y-0"
              >
                {terminalLogs.map((line, i) => {
                  const isOk = line.startsWith('[ok]');
                  const isErr = line.startsWith('[error]');
                  const isWarn = line.startsWith('[miss]') || line.startsWith('[warn]');
                  const isCmd = line.startsWith('$ ');
                  return (
                    <div
                      key={i}
                      className={
                        isOk
                          ? 'text-emerald-700 font-medium flex items-center gap-1.5'
                          : isWarn
                          ? 'text-amber-700'
                          : isErr
                          ? 'text-rose-700 font-medium flex items-center gap-1.5'
                          : isCmd
                          ? 'text-sky-700 font-medium'
                          : 'text-slate-700'
                      }
                    >
                      {isOk && <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-600" />}
                      {isErr && <XCircle className="w-3.5 h-3.5 shrink-0 text-rose-600" />}
                      <span>{line || '\u00A0'}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {activeTab === 'output' && (
            <div className="flex-1 overflow-y-auto px-4 py-2.5 font-mono text-[11.5px] leading-[1.58] text-slate-700 space-y-0.5">
              {outputSummary.length > 0 ? (
                outputSummary.map((line, i) => <div key={i}>{line}</div>)
              ) : (
                <div className="text-slate-500">
                  Target: nRF52840 ProMicro — Click &quot;Generate Code&quot; to synthesize C++17 firmware, DeviceTree overlay, Kconfig, and west manifest.
                </div>
              )}
            </div>
          )}

          {activeTab === 'problems' && (
            <div className="flex-1 overflow-y-auto px-4 py-2 space-y-1 font-sans text-[12px]">
              {problems.length === 0 ? (
                <div className="text-emerald-700 py-2">
                  No pin conflicts, SAADC mismatches, shared address collisions, or parallel wire overlaps detected.
                </div>
              ) : (
                problems.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onSelectProblemNode(p.nodeId)}
                    className="w-full text-left flex items-center gap-2 py-1 px-2 rounded hover:bg-slate-50"
                  >
                    {p.severity === 'error' ? (
                      <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                    ) : p.severity === 'warning' ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    ) : (
                      <Info className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                    )}
                    <span className="font-mono text-[11px] text-slate-500 shrink-0">{p.code}</span>
                    <span className="text-slate-800">{p.message}</span>
                  </button>
                ))
              )}
            </div>
          )}

          {activeTab === 'telemetry' && (
            <div className="flex-1 overflow-y-auto px-4 py-2.5 flex flex-col gap-2 font-sans text-[12px]">
              {telemetryKeys.length === 0 ? (
                <div className="flex items-center justify-between gap-3 py-2 text-slate-500">
                  <span>
                    No real telemetry samples yet. Connect your board in the{' '}
                    <button
                      type="button"
                      onClick={() => onChangeTab('serial')}
                      className="text-sky-700 font-medium hover:underline"
                    >
                      Serial
                    </button>{' '}
                    tab and stream <code className="font-mono text-[11px] bg-slate-100 px-1 rounded">key=value</code> lines (e.g.{' '}
                    <code className="font-mono text-[11px] bg-slate-100 px-1 rounded">adc=1842 temp=26.4</code>).
                  </span>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {telemetryKeys.map((key) => {
                    const pts = telemetrySamples[key];
                    const latest = pts[pts.length - 1];
                    const min = Math.min(...pts.map((p) => p.value));
                    const max = Math.max(...pts.map((p) => p.value));
                    const span = max - min || 1;
                    const svgPts = pts
                      .map((p, idx) => {
                        const x = pts.length === 1 ? 100 : (idx / (pts.length - 1)) * 200;
                        const y = 34 - ((p.value - min) / span) * 28;
                        return `${x.toFixed(1)},${y.toFixed(1)}`;
                      })
                      .join(' ');
                    return (
                      <div key={key} className="rounded-md border border-[#E2E8F0] bg-[#FCFDFF] p-2.5">
                        <div className="flex items-center justify-between mb-1">
                          <span className="font-mono text-[11px] font-semibold text-slate-700">{key}</span>
                          <span className="font-mono text-[12px] font-semibold text-sky-700 tabular-nums">
                            {latest.value}
                          </span>
                        </div>
                        <svg viewBox="0 0 200 38" className="w-full h-[38px]">
                          <polyline
                            fill="none"
                            stroke="#0284C7"
                            strokeWidth="1.75"
                            strokeLinejoin="round"
                            points={svgPts}
                          />
                        </svg>
                        <div className="flex justify-between font-mono text-[9.5px] text-slate-400 tabular-nums">
                          <span>min {min}</span>
                          <span>{latest.ts}</span>
                          <span>max {max}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {activeTab === 'serial' && (
            <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-white">
              {/* Arduino-style Serial Toolbar */}
              <div className="px-3 py-1.5 border-b border-[#E2E8F0] bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={serialConnecting}
                    onClick={() => (serialConnected ? void disconnectSerial() : void connectSerial())}
                    className={`h-[26px] px-2.5 rounded-md text-[11.5px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                      serialConnected
                        ? 'bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100'
                        : 'bg-[#0F172A] text-white hover:bg-[#1E293B]'
                    }`}
                  >
                    {serialConnected ? (
                      <>
                        <Unplug className="w-3 h-3" />
                        <span>Disconnect</span>
                      </>
                    ) : (
                      <>
                        <Plug className="w-3 h-3" />
                        <span>{serialConnecting ? 'Opening…' : 'Connect USB'}</span>
                      </>
                    )}
                  </button>

                  <select
                    value={baudRate}
                    disabled={serialConnected}
                    onChange={(e) => setBaudRate(Number(e.target.value))}
                    title="Baud Rate"
                    className="h-[26px] px-1.5 rounded-md border border-[#E2E8F0] bg-white font-mono text-[11px] text-slate-700 disabled:opacity-60"
                  >
                    {BAUD_RATES.map((b) => (
                      <option key={b} value={b}>
                        {b} baud
                      </option>
                    ))}
                  </select>

                  <select
                    value={lineEnding}
                    onChange={(e) => setLineEnding(e.target.value as LineEndingMode)}
                    title="Line Ending"
                    className="h-[26px] px-1.5 rounded-md border border-[#E2E8F0] bg-white text-[11px] text-slate-700"
                  >
                    <option value="crlf">Both NL &amp; CR</option>
                    <option value="lf">Newline (\n)</option>
                    <option value="cr">Carriage return (\r)</option>
                    <option value="none">No line ending</option>
                  </select>

                  <span className="flex items-center gap-1.5 text-[11px] text-slate-500 font-mono pl-1">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        serialConnected
                          ? 'bg-emerald-500'
                          : serialError
                          ? 'bg-amber-500'
                          : 'bg-slate-300'
                      }`}
                    />
                    <span className="hidden sm:inline truncate max-w-[160px]">
                      {serialConnected ? portLabel || 'Connected' : hasWebSerial ? 'Disconnected' : 'Web Serial N/A'}
                    </span>
                  </span>
                </div>

                <div className="flex items-center gap-2 text-[11px] text-slate-600">
                  <label className="flex items-center gap-1 cursor-pointer select-none whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={showTimestamps}
                      onChange={(e) => setShowTimestamps(e.target.checked)}
                      className="rounded border-slate-300 text-sky-600"
                    />
                    <span>Timestamp</span>
                  </label>
                  <label className="flex items-center gap-1 cursor-pointer select-none whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={autoscroll}
                      onChange={(e) => setAutoscroll(e.target.checked)}
                      className="rounded border-slate-300 text-sky-600"
                    />
                    <span>Autoscroll</span>
                  </label>
                  <button
                    type="button"
                    onClick={handleDownloadSerialLog}
                    disabled={serialEntries.length === 0}
                    title="Download serial log"
                    className="h-[24px] px-1.5 rounded border border-[#E2E8F0] bg-white hover:bg-slate-100 text-slate-600 disabled:opacity-40"
                  >
                    <Download className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSerialEntries([]);
                      setSerialError(null);
                    }}
                    title="Clear output"
                    className="h-[24px] px-1.5 rounded border border-[#E2E8F0] bg-white hover:bg-slate-100 text-slate-600"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>

              {/* Scrollable RX / TX Log Area */}
              <div
                ref={serialScrollRef}
                className="flex-1 overflow-y-auto px-3.5 py-2 font-mono text-[11.5px] leading-[1.55] bg-[#FCFDFF] select-text"
              >
                {serialEntries.length === 0 ? (
                  <div className="text-slate-400 text-[11px] font-sans py-1">
                    {hasWebSerial
                      ? 'Click "Connect USB" to select your nRF52840 Pro Micro CDC/UART port and send or receive serial data.'
                      : 'Web Serial API is not available in this browser/iframe. Open directly in Chrome/Edge, or run `minicom -D /dev/ttyACM0 -b 115200` locally.'}
                  </div>
                ) : (
                  serialEntries.map((entry) => (
                    <div
                      key={entry.id}
                      className={`whitespace-pre-wrap break-all ${
                        entry.dir === 'tx'
                          ? 'text-sky-700 font-medium'
                          : entry.dir === 'err'
                          ? 'text-amber-700'
                          : entry.dir === 'sys'
                          ? 'text-slate-400 italic'
                          : 'text-slate-800'
                      }`}
                    >
                      {showTimestamps && (
                        <span className="text-slate-400 mr-2 tabular-nums select-none">
                          [{entry.ts}]
                        </span>
                      )}
                      {entry.dir === 'tx' && <span className="mr-1 select-none">&raquo;</span>}
                      {entry.text}
                    </div>
                  ))
                )}
              </div>

              {/* Arduino-style TX Input Bar */}
              <div className="px-3 py-1.5 border-t border-[#E2E8F0] bg-white flex items-center gap-2 shrink-0">
                <input
                  type="text"
                  value={txInput}
                  disabled={!serialConnected}
                  onChange={(e) => setTxInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleSendSerial();
                    } else if (e.key === 'ArrowUp' && txHistory.length > 0) {
                      e.preventDefault();
                      const nextIdx = Math.min(txHistory.length - 1, historyIdx + 1);
                      setHistoryIdx(nextIdx);
                      setTxInput(txHistory[nextIdx]);
                    } else if (e.key === 'ArrowDown' && historyIdx >= 0) {
                      e.preventDefault();
                      const nextIdx = historyIdx - 1;
                      setHistoryIdx(nextIdx);
                      setTxInput(nextIdx >= 0 ? txHistory[nextIdx] : '');
                    }
                  }}
                  placeholder={
                    serialConnected
                      ? 'Type message or command and press Enter to send over USB Serial…'
                      : 'Connect USB Serial to enable sending commands'
                  }
                  className="flex-1 h-[28px] px-2.5 rounded-md border border-[#E2E8F0] bg-[#FCFDFF] font-mono text-[11.5px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-sky-400 disabled:bg-slate-50 disabled:text-slate-400"
                />
                <button
                  type="button"
                  disabled={!serialConnected}
                  onClick={() => void handleSendSerial()}
                  className="h-[28px] px-3 rounded-md bg-[#0F172A] hover:bg-[#1E293B] text-white text-[11.5px] font-medium flex items-center gap-1.5 disabled:opacity-40 shrink-0"
                >
                  <Send className="w-3 h-3" />
                  <span>Send</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Bottom Status Bar */}
      <footer className="h-[28px] px-3.5 border-t border-[#E2E8F0] bg-[#FCFDFF] flex items-center justify-between text-[11px] text-slate-500 shrink-0 select-none">
        <div className="flex items-center gap-3 min-w-0 truncate">
          <span className="tabular-nums whitespace-nowrap">
            Est. Flash:{' '}
            <strong className="font-semibold text-[#0F172A]">
              {flashBytes.toLocaleString()} B ({flashPercent.toFixed(1)}%)
            </strong>
            , SRAM:{' '}
            <strong className="font-semibold text-[#0F172A]">
              {sramBytes.toLocaleString()} B ({sramPercent.toFixed(1)}%)
            </strong>
          </span>
          <span className="text-slate-300">|</span>
          {(() => {
            const lower = statusMessage.toLowerCase();
            const isBuildMsg = /west build|build stream|build cancelled|build request|build error|toolchain missing/.test(lower);
            const isSuccess =
              (isBuildMsg && buildStatus === 'success') ||
              /succeeded|success\b|completed successfully/.test(lower);
            const isError =
              !isSuccess &&
              ((isBuildMsg && buildStatus === 'failed') || /\bfailed\b|\berror\b|timed out/.test(lower));
            const isWarn =
              !isSuccess &&
              !isError &&
              ((isBuildMsg && buildStatus === 'cancelled') || /cancelled|missing on host/.test(lower));
            const isBusy = isBuilding || (isBuildMsg && buildStatus === 'building');

            if (isBusy) {
              return (
                <span className="inline-flex items-center gap-1.5 truncate text-sky-700 font-medium">
                  <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin text-sky-600" />
                  <span className="truncate">{statusMessage}</span>
                </span>
              );
            }
            if (isSuccess) {
              return (
                <span className="inline-flex items-center gap-1.5 truncate text-emerald-700 font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
                  <span className="truncate">{statusMessage}</span>
                </span>
              );
            }
            if (isError) {
              return (
                <span className="inline-flex items-center gap-1.5 truncate text-rose-700 font-medium">
                  <XCircle className="w-3.5 h-3.5 shrink-0 text-rose-600" />
                  <span className="truncate">{statusMessage}</span>
                </span>
              );
            }
            if (isWarn) {
              return (
                <span className="inline-flex items-center gap-1.5 truncate text-amber-700 font-medium">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                  <span className="truncate">{statusMessage}</span>
                </span>
              );
            }
            return <span className="truncate text-slate-600">{statusMessage}</span>;
          })()}
        </div>
        <div className="hidden md:flex items-center gap-1.5 text-slate-500 font-mono text-[10.5px] whitespace-nowrap shrink-0">
          <span>
            Toolchain: {toolchainReady ? 'west Ready' : 'Not Installed (Preflight)'} · 16px Orthogonal Grid
          </span>
        </div>
      </footer>
    </div>
  );
}
