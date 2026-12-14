import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Check, Copy, KeyRound, Plus, Shield, Trash2, X } from "lucide-react";
import { apiFetch } from "../lib/api";
import type { PublicApiKey } from "../types";

interface ApiKeysPanelProps {
  onKeysChanged?: () => void;
}

export const ApiKeysPanel: React.FC<ApiKeysPanelProps> = ({ onKeysChanged }) => {
  const [keys, setKeys] = useState<PublicApiKey[]>([]);
  const [loading, setLoading] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdSecret, setCreatedSecret] = useState<{ name: string; secretKey: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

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
      const res = await apiFetch<{ ok: boolean; apiKey: PublicApiKey; secretKey: string }>("/api/keys", {
        method: "POST",
        body: JSON.stringify({ name: newName.trim() })
      });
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

  const origin = typeof window !== "undefined" ? window.location.origin : "https://your-domain.cn";
  const mcpUrl = `${origin}/mcp`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">API keys</h1>
          <p className="mt-1 text-xs text-slate-500">
            创建专属 Bearer 鉴权密钥用于接入 HTTP MCP 端点（<code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[#4D6BFE]">{mcpUrl}</code>），按真实 Token 与调用次数自动计费
          </p>
        </div>

        <button
          onClick={() => {
            setCreateOpen(true);
            setCreatedSecret(null);
            setError(null);
          }}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#4D6BFE] px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#3B57E8]"
        >
          <Plus className="h-4 w-4" />
          创建 API key
        </button>
      </div>

      {/* DeepSeek-style security notice banner */}
      <div className="flex items-start gap-3 rounded-2xl border border-[#C7D2FE] bg-[#EEF2FF]/70 px-4 py-3.5 text-xs text-slate-700">
        <Shield className="mt-0.5 h-4 w-4 shrink-0 text-[#4D6BFE]" />
        <div className="leading-relaxed">
          <strong className="text-slate-900">Bearer Token 鉴权接入说明：</strong>
          所有外部 MCP 客户端（Cursor / Windsurf / Cherry Studio / MCP Inspector）连接本网关 HTTP 端点{" "}
          <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px] text-[#4D6BFE]">{mcpUrl}</code>{" "}
          时，必须在请求头携带 <code className="rounded bg-white px-1.5 py-0.5 font-mono text-[11px]">Authorization: Bearer sk-lmcp-...</code>。
          服务端仅保存密钥的 SHA-256 哈希，完整密钥仅在创建时展示一次。
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
          {error}
        </div>
      )}

      {/* Keys Table */}
      <div className="ds-card overflow-hidden rounded-2xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/70 text-slate-500">
                <th className="px-5 py-3.5 font-medium">名称</th>
                <th className="px-4 py-3.5 font-medium">API Key</th>
                <th className="px-4 py-3.5 font-medium">创建时间</th>
                <th className="px-4 py-3.5 font-medium">最近使用</th>
                <th className="px-4 py-3.5 font-medium text-right">调用次数</th>
                <th className="px-4 py-3.5 font-medium text-right">累计消费</th>
                <th className="px-4 py-3.5 font-medium">状态</th>
                <th className="px-5 py-3.5 font-medium text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {loading && keys.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-400">
                    加载中…
                  </td>
                </tr>
              ) : keys.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-400">
                    <KeyRound className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                    暂无 API Key，点击右上角「创建 API key」生成你的第一个 Bearer 密钥
                  </td>
                </tr>
              ) : (
                keys.map((k) => (
                  <tr key={k.id} className="hover:bg-slate-50/80">
                    <td className="px-5 py-3.5 font-medium text-slate-900">{k.name}</td>
                    <td className="px-4 py-3.5 font-mono text-slate-600">{k.keyPrefix}</td>
                    <td className="px-4 py-3.5 text-slate-500">
                      {new Date(k.createdAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-3.5 text-slate-500">
                      {k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString() : "尚未使用"}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono text-slate-700">
                      {k.totalRequests.toLocaleString()}
                    </td>
                    <td className="px-4 py-3.5 text-right font-mono font-semibold text-slate-900">
                      ¥{k.totalCostYuan.toFixed(5)}
                    </td>
                    <td className="px-4 py-3.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                          k.status === "active"
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-slate-100 text-slate-500"
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            k.status === "active" ? "bg-emerald-500" : "bg-slate-400"
                          }`}
                        />
                        {k.status === "active" ? "正常" : "已吊销"}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      {k.status === "active" ? (
                        <button
                          onClick={() => void handleRevoke(k.id)}
                          className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          吊销
                        </button>
                      ) : (
                        <span className="text-slate-300">—</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Key Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm">
          <div className="ds-card relative w-full max-w-xl rounded-2xl p-6 shadow-xl">
            <button
              onClick={() => setCreateOpen(false)}
              className="absolute right-4 top-4 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-5 w-5" />
            </button>

            <h2 className="text-lg font-semibold text-slate-900">
              {createdSecret ? "API key 创建成功" : "创建新的 API key"}
            </h2>

            {!createdSecret ? (
              <form onSubmit={(e) => void handleCreate(e)} className="mt-4 space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-700">
                    密钥名称（便于区分 Cursor / 测试脚本 / 生产客户端）
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={64}
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="例如：Cursor 本地开发测试"
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#4D6BFE] focus:outline-none focus:ring-2 focus:ring-[#4D6BFE]/15"
                  />
                </div>
                <div className="flex justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setCreateOpen(false)}
                    className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    disabled={creating}
                    className="rounded-xl bg-[#4D6BFE] px-5 py-2 text-xs font-semibold text-white hover:bg-[#3B57E8] disabled:opacity-50"
                  >
                    {creating ? "创建中…" : "确认创建"}
                  </button>
                </div>
              </form>
            ) : (
              <div className="mt-4 space-y-4">
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-3 text-xs text-amber-800">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <span>
                    请立即妥善保存此 API key。出于安全考虑，关闭弹窗后我们将无法再次展示完整密钥。
                  </span>
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between text-xs text-slate-600">
                    <span>完整 Bearer Token（{createdSecret.name}）</span>
                    <button
                      onClick={() => copyText("secret", createdSecret.secretKey)}
                      className="inline-flex items-center gap-1 font-medium text-[#4D6BFE] hover:underline"
                    >
                      {copiedId === "secret" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedId === "secret" ? "已复制" : "复制密钥"}
                    </button>
                  </div>
                  <div className="break-all rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-xs font-semibold text-slate-900">
                    {createdSecret.secretKey}
                  </div>
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between text-xs text-slate-600">
                    <span>Cursor / Cherry Studio MCP 配置 JSON（已自动填入 Bearer Header）</span>
                    <button
                      onClick={() =>
                        copyText(
                          "cfg",
                          JSON.stringify(
                            {
                              mcpServers: {
                                "litemcp-router": {
                                  url: mcpUrl,
                                  headers: {
                                    Authorization: `Bearer ${createdSecret.secretKey}`
                                  }
                                }
                              }
                            },
                            null,
                            2
                          )
                        )
                      }
                      className="inline-flex items-center gap-1 font-medium text-[#4D6BFE] hover:underline"
                    >
                      {copiedId === "cfg" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedId === "cfg" ? "已复制配置" : "复制 MCP 配置"}
                    </button>
                  </div>
                  <pre className="overflow-x-auto rounded-xl border border-slate-200 bg-slate-900 p-3 font-mono text-[11px] text-emerald-300">
                    {JSON.stringify(
                      {
                        mcpServers: {
                          "litemcp-router": {
                            url: mcpUrl,
                            headers: {
                              Authorization: `Bearer ${createdSecret.secretKey}`
                            }
                          }
                        }
                      },
                      null,
                      2
                    )}
                  </pre>
                </div>

                <div className="flex justify-end pt-1">
                  <button
                    onClick={() => setCreateOpen(false)}
                    className="rounded-xl bg-[#4D6BFE] px-5 py-2 text-xs font-semibold text-white hover:bg-[#3B57E8]"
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
