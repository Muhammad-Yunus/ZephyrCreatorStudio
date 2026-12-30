import { useState } from 'react';
import { Check, Copy, Download, FileCode2, RefreshCw } from 'lucide-react';
import type { GenerateCodeResponse } from '../types/schematic';

interface CodeViewProps {
  generated: GenerateCodeResponse | null;
  isGenerating: boolean;
  onRegenerate: () => void;
}

export function CodeView({ generated, isGenerating, onRegenerate }: CodeViewProps) {
  const [selectedPath, setSelectedPath] = useState<string>('src/main.cpp');
  const [copied, setCopied] = useState(false);

  const files = generated?.files ?? [];
  const activeFile = files.find((f) => f.path === selectedPath) ?? files[0];

  const handleCopy = async () => {
    if (!activeFile) return;
    await navigator.clipboard.writeText(activeFile.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const handleDownloadFile = () => {
    if (!activeFile) return;
    const blob = new Blob([activeFile.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = activeFile.path.split('/').pop() ?? 'generated.txt';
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
            className="h-[24px] px-2 rounded border border-[#E2E8F0] bg-white hover:bg-slate-50 text-[11px] font-medium text-slate-700 flex items-center gap-1"
          >
            <RefreshCw className={`w-3 h-3 ${isGenerating ? 'animate-spin' : ''}`} />
            <span>Sync</span>
          </button>
        </div>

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
              <span>Est. Flash</span>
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
            <div className="h-[42px] px-4 border-b border-[#E2E8F0] flex items-center justify-between bg-[#F8FAFC] shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-mono text-[12px] font-semibold text-[#0F172A] truncate">
                  {activeFile.path}
                </span>
                <span className="text-[11px] text-slate-400">·</span>
                <span className="text-[11.5px] text-slate-500 truncate">{activeFile.description}</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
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
                  {activeFile.content.split('\n').map((line, idx) => (
                    <div key={idx} className="flex hover:bg-slate-100/70 px-1 rounded-sm">
                      <span className="w-10 text-right pr-4 text-slate-400 select-none shrink-0 tabular-nums">
                        {idx + 1}
                      </span>
                      <span
                        className={
                          line.trimStart().startsWith('//') || line.trimStart().startsWith('/*') || line.trimStart().startsWith('*') || line.trimStart().startsWith('#')
                            ? line.trimStart().startsWith('#include') || line.trimStart().startsWith('#define')
                              ? 'text-indigo-700'
                              : 'text-slate-500'
                            : line.includes('LOG_INF') || line.includes('pwm_set_dt') || line.includes('gpio_')
                            ? 'text-sky-800'
                            : 'text-slate-800'
                        }
                      >
                        {line || ' '}
                      </span>
                    </div>
                  ))}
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
