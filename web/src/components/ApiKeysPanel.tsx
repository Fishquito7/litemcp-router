import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Check, Copy, KeyRound, Trash2, X } from "lucide-react";
import { apiFetch } from "../lib/api";
import type { PublicApiKey } from "../types";

interface ApiKeysPanelProps {
  onKeysChanged?: () => void;
  onNavigateUsage?: () => void;
}

function formatDateYmd(iso?: string | null): string {
  if (!iso) return "尚未使用";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export const ApiKeysPanel: React.FC<ApiKeysPanelProps> = ({
  onKeysChanged,
  onNavigateUsage
}) => {
  const [keys, setKeys] = useState<PublicApiKey[]>([]);
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "revoked">("all");
  const [loading, setLoading] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdSecret, setCreatedSecret] = useState<{ name: string; secretKey: string } | null>(
    null
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [configMode, setConfigMode] = useState<"full" | "append">("full");

  const loadKeys = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ ok: boolean; keys: PublicApiKey[] }>("/api/keys");
      setKeys(res.keys ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadKeys();
  }, [loadKeys]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const res = await apiFetch<{ ok: boolean; apiKey: PublicApiKey; secretKey: string }>(
        "/api/keys",
        {
          method: "POST",
          body: JSON.stringify({ name: newName.trim() })
        }
      );
      setCreatedSecret({ name: res.apiKey.name, secretKey: res.secretKey });
      setNewName("");
      await loadKeys();
      onKeysChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (keyId: string) => {
    if (!confirm("吊销后使用该 API Key 的 MCP 客户端将立即失去访问权限，确定吊销？")) return;
    try {
      await apiFetch(`/api/keys/${encodeURIComponent(keyId)}`, { method: "DELETE" });
      await loadKeys();
      onKeysChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const copyText = (id: string, val: string) => {
    void navigator.clipboard.writeText(val);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const origin =
    typeof window !== "undefined" ? window.location.origin : "https://your-domain.cn";
  const mcpUrl = `${origin}/mcp`;

  const visibleKeys = keys.filter((k) =>
    statusFilter === "all" ? true : k.status === statusFilter
  );

  return (
    <div>
      {/* DeepSeek Exact /api_keys Header & Multi-line Tertiary Description */}
      <h1 className="mb-2 text-[24px] font-semibold leading-[32px] tracking-tight text-[#f9fafb]">
        API keys
      </h1>
      <p className="mb-8 text-[14px] leading-[22px] text-[#adb2b8]">
        列表内是你的全部 API key，API key 仅在创建时可见可复制，请妥善保存。不要与他人共享你的 API key，
        或将其暴露在浏览器或其他客户端代码中。所有外部 MCP 客户端连接本网关端点{" "}
        <code className="ds-inline-code">{mcpUrl}</code> 时，需在请求头携带{" "}
        <code className="ds-inline-code">Authorization: Bearer sk-lmcp-...</code>。
        <span className="font-medium text-[#cfd3d6]"> 服务端仅保存密钥的 SHA-256 哈希。</span>
      </p>

      {error && (
        <div className="ds-tag-error mb-4 rounded-xl px-4 py-3 text-xs">{error}</div>
      )}

      {/* DeepSeek Toolbar: Filter Pill on Left, Outlined + White Filled Capsule on Right */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <label className="ds-filter-pill cursor-pointer">
          <span className="text-[#adb2b8]">状态</span>
          <span className="ds-filter-pill-sep" />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as "all" | "active" | "revoked")}
            className="cursor-pointer bg-transparent pr-1 text-[13px] text-[#f9fafb] focus:outline-none"
          >
            <option value="all">全部</option>
            <option value="active">正常</option>
            <option value="revoked">已吊销</option>
          </select>
        </label>

        <div className="flex flex-wrap items-center gap-2.5">
          {onNavigateUsage && (
            <button onClick={onNavigateUsage} className="ds-btn-outlined">
              按 API Key 查看用量
            </button>
          )}
          <button
            onClick={() => {
              setCreateOpen(true);
              setCreatedSecret(null);
              setError(null);
            }}
            className="ds-btn-primary"
          >
            创建 API key
          </button>
        </div>
      </div>

      {/* DeepSeek Embedded Dark Table (.d4e0afbd + .ds-table--embedded) */}
      <div className="ds-table-wrap overflow-x-auto">
        <table className="ds-table">
          <thead>
            <tr>
              <th>名称</th>
              <th>Key</th>
              <th>创建日期</th>
              <th>最新使用日期</th>
              <th className="text-right">调用次数</th>
              <th>状态</th>
              <th className="w-[72px] text-right" />
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {loading && visibleKeys.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-12 text-center text-[#81858c]">
                  加载中…
                </td>
              </tr>
            ) : visibleKeys.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-14 text-center text-[#81858c]">
                  <KeyRound className="mx-auto mb-2.5 h-7 w-7 text-[#61666b]" />
                  暂无 API Key，点击右上方「创建 API key」生成你的第一个 Bearer 密钥
                </td>
              </tr>
            ) : (
              visibleKeys.map((k) => (
                <tr key={k.id}>
                  <td>
                    <div className="flex items-center gap-2">
                      <span className="max-w-[180px] truncate font-medium text-[#f9fafb]">
                        {k.name}
                      </span>
                      <span className="ds-tag-info inline-flex h-[18px] shrink-0 items-center rounded-[4px] px-1.5 text-[10px] leading-[14px]">
                        Bearer
                      </span>
                    </div>
                  </td>
                  <td className="text-[14px] tracking-[0.4px] text-[#cfd3d6] tabular-nums">
                    {k.keyPrefix}
                  </td>
                  <td className="whitespace-nowrap text-[#cfd3d6] tabular-nums">
                    {formatDateYmd(k.createdAt)}
                  </td>
                  <td className="whitespace-nowrap text-[#cfd3d6] tabular-nums">
                    {formatDateYmd(k.lastUsedAt)}
                  </td>
                  <td className="text-right text-[#cfd3d6] tabular-nums">
                    {k.totalRequests.toLocaleString()}
                  </td>
                  <td>
                    <span
                      className={`inline-flex h-[22px] items-center gap-1.5 rounded-[10px] px-2.5 text-[11px] font-medium ${
                        k.status === "active" ? "ds-tag-success" : "ds-tag-neutral"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          k.status === "active" ? "bg-[#22c55e]" : "bg-[#81858c]"
                        }`}
                      />
                      {k.status === "active" ? "正常" : "已吊销"}
                    </span>
                  </td>
                  <td className="text-right">
                    {k.status === "active" ? (
                      <button
                        onClick={() => void handleRevoke(k.id)}
                        title="吊销该 API key"
                        aria-label={`吊销 ${k.name}`}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-[#cfd3d6] transition-colors hover:bg-[#f25a5a]/15 hover:text-[#f25a5a]"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    ) : (
                      <span className="text-[#61666b]">—</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Create Key Modal (.ds-modal-content: #2c2c2e, 24px radius) */}
      {createOpen && (
        <div className="fixed inset-0 z-[60] !mt-0 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]">
          <div className="ds-modal relative w-full max-w-[540px] p-6">
            <button
              onClick={() => setCreateOpen(false)}
              className="absolute right-5 top-5 rounded-lg p-1.5 text-[#adb2b8] transition-colors hover:bg-white/[0.08] hover:text-[#f9fafb]"
              aria-label="关闭"
            >
              <X className="h-5 w-5" />
            </button>

            <h2 className="text-[16px] font-semibold text-[#f9fafb]">
              {createdSecret ? "API key 创建成功" : "创建 API key"}
            </h2>

            {!createdSecret ? (
              <form onSubmit={(e) => void handleCreate(e)} className="mt-4 space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-[#cfd3d6]">
                    密钥名称（便于区分 Cursor / Claude Code / Cherry Studio）
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={64}
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="例如：Cursor 本地开发"
                    className="ds-input px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div className="flex justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setCreateOpen(false)}
                    className="ds-btn-outlined"
                  >
                    取消
                  </button>
                  <button type="submit" disabled={creating} className="ds-btn-primary">
                    {creating ? "创建中…" : "确认创建"}
                  </button>
                </div>
              </form>
            ) : (
              <div className="mt-4 space-y-4">
                <div className="ds-tag-warn flex items-start gap-2.5 rounded-xl px-3.5 py-3 text-xs">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#f59e0b]" />
                  <span>
                    请立即妥善保存此 API key。出于安全考虑，关闭弹窗后将无法再次查看完整密钥。
                  </span>
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between text-xs text-[#adb2b8]">
                    <span>完整 Bearer Token（{createdSecret.name}）</span>
                    <button
                      onClick={() => copyText("secret", createdSecret.secretKey)}
                      className="inline-flex items-center gap-1 font-medium text-[#679efe] hover:underline"
                    >
                      {copiedId === "secret" ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedId === "secret" ? "已复制" : "复制密钥"}
                    </button>
                  </div>
                  <div className="ds-code-block break-all p-3.5 text-[13px] font-medium text-[#f9fafb]">
                    {createdSecret.secretKey}
                  </div>
                </div>

                {(() => {
                  const entryObj = {
                    url: mcpUrl,
                    headers: {
                      Authorization: `Bearer ${createdSecret.secretKey}`
                    }
                  };
                  const fullJson = JSON.stringify(
                    {
                      mcpServers: {
                        "litemcp-router": entryObj
                      }
                    },
                    null,
                    2
                  );
                  const appendSnippet = `"litemcp-router": ${JSON.stringify(entryObj, null, 2)}`;
                  const activeCfg = configMode === "full" ? fullJson : appendSnippet;

                  return (
                    <div>
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#adb2b8]">
                        <span className="font-medium text-[#cfd3d6]">AI 助手通用 MCP 配置 JSON</span>
                        <div className="flex items-center gap-2">
                          <div className="ds-segmented !p-0.5">
                            <button
                              type="button"
                              onClick={() => setConfigMode("full")}
                              className={`ds-segmented-btn !px-2 !py-0.5 !text-[11px] ${
                                configMode === "full" ? "ds-segmented-btn--active" : ""
                              }`}
                            >
                              完整 JSON
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfigMode("append")}
                              className={`ds-segmented-btn !px-2 !py-0.5 !text-[11px] ${
                                configMode === "append" ? "ds-segmented-btn--active" : ""
                              }`}
                            >
                              追加到已有 MCP
                            </button>
                          </div>
                          <button
                            onClick={() => copyText("cfg", activeCfg)}
                            className="inline-flex items-center gap-1 font-medium text-[#679efe] hover:underline"
                          >
                            {copiedId === "cfg" ? (
                              <Check className="h-3.5 w-3.5" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            {copiedId === "cfg" ? "已复制" : "复制"}
                          </button>
                        </div>
                      </div>
                      <pre className="ds-code-block overflow-x-auto p-3.5 text-[12.5px] leading-relaxed text-[#4ed17e]">
                        {activeCfg}
                      </pre>
                      <p className="mt-1.5 text-[11px] leading-relaxed text-[#81858c]">
                        {configMode === "full"
                          ? "首次配置可直接整段粘贴；若已有其他 MCP，请切到「追加到已有 MCP」避免覆盖原有配置。"
                          : "将上方片段粘贴到现有 \"mcpServers\": { ... } 花括号内（与上一项用逗号隔开），不会覆盖原有 MCP。"}
                      </p>
                    </div>
                  );
                })()}

                <div className="flex justify-end pt-1">
                  <button
                    onClick={() => setCreateOpen(false)}
                    className="ds-btn-primary"
                  >
                    我已保存，完成
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
