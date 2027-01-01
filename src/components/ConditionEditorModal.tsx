import { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import type React from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Braces,
  CheckCircle2,
  Code2,
  Info,
  Search,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import {
  collectWhileLoopScope,
  lintCCondition,
  type ConditionDiagnostic,
  type ScopeCategory,
  type ScopeSymbol,
} from '../utils/conditionLinter';
import type { PinMappingRecord, SchematicEdge, SchematicNode } from '../types/schematic';

interface ConditionEditorModalProps {
  open: boolean;
  frameNode: SchematicNode;
  nodes: SchematicNode[];
  edges: SchematicEdge[];
  pinMappings: PinMappingRecord[];
  initialCondition: string;
  onClose: () => void;
  onApply: (nextCondition: string) => void;
}

const TOKEN_COLOR: Record<string, string> = {
  bool: 'text-[#9454DB] font-semibold',
  keyword: 'text-rose-600 font-semibold underline decoration-rose-400 decoration-wavy',
  number: 'text-amber-700',
  operator: 'text-[#0070C5] font-semibold',
  punct: 'text-slate-600',
  comment: 'text-slate-400 italic',
  string: 'text-emerald-700',
  invalid: 'text-rose-700 bg-rose-100 rounded-xs',
  ident: 'text-slate-900',
};

const SCOPE_BADGE: Record<ScopeCategory, { label: string; cls: string }> = {
  variable: { label: 'VAR', cls: 'bg-sky-50 text-[#0070C5] border-sky-200' },
  gpio: { label: 'GPIO', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  function: { label: 'FN', cls: 'bg-purple-50 text-[#7929D2] border-purple-200' },
  macro: { label: 'MACRO', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  constant: { label: 'CONST', cls: 'bg-slate-100 text-slate-600 border-slate-200' },
};

function renderHighlightedCode(
  text: string,
  diagnostics: ConditionDiagnostic[],
  tokens: ReturnType<typeof lintCCondition>['tokens'],
  scopeNames: Set<string>
): React.ReactNode[] {
  const errRanges = diagnostics
    .filter((d) => d.severity === 'error' && d.end > d.start)
    .map((d) => ({ start: d.start, end: d.end, sev: 'error' as const }));
  const warnRanges = diagnostics
    .filter((d) => d.severity === 'warning' && d.end > d.start)
    .map((d) => ({ start: d.start, end: d.end, sev: 'warning' as const }));

  const getUnderline = (start: number, end: number): string => {
    if (errRanges.some((r) => start < r.end && end > r.start)) {
      return 'underline decoration-rose-500 decoration-wavy underline-offset-2';
    }
    if (warnRanges.some((r) => start < r.end && end > r.start)) {
      return 'underline decoration-amber-500 decoration-wavy underline-offset-2';
    }
    return '';
  };

  const parts: React.ReactNode[] = [];
  let cursor = 0;
  tokens.forEach((tok, idx) => {
    if (tok.start > cursor) {
      parts.push(<span key={`ws_${idx}`}>{text.slice(cursor, tok.start)}</span>);
    }
    let cls = TOKEN_COLOR[tok.kind] ?? 'text-slate-900';
    if (tok.kind === 'ident') {
      if (scopeNames.has(tok.value)) {
        cls = tok.value.endsWith(')') || /^[a-z0-9_]+_eval$|_ready|^k_uptime|^gpio_pin_get/.test(tok.value)
          ? 'text-[#0070C5] font-medium'
          : 'text-slate-900 font-medium';
      } else if (/^[A-Z][A-Z0-9_]{2,}$/.test(tok.value)) {
        cls = 'text-amber-700 font-medium';
      }
    }
    const ul = getUnderline(tok.start, tok.end);
    parts.push(
      <span key={`tok_${idx}`} className={`${cls} ${ul}`}>
        {text.slice(tok.start, tok.end)}
      </span>
    );
    cursor = tok.end;
  });
  if (cursor < text.length) {
    parts.push(<span key="tail">{text.slice(cursor)}</span>);
  }
  // Keep trailing newline height synced with textarea
  parts.push(<span key="eol">{'\n'}</span>);
  return parts;
}

export function ConditionEditorModal({
  open,
  frameNode,
  nodes,
  edges,
  pinMappings,
  initialCondition,
  onClose,
  onApply,
}: ConditionEditorModalProps) {
  const [draft, setDraft] = useState(initialCondition);
  const [scopeQuery, setScopeQuery] = useState('');
  const [scopeFilter, setScopeFilter] = useState<'all' | ScopeCategory>('all');
  const [showSuggest, setShowSuggest] = useState(false);
  const [suggestIdx, setSuggestIdx] = useState(0);
  const [caretPos, setCaretPos] = useState(0);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const highlightRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      setDraft(initialCondition);
      setScopeQuery('');
      setScopeFilter('all');
      setShowSuggest(false);
      window.setTimeout(() => {
        textareaRef.current?.focus();
      }, 20);
    }
  }, [open, initialCondition]);

  const { symbols, templates } = useMemo(
    () => collectWhileLoopScope(nodes, edges, pinMappings, frameNode),
    [nodes, edges, pinMappings, frameNode]
  );

  const scopeNames = useMemo(() => new Set(symbols.map((s) => s.name)), [symbols]);
  const lint = useMemo(() => lintCCondition(draft, symbols), [draft, symbols]);

  const filteredSymbols = useMemo(() => {
    const q = scopeQuery.trim().toLowerCase();
    return symbols.filter((s) => {
      if (s.isVoid) return false;
      if (scopeFilter !== 'all' && s.category !== scopeFilter) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q) ||
        s.cType.toLowerCase().includes(q)
      );
    });
  }, [symbols, scopeQuery, scopeFilter]);

  const currentWord = useMemo(() => {
    const before = draft.slice(0, caretPos);
    const m = before.match(/([a-zA-Z_][a-zA-Z0-9_]*)$/);
    return m ? { word: m[1], start: caretPos - m[1].length } : null;
  }, [draft, caretPos]);

  const autocompleteItems = useMemo(() => {
    if (!currentWord || currentWord.word.length < 1) return symbols.filter((s) => !s.isVoid).slice(0, 8);
    const q = currentWord.word.toLowerCase();
    return symbols
      .filter((s) => !s.isVoid && s.name.toLowerCase().includes(q))
      .sort((a, b) => {
        const ap = a.name.toLowerCase().startsWith(q) ? 0 : 1;
        const bp = b.name.toLowerCase().startsWith(q) ? 0 : 1;
        return ap - bp || a.name.localeCompare(b.name);
      })
      .slice(0, 8);
  }, [currentWord, symbols]);

  const syncScroll = () => {
    const ta = textareaRef.current;
    if (!ta) return;
    if (highlightRef.current) {
      highlightRef.current.scrollTop = ta.scrollTop;
      highlightRef.current.scrollLeft = ta.scrollLeft;
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = ta.scrollTop;
    }
  };

  const insertAtCursor = useCallback(
    (snippet: string, replaceCurrentWord = false) => {
      const ta = textareaRef.current;
      const selStart = replaceCurrentWord && currentWord ? currentWord.start : ta?.selectionStart ?? draft.length;
      const selEnd = ta?.selectionEnd ?? draft.length;
      const next = `${draft.slice(0, selStart)}${snippet}${draft.slice(selEnd)}`;
      const nextCaret = selStart + snippet.length;
      setDraft(next);
      setCaretPos(nextCaret);
      setShowSuggest(false);
      window.setTimeout(() => {
        if (textareaRef.current) {
          textareaRef.current.focus();
          textareaRef.current.setSelectionRange(nextCaret, nextCaret);
        }
      }, 0);
    },
    [draft, currentWord]
  );

  const isDirty = draft.trim() !== initialCondition.trim();

  const handleRequestClose = useCallback(() => {
    if (isDirty) {
      const ok = window.confirm('Discard unsaved condition changes?');
      if (!ok) return;
    }
    onClose();
  }, [isDirty, onClose]);

  const handleApply = useCallback(() => {
    if (!lint.ok) return;
    const withoutComments = draft
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    const normalized = withoutComments.trim().replace(/\s*\n\s*/g, ' ').replace(/\s{2,}/g, ' ');
    onApply(normalized || 'g_loop_active');
    onClose();
  }, [draft, lint.ok, onApply, onClose]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !showSuggest) {
        handleRequestClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, showSuggest, handleRequestClose]);

  if (!open) return null;

  const lineCount = Math.max(4, draft.split('\n').length);
  const typeBadge =
    lint.errorCount > 0
      ? { text: `${lint.errorCount} ERROR${lint.errorCount > 1 ? 'S' : ''}`, cls: 'bg-rose-500/20 text-rose-100 border-rose-300/40' }
      : lint.inferredType === 'bool'
      ? { text: 'BOOL ✓', cls: 'bg-emerald-400/25 text-emerald-50 border-emerald-200/50' }
      : lint.inferredType === 'int'
      ? { text: 'NON-BOOL (INT)', cls: 'bg-amber-400/25 text-amber-50 border-amber-200/50' }
      : lint.inferredType === 'ptr'
      ? { text: 'NON-BOOL (PTR)', cls: 'bg-amber-400/25 text-amber-50 border-amber-200/50' }
      : { text: 'EXPRESSION', cls: 'bg-white/20 text-white border-white/30' };

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === ' ') {
      e.preventDefault();
      setSuggestIdx(0);
      setShowSuggest(true);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      handleApply();
      return;
    }
    if (showSuggest && autocompleteItems.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSuggestIdx((i) => (i + 1) % autocompleteItems.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSuggestIdx((i) => (i - 1 + autocompleteItems.length) % autocompleteItems.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const chosen = autocompleteItems[suggestIdx] ?? autocompleteItems[0];
        if (chosen) insertAtCursor(chosen.insertText, true);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setShowSuggest(false);
        return;
      }
    }
    if (e.key === 'Tab' && !showSuggest) {
      e.preventDefault();
      insertAtCursor('  ');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-[1px] flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) handleRequestClose();
      }}
    >
      <div
        className="w-full max-w-[920px] max-h-[86vh] bg-white rounded-xl border border-[#CBD5E1] shadow-2xl overflow-hidden flex flex-col"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Zephyr Solid Gradient Header */}
        <div
          className="px-4 py-2.5 flex items-center justify-between gap-3 shrink-0"
          style={{ background: 'linear-gradient(90deg, #0070C5 0%, #338DD1 45%, #9454DB 100%)' }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-7 h-7 rounded-md bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
              <Code2 className="w-4 h-4 text-white" />
            </span>
            <div className="min-w-0">
              <div className="text-[13px] font-semibold text-white truncate">
                While Condition Editor · <span className="font-mono">{frameNode.instanceName}</span>
              </div>
              <div className="text-[10.5px] text-white/80">
                C++17 boolean expression · validated against live canvas scope &amp; Zephyr macros
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className={`px-2 py-0.5 rounded border text-[10px] font-mono font-semibold ${typeBadge.cls}`}>
              {typeBadge.text}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="w-7 h-7 rounded-md hover:bg-white/15 text-white flex items-center justify-center transition-colors"
              aria-label="Close editor"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Main Split Body: Left C Editor + Linter | Right Scope & Hints */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
          {/* Left: Code Editor + Preview + Diagnostics */}
          <div className="flex-1 min-w-0 flex flex-col border-b md:border-b-0 md:border-r border-[#E2E8F0]">
            {/* Quick Template Strip */}
            <div className="px-3 py-1.5 bg-[#F8FAFC] border-b border-[#E2E8F0] flex items-center gap-1.5 flex-wrap shrink-0">
              <span className="text-[10px] font-medium text-slate-500 flex items-center gap-1 mr-1">
                <Sparkles className="w-3 h-3 text-[#9454DB]" />
                Snippets:
              </span>
              {templates.map((tpl) => (
                <button
                  key={tpl.label}
                  type="button"
                  onClick={() => {
                    setDraft(tpl.code);
                    setShowSuggest(false);
                    textareaRef.current?.focus();
                  }}
                  title={`${tpl.description}\n${tpl.code}`}
                  className="px-2 py-0.5 rounded border border-[#E2E8F0] bg-white hover:border-[#338DD1] hover:bg-sky-50/70 text-[10px] font-mono text-slate-700 transition-colors"
                >
                  {tpl.label}
                </button>
              ))}
            </div>

            {/* Syntax-Highlighted C Editor */}
            <div className="relative flex-1 min-h-[168px] flex bg-[#FCFDFF] font-mono text-[13px] leading-[22px] overflow-hidden">
              {/* Line numbers */}
              <div
                ref={gutterRef}
                className="w-10 py-3 pr-2 text-right bg-[#F1F5F9] border-r border-[#E2E8F0] text-slate-400 text-[11.5px] leading-[22px] select-none overflow-hidden shrink-0 tabular-nums"
              >
                {Array.from({ length: lineCount }, (_, i) => (
                  <div key={i}>{i + 1}</div>
                ))}
              </div>

              {/* Editor surface */}
              <div className="relative flex-1 overflow-hidden">
                <pre
                  ref={highlightRef}
                  aria-hidden="true"
                  className="absolute inset-0 m-0 p-3 whitespace-pre-wrap break-words overflow-auto pointer-events-none font-mono text-[13px] leading-[22px]"
                >
                  {renderHighlightedCode(draft, lint.diagnostics, lint.tokens, scopeNames)}
                </pre>
                <textarea
                  ref={textareaRef}
                  value={draft}
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  onChange={(e) => {
                    const v = e.target.value;
                    const cp = e.target.selectionStart ?? v.length;
                    setDraft(v);
                    setCaretPos(cp);
                    const m = v.slice(0, cp).match(/([a-zA-Z_][a-zA-Z0-9_]*)$/);
                    setShowSuggest(Boolean(m && m[1].length >= 2));
                    setSuggestIdx(0);
                  }}
                  onClick={(e) => {
                    setCaretPos((e.target as HTMLTextAreaElement).selectionStart ?? draft.length);
                  }}
                  onKeyUp={(e) => {
                    if (!['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(e.key)) {
                      setCaretPos((e.target as HTMLTextAreaElement).selectionStart ?? draft.length);
                    }
                  }}
                  onKeyDown={handleTextareaKeyDown}
                  onScroll={syncScroll}
                  placeholder="Example: g_loop_active && k_uptime_get() < 10000"
                  className="relative w-full h-full m-0 p-3 bg-transparent text-transparent caret-[#0070C5] resize-none focus:outline-none whitespace-pre-wrap break-words overflow-auto font-mono text-[13px] leading-[22px]"
                />

                {/* Autocomplete Hint Dropdown */}
                {showSuggest && autocompleteItems.length > 0 && (
                  <div className="absolute left-3 bottom-2 z-20 w-[340px] max-w-[calc(100%-24px)] bg-white rounded-lg border border-[#CBD5E1] shadow-lg overflow-hidden">
                    <div className="px-2 py-1 bg-[#F8FAFC] border-b border-[#E2E8F0] text-[9.5px] font-medium text-slate-500 flex items-center justify-between">
                      <span>Scope Autocomplete (Tab/Enter to insert)</span>
                      <button
                        type="button"
                        onClick={() => setShowSuggest(false)}
                        className="text-slate-400 hover:text-slate-700"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                    <div className="max-h-[168px] overflow-y-auto">
                      {autocompleteItems.map((sym, idx) => {
                        const badge = SCOPE_BADGE[sym.category];
                        return (
                          <button
                            key={sym.name}
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              insertAtCursor(sym.insertText, true);
                            }}
                            className={`w-full px-2.5 py-1.5 text-left flex items-center justify-between gap-2 text-[11px] ${
                              idx === suggestIdx ? 'bg-sky-50' : 'hover:bg-slate-50'
                            }`}
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className={`px-1 py-px rounded border text-[8.5px] font-mono font-semibold shrink-0 ${badge.cls}`}>
                                {badge.label}
                              </span>
                              <span className="font-mono font-medium text-slate-900 truncate">{sym.name}</span>
                            </div>
                            <span className="text-[9.5px] font-mono text-slate-400 truncate max-w-[120px]">
                              {sym.cType}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Synthesized C while (...) Preview Bar */}
            <div className="px-3 py-1.5 bg-[#0F172A] text-slate-200 font-mono text-[11px] flex items-center gap-2 overflow-x-auto shrink-0">
              <Braces className="w-3.5 h-3.5 text-[#7DD2F7] shrink-0" />
              <span className="truncate">
                <span className="text-[#AF7FE4]">while</span> (
                <span className="text-[#7DD2F7]">{draft.trim().replace(/\s+/g, ' ') || '/* empty */'}</span>) {'{ ... }'}
              </span>
            </div>

            {/* Linter / Validation Diagnostics Panel */}
            <div className="h-[168px] border-t border-[#E2E8F0] bg-white flex flex-col shrink-0">
              <div className="px-3 py-1.5 border-b border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between text-[11px]">
                <span className="font-semibold text-slate-700">Linter &amp; Boolean Validation</span>
                <div className="flex items-center gap-2.5 font-mono text-[10px] tabular-nums">
                  <span className={lint.errorCount > 0 ? 'text-rose-600 font-semibold' : 'text-slate-400'}>
                    {lint.errorCount} error(s)
                  </span>
                  <span className={lint.warningCount > 0 ? 'text-amber-600 font-semibold' : 'text-slate-400'}>
                    {lint.warningCount} warning(s)
                  </span>
                </div>
              </div>
              <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
                {lint.diagnostics.length === 0 ? (
                  <div className="h-full flex items-center justify-center gap-2 text-[11.5px] text-emerald-700">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>Valid C++17 boolean expression — ready for synthesis.</span>
                  </div>
                ) : (
                  lint.diagnostics.map((d) => {
                    const isErr = d.severity === 'error';
                    const isWarn = d.severity === 'warning';
                    return (
                      <div
                        key={d.id}
                        className={`p-2 rounded-md border text-[11px] flex items-start justify-between gap-2 ${
                          isErr
                            ? 'bg-rose-50/70 border-rose-200 text-rose-900'
                            : isWarn
                            ? 'bg-amber-50/70 border-amber-200 text-amber-900'
                            : 'bg-sky-50/60 border-sky-200 text-sky-900'
                        }`}
                      >
                        <div className="flex items-start gap-2 min-w-0">
                          {isErr ? (
                            <AlertCircle className="w-3.5 h-3.5 text-rose-600 mt-0.5 shrink-0" />
                          ) : isWarn ? (
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 mt-0.5 shrink-0" />
                          ) : (
                            <Info className="w-3.5 h-3.5 text-[#0070C5] mt-0.5 shrink-0" />
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 font-mono text-[10px]">
                              <span className="font-semibold">{d.code}</span>
                              <span className="opacity-65">
                                Ln {d.line}, Col {d.column}
                              </span>
                            </div>
                            <div className="leading-snug mt-0.5">{d.message}</div>
                          </div>
                        </div>
                        {d.quickFix && (
                          <button
                            type="button"
                            onClick={() => {
                              setDraft(d.quickFix!.replacement);
                              textareaRef.current?.focus();
                            }}
                            className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded bg-white border border-slate-300 hover:border-[#0070C5] text-[10px] font-medium text-[#0070C5] transition-colors"
                          >
                            <Wand2 className="w-3 h-3" />
                            <span>{d.quickFix.label}</span>
                          </button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          {/* Right: Accessible Scope, Globals & Macros Explorer */}
          <div className="w-full md:w-[300px] bg-[#FCFDFF] flex flex-col shrink-0 min-h-[200px] md:min-h-0">
            <div className="px-3 py-2 border-b border-[#E2E8F0] bg-[#F8FAFC] space-y-1.5 shrink-0">
              <div className="text-[11.5px] font-semibold text-slate-800">Accessible Scope &amp; Hints</div>
              <div className="h-[27px] px-2 rounded-md border border-[#E2E8F0] bg-white flex items-center gap-1.5">
                <Search className="w-3 h-3 text-slate-400" />
                <input
                  value={scopeQuery}
                  onChange={(e) => setScopeQuery(e.target.value)}
                  placeholder="Filter globals, macros, GPIO..."
                  className="w-full text-[11px] bg-transparent focus:outline-none text-slate-800 placeholder:text-slate-400"
                />
              </div>
              <div className="flex flex-wrap gap-1">
                {(['all', 'variable', 'gpio', 'function', 'macro'] as const).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setScopeFilter(cat)}
                    className={`px-1.5 py-0.5 rounded text-[9.5px] font-medium capitalize transition-colors ${
                      scopeFilter === cat
                        ? 'bg-[#0070C5] text-white'
                        : 'bg-white border border-[#E2E8F0] text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {cat === 'all' ? 'All' : cat === 'variable' ? 'Vars' : cat === 'function' ? 'Funcs' : cat === 'macro' ? 'Macros' : 'GPIO'}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
              {filteredSymbols.map((sym: ScopeSymbol) => {
                const badge = SCOPE_BADGE[sym.category];
                return (
                  <button
                    key={sym.name}
                    type="button"
                    onClick={() => insertAtCursor(sym.insertText, false)}
                    className="w-full text-left p-2 rounded-md border border-[#E2E8F0] bg-white hover:border-[#338DD1] hover:bg-sky-50/50 transition-colors group"
                    title={`Click to insert: ${sym.insertText}`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className={`px-1 py-px rounded border text-[8.5px] font-mono font-semibold shrink-0 ${badge.cls}`}>
                          {badge.label}
                        </span>
                        <span className="font-mono text-[11px] font-semibold text-slate-900 truncate">
                          {sym.name}
                        </span>
                      </div>
                      <span className="text-[9px] font-mono text-[#0070C5] opacity-0 group-hover:opacity-100 shrink-0">
                        + Insert
                      </span>
                    </div>
                    <div className="text-[9.5px] font-mono text-slate-400 mt-0.5 truncate">{sym.cType}</div>
                    <div className="text-[10px] text-slate-500 leading-snug mt-0.5">{sym.description}</div>
                  </button>
                );
              })}
              {filteredSymbols.length === 0 && (
                <div className="py-6 text-center text-[11px] text-slate-400">
                  No matching objects in scope.
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-2.5 border-t border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-3 shrink-0">
          <div className="text-[10.5px] text-slate-500 flex items-center gap-2 min-w-0">
            <span className="truncate">
              Result type:{' '}
              <span
                className={`font-mono font-semibold ${
                  lint.inferredType === 'bool'
                    ? 'text-emerald-700'
                    : lint.errorCount > 0 || lint.inferredType === 'void'
                    ? 'text-rose-600'
                    : 'text-amber-700'
                }`}
              >
                {lint.inferredType}
              </span>{' '}
              · <span className="font-mono">Ctrl+Space</span> hints · <span className="font-mono">Ctrl+Enter</span> apply
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="h-[30px] px-3 rounded-md border border-[#CBD5E1] bg-white hover:bg-slate-50 text-[11.5px] font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!lint.ok}
              onClick={handleApply}
              className={`h-[30px] px-3.5 rounded-md text-[11.5px] font-semibold text-white transition-colors ${
                lint.ok
                  ? 'bg-[#0070C5] hover:bg-[#005ca3]'
                  : 'bg-slate-300 cursor-not-allowed'
              }`}
              title={!lint.ok ? 'Fix syntax/boolean errors before applying' : 'Apply validated C boolean condition'}
            >
              Apply Condition
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
