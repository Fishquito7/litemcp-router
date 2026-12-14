import React, { useState } from "react";
import { Check, Copy, KeyRound, Plug, Terminal, X } from "lucide-react";

interface JudgeConnectModalProps {
  open: boolean;
  onClose: () => void;
  publicBaseUrl: string;
  onGoToApiKeys: () => void;
}

export const JudgeConnectModal: React.FC<JudgeConnectModalProps> = ({
  open,
  onClose,
  publicBaseUrl,
  onGoToApiKeys
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  if (!open) return null;

  const origin = typeof window !== "undefined" ? window.location.origin : publicBaseUrl;
  const mcpUrl = `${origin}/mcp`;

  const cursorConfig = JSON.stringify(
    {
      mcpServers: {
        "litemcp-router": {
          url: mcpUrl,
          headers: {
            Authorization: "Bearer sk-lmcp-YOUR_API_KEY_HERE"
          }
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
          args: ["dist/cli.js", "--stdio"]
        }
      }
    },
    null,
    2
  );

  const curlCmd = `curl -X POST "${mcpUrl}" \\\n  -H "Content-Type: application/json" \\\n  -H "Accept: application/json, text/event-stream" \\\n  -H "Authorization: Bearer sk-lmcp-YOUR_API_KEY_HERE" \\\n  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"curl-probe","version":"1.0"}}}'`;

  const copyText = (id: string, value: string) => {
    void navigator.clipboard.writeText(value);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm">
      <div className="ds-card relative w-full max-w-2xl rounded-2xl p-6 shadow-2xl">
        <button
          onClick={onClose}
          className="absolute right-4 top-4 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          aria-label="关闭"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EEF2FF] text-[#4D6BFE]">
            <Plug className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-slate-900">接入 MCP Streamable HTTP（Bearer 鉴权）</h2>
            <p className="text-xs text-slate-500">
              先在「API keys」申请密钥，再携带 Authorization: Bearer 头接入任意 MCP 客户端，自动按量计费
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#C7D2FE] bg-[#EEF2FF]/70 px-3.5 py-2.5 text-xs text-slate-700">
          <span>还没有自己的 Bearer API Key？</span>
          <button
            onClick={() => {
              onClose();
              onGoToApiKeys();
            }}
            className="inline-flex items-center gap-1 rounded-lg bg-[#4D6BFE] px-3 py-1.5 font-medium text-white hover:bg-[#3B57E8]"
          >
            <KeyRound className="h-3.5 w-3.5" />
            前往创建 API key
          </button>
        </div>

        <div className="mt-4 space-y-4">
          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs text-slate-600">
              <span>Streamable HTTP Endpoint（需带 Bearer Header）</span>
              <button
                onClick={() => copyText("url", mcpUrl)}
                className="inline-flex items-center gap-1 font-medium text-[#4D6BFE] hover:underline"
              >
                {copiedId === "url" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedId === "url" ? "已复制" : "复制 URL"}
              </button>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 font-mono text-xs font-medium text-[#4D6BFE]">
              {mcpUrl}
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs text-slate-600">
              <span>Cursor / Windsurf / Cherry Studio 配置 JSON</span>
              <button
                onClick={() => copyText("cursor", cursorConfig)}
                className="inline-flex items-center gap-1 font-medium text-[#4D6BFE] hover:underline"
              >
                {copiedId === "cursor" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedId === "cursor" ? "已复制" : "复制 JSON"}
              </button>
            </div>
            <pre className="overflow-x-auto rounded-xl border border-slate-200 bg-slate-900 p-3 font-mono text-xs text-emerald-300">
              {cursorConfig}
            </pre>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs text-slate-600">
                <span className="inline-flex items-center gap-1">
                  <Terminal className="h-3.5 w-3.5 text-slate-400" /> 本地 stdio 模式（免鉴权本地开发）
                </span>
                <button
                  onClick={() => copyText("stdio", stdioConfig)}
                  className="text-xs font-medium text-[#4D6BFE] hover:underline"
                >
                  {copiedId === "stdio" ? "已复制" : "复制"}
                </button>
              </div>
              <pre className="overflow-x-auto rounded-xl border border-slate-200 bg-slate-900 p-2.5 font-mono text-[11px] text-slate-200">
                {stdioConfig}
              </pre>
            </div>
            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs text-slate-600">
                <span>命令行 cURL 鉴权握手示例</span>
                <button
                  onClick={() => copyText("curl", curlCmd)}
                  className="text-xs font-medium text-[#4D6BFE] hover:underline"
                >
                  {copiedId === "curl" ? "已复制" : "复制"}
                </button>
              </div>
              <pre className="overflow-x-auto rounded-xl border border-slate-200 bg-slate-900 p-2.5 font-mono text-[10px] leading-relaxed text-amber-200">
                {curlCmd}
              </pre>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
