export type LogLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';

export interface StructuredLogEntry {
  seq: number;
  ts: string;
  level: LogLevel;
  scope: string;
  message: string;
  meta?: Record<string, unknown>;
}

const MAX_LOG_ENTRIES = 400;
const logBuffer: StructuredLogEntry[] = [];
let logSeq = 0;

function safeStringify(value: unknown): string {
  const seen = new WeakSet<object>();
  try {
    return JSON.stringify(value, (_key, val) => {
      if (val instanceof Error) {
        return { name: val.name, message: val.message, stack: val.stack };
      }
      if (typeof val === 'object' && val !== null) {
        if (seen.has(val)) return '[Circular]';
        seen.add(val);
      }
      if (typeof val === 'bigint') return val.toString();
      return val;
    });
  } catch {
    return '{"error":"unserializable-meta"}';
  }
}

export function log(level: LogLevel, scope: string, message: string, meta?: Record<string, unknown>) {
  const ts = new Date().toISOString();
  logSeq += 1;
  const entry: StructuredLogEntry = {
    seq: logSeq,
    ts,
    level,
    scope,
    message,
    ...(meta ? { meta } : {}),
  };

  logBuffer.push(entry);
  if (logBuffer.length > MAX_LOG_ENTRIES) {
    logBuffer.splice(0, logBuffer.length - MAX_LOG_ENTRIES);
  }

  const suffix = meta ? ` ${safeStringify(meta)}` : '';
  const line = `[${ts}] [${level}] [${scope}] ${message}${suffix}`;
  if (level === 'ERROR') {
    console.error(line);
  } else if (level === 'WARN') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export function getRecentLogs(opts?: { limit?: number; level?: LogLevel; scope?: string }): StructuredLogEntry[] {
  const limit = Math.max(1, Math.min(MAX_LOG_ENTRIES, opts?.limit ?? 150));
  const levelRank: Record<LogLevel, number> = { DEBUG: 0, INFO: 1, WARN: 2, ERROR: 3 };
  const minRank = opts?.level ? levelRank[opts.level] : 0;
  const scopeFilter = opts?.scope?.trim().toLowerCase();

  return logBuffer
    .filter((entry) => levelRank[entry.level] >= minRank)
    .filter((entry) => !scopeFilter || entry.scope.toLowerCase().includes(scopeFilter))
    .slice(-limit);
}
