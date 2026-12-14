import React, { useState } from "react";
import { Check, Copy, Plug, Terminal, X } from "lucide-react";

interface JudgeConnectModalProps {
  open: boolean;
  onClose: () => void;
  publicBaseUrl: string;
  authRequired: boolean;
}

export const JudgeConnectModal: React.FC<JudgeConnectModalProps> = ({
  open,
  onClose,
  publicBaseUrl,
  authRequired
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [mode, setMode] = useState<"proxy" | "mount">("proxy");

  if (!open) return null;

  const origin = typeof window !== "undefined" ? window.location.origin : publicBaseUrl;
  const keySuffix = authRequired ? `${mode === "mount" ? "&" : "?"}key=opc2026` : "";
  const modeSuffix = mode === "mount" ? "?mode=mount" : "";
  const mcpUrl = `${origin}/mcp${modeSuffix}${keySuffix}`;

  const cursorConfig = JSON.stringify(
    {
      mcpServers: {
        "litemcp-router": {
          url: mcpUrl
        }
      }
    },
    null,
    2
  );

  const stdioConfig = JSON.stringify(
    {
      mcpServers: {
        "litemcp-router-local": {
          command: "node",
          args: ["dist/cli.js", "--stdio", "--mode", mode]
        }
      }
    },
    null,
    2
  );

  const inspectorCmd = `npx @modelcontextprotocol/inspector`;

  const copyText = (id: string, value: string) => {
    void navigator.clipboard.writeText(value);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="glass-card relative w-full max-w-2xl rounded-2xl p-6 shadow-2xl">
        <button
          onClick={onClose}
          className="absolute right-4 top-4 rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          aria-label="关闭"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-400">
            <Plug className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-white">评委现场免安装一键接入 MCP 验真</h2>
            <p className="text-xs text-slate-400">
              同一路由内核同时支持公网 Streamable HTTP（/mcp）与本地 stdio 双栈接入
            </p>
          </div>
        </div>

        <div className="mt-5 flex items-center gap-2 rounded-xl bg-slate-900/90 p-1">
          <button
            onClick={() => setMode("proxy")}
            className={`flex-1 rounded-lg px-3 py-2 text-xs font-medium transition ${
              mode === "proxy"
                ? "bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-500/40"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            默认 Proxy 软暴露模式（100% 保 KV-Cache）
          </button>
          <button
            onClick={() => setMode("mount")}
            className={`flex-1 rounded-lg px-3 py-2 text-xs font-medium transition ${
              mode === "mount"
                ? "bg-indigo-500/20 text-indigo-300 ring-1 ring-indigo-500/40"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            增强 Mount 动态热挂载（实时 list_changed）
          </button>
        </div>

        <div className="mt-4 space-y-4">
          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs text-slate-300">
              <span>Streamable HTTP Endpoint（直接粘贴进 Cursor / MCP Inspector）</span>
              <button
                onClick={() => copyText("url", mcpUrl)}
                className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-2 py-1 text-xs text-cyan-300 hover:bg-slate-700"
              >
                {copiedId === "url" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedId === "url" ? "已复制" : "复制 URL"}
              </button>
            </div>
            <div className="rounded-lg border border-slate-700/80 bg-slate-950 px-3 py-2.5 font-mono text-xs text-cyan-300">
              {mcpUrl}
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs text-slate-300">
              <span>Cursor / Windsurf / Cherry Studio 配置 JSON（Streamable HTTP）</span>
              <button
                onClick={() => copyText("cursor", cursorConfig)}
                className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-2 py-1 text-xs text-slate-200 hover:bg-slate-700"
              >
                {copiedId === "cursor" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedId === "cursor" ? "已复制" : "复制 JSON"}
              </button>
            </div>
            <pre className="overflow-x-auto rounded-lg border border-slate-700/80 bg-slate-950 p-3 font-mono text-xs text-emerald-300">
              {cursorConfig}
            </pre>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs text-slate-300">
                <span className="inline-flex items-center gap-1">
                  <Terminal className="h-3.5 w-3.5 text-slate-400" /> 本地 stdio 模式（Claude Desktop）
                </span>
                <button
                  onClick={() => copyText("stdio", stdioConfig)}
                  className="text-xs text-cyan-400 hover:underline"
                >
                  {copiedId === "stdio" ? "已复制" : "复制"}
                </button>
              </div>
              <pre className="overflow-x-auto rounded-lg border border-slate-700/80 bg-slate-950 p-2.5 font-mono text-[11px] text-slate-300">
                {stdioConfig}
              </pre>
            </div>
            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs text-slate-300">
                <span>官方 MCP Inspector 现场检验</span>
                <button
                  onClick={() => copyText("insp", inspectorCmd)}
                  className="text-xs text-cyan-400 hover:underline"
                >
                  {copiedId === "insp" ? "已复制" : "复制"}
                </button>
              </div>
              <div className="rounded-lg border border-slate-700/80 bg-slate-950 p-2.5 font-mono text-[11px] text-amber-300">
                <div>{inspectorCmd}</div>
                <p className="mt-2 font-sans text-[11px] leading-relaxed text-slate-400">
                  在 Inspector 中选择 <strong className="text-slate-200">Streamable HTTP</strong>，填入上方 URL 并点击 Connect：
                  <br />• Proxy 模式固定仅 2 个元工具（~257 tok）
                  <br />• Mount 模式调用 <code className="text-indigo-300">mount_tools</code> 后工具栏实时动态长出原生业务工具！
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
