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
    <div className="fixed inset-0 z-[60] !mt-0 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]">
      <div className="ds-modal relative max-h-[90vh] w-full max-w-2xl overflow-y-auto p-6">
        <button
          onClick={onClose}
          className="absolute right-5 top-5 rounded-lg p-1.5 text-[#adb2b8] transition-colors hover:bg-white/[0.08] hover:text-[#f9fafb]"
          aria-label="关闭"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="flex items-center gap-3 pr-8">
          <div className="ds-tag-info flex h-10 w-10 shrink-0 items-center justify-center rounded-xl">
            <Plug className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-[16px] font-semibold text-[#f9fafb]">
              接入 MCP Streamable HTTP（Bearer 鉴权）
            </h2>
            <p className="mt-0.5 text-xs text-[#adb2b8]">
              先在「API keys」创建密钥，再携带 Authorization: Bearer 头接入任意 MCP 客户端
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#232324] px-4 py-3 text-xs text-[#cfd3d6]">
          <span>还没有自己的 Bearer API Key？</span>
          <button
            onClick={() => {
              onClose();
              onGoToApiKeys();
            }}
            className="ds-btn-primary !h-8 !px-3.5 !text-xs"
          >
            <KeyRound className="h-3.5 w-3.5" />
            前往创建 API key
          </button>
        </div>

        <div className="mt-5 space-y-4">
          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs text-[#adb2b8]">
              <span>Streamable HTTP Endpoint（需带 Bearer Header）</span>
              <button
                onClick={() => copyText("url", mcpUrl)}
                className="inline-flex items-center gap-1 font-medium text-[#679efe] hover:underline"
              >
                {copiedId === "url" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedId === "url" ? "已复制" : "复制 URL"}
              </button>
            </div>
            <div className="ds-code-block px-3.5 py-2.5 text-[13px] font-medium text-[#679efe]">
              {mcpUrl}
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs text-[#adb2b8]">
              <span>Cursor / Windsurf / Cherry Studio 配置 JSON</span>
              <button
                onClick={() => copyText("cursor", cursorConfig)}
                className="inline-flex items-center gap-1 font-medium text-[#679efe] hover:underline"
              >
                {copiedId === "cursor" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedId === "cursor" ? "已复制" : "复制 JSON"}
              </button>
            </div>
            <pre className="ds-code-block overflow-x-auto p-3.5 text-[12.5px] leading-relaxed text-[#4ed17e]">
              {cursorConfig}
            </pre>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs text-[#adb2b8]">
                <span className="inline-flex items-center gap-1">
                  <Terminal className="h-3.5 w-3.5 text-[#81858c]" /> 本地 stdio 模式
                </span>
                <button
                  onClick={() => copyText("stdio", stdioConfig)}
                  className="text-xs font-medium text-[#679efe] hover:underline"
                >
                  {copiedId === "stdio" ? "已复制" : "复制"}
                </button>
              </div>
              <pre className="ds-code-block overflow-x-auto p-3 text-[12px] leading-relaxed text-[#cfd3d6]">
                {stdioConfig}
              </pre>
            </div>
            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs text-[#adb2b8]">
                <span>命令行 cURL 鉴权握手示例</span>
                <button
                  onClick={() => copyText("curl", curlCmd)}
                  className="text-xs font-medium text-[#679efe] hover:underline"
                >
                  {copiedId === "curl" ? "已复制" : "复制"}
                </button>
              </div>
              <pre className="ds-code-block overflow-x-auto p-3 text-[11.5px] leading-relaxed text-[#f7ad31]">
                {curlCmd}
              </pre>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
