import React, { useState } from "react";
import { Check, Copy, KeyRound, Plug, X } from "lucide-react";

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
  const [configMode, setConfigMode] = useState<"full" | "append">("full");

  if (!open) return null;

  const origin = typeof window !== "undefined" ? window.location.origin : publicBaseUrl;
  const mcpUrl = `${origin}/mcp`;

  const entryObj = {
    url: mcpUrl,
    headers: {
      Authorization: "Bearer sk-lmcp-YOUR_API_KEY_HERE"
    }
  };

  const fullMcpConfig = JSON.stringify(
    {
      mcpServers: {
        "litemcp-router": entryObj
      }
    },
    null,
    2
  );

  const appendMcpSnippet = `"litemcp-router": ${JSON.stringify(entryObj, null, 2)}`;
  const activeMcpConfig = configMode === "full" ? fullMcpConfig : appendMcpSnippet;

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
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#adb2b8]">
              <span className="font-medium text-[#cfd3d6]">AI 助手通用 MCP 配置 JSON</span>
              <div className="flex items-center gap-2.5">
                <div className="ds-segmented !p-0.5">
                  <button
                    type="button"
                    onClick={() => setConfigMode("full")}
                    className={`ds-segmented-btn !px-2.5 !py-1 !text-[11px] ${
                      configMode === "full" ? "ds-segmented-btn--active" : ""
                    }`}
                  >
                    首次配置（完整 JSON）
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfigMode("append")}
                    className={`ds-segmented-btn !px-2.5 !py-1 !text-[11px] ${
                      configMode === "append" ? "ds-segmented-btn--active" : ""
                    }`}
                  >
                    已有其他 MCP（追加片段）
                  </button>
                </div>
                <button
                  onClick={() => copyText("mcp_cfg", activeMcpConfig)}
                  className="inline-flex items-center gap-1 font-medium text-[#679efe] hover:underline"
                >
                  {copiedId === "mcp_cfg" ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedId === "mcp_cfg" ? "已复制" : configMode === "full" ? "复制完整 JSON" : "复制追加片段"}
                </button>
              </div>
            </div>
            <pre className="ds-code-block overflow-x-auto p-3.5 text-[12.5px] leading-relaxed text-[#4ed17e]">
              {activeMcpConfig}
            </pre>
            <p className="mt-1.5 text-[11px] leading-relaxed text-[#81858c]">
              {configMode === "full"
                ? "配置文件为空时可直接整段粘贴；若你的 AI 助手已配置其他 MCP，请切换至「已有其他 MCP（追加片段）」避免覆盖原有配置。"
                : "请将上方片段粘贴到你现有 \"mcpServers\": { ... } 花括号内（与前一项用英文逗号隔开），不会覆盖你原有的其他 MCP。"}
            </p>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between text-xs text-[#adb2b8]">
              <span>命令行 cURL 鉴权握手示例</span>
              <button
                onClick={() => copyText("curl", curlCmd)}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#679efe] hover:underline"
              >
                {copiedId === "curl" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedId === "curl" ? "已复制" : "复制 cURL"}
              </button>
            </div>
            <pre className="ds-code-block overflow-x-auto p-3.5 text-[11.5px] leading-relaxed text-[#f7ad31]">
              {curlCmd}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
};
