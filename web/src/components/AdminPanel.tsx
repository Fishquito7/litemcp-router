import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Ban,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Coins,
  Crown,
  KeyRound,
  PlusCircle,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Users,
  X
} from "lucide-react";
import { apiFetch, getCurrentShanghaiMonth, shiftMonth } from "../lib/api";
import type {
  AdminApiKeyItem,
  AdminCustomServerItem,
  AdminOverviewResponse,
  AdminUserItem,
  SubscriptionPlanId,
  SubscriptionStatus,
  UsageRecord
} from "../types";

interface AdminPanelProps {
  currentAdminId: string;
  refreshSignal: number;
}

export const AdminPanel: React.FC<AdminPanelProps> = ({ currentAdminId, refreshSignal }) => {
  const [month, setMonth] = useState(getCurrentShanghaiMonth);
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [allKeys, setAllKeys] = useState<AdminApiKeyItem[]>([]);
  const [allServers, setAllServers] = useState<AdminCustomServerItem[]>([]);
  const [logs, setLogs] = useState<UsageRecord[]>([]);
  const [filterUserId, setFilterUserId] = useState("");
  const [filterTool, setFilterTool] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [topupTarget, setTopupTarget] = useState<AdminUserItem | null>(null);
  const [topupAmount, setTopupAmount] = useState("50");
  const [topupMemo, setTopupMemo] = useState("管理员增配团队测试额度");
  const [planTarget, setPlanTarget] = useState<AdminUserItem | null>(null);
  const [planForm, setPlanForm] = useState<{
    planId: SubscriptionPlanId;
    status: SubscriptionStatus;
    days: string;
    memo: string;
  }>({ planId: "pro", status: "active", days: "30", memo: "管理员调整订阅套餐" });

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const logParams = new URLSearchParams({ limit: "100" });
      if (filterUserId) logParams.set("userId", filterUserId);
      if (filterTool.trim()) logParams.set("toolId", filterTool.trim());

      const [ov, us, ks, srvs, lg] = await Promise.all([
        apiFetch<AdminOverviewResponse>(`/api/admin/overview?month=${encodeURIComponent(month)}`),
        apiFetch<{ ok: boolean; users: AdminUserItem[] }>("/api/admin/users"),
        apiFetch<{ ok: boolean; keys: AdminApiKeyItem[] }>("/api/admin/keys"),
        apiFetch<{ ok: boolean; servers: AdminCustomServerItem[] }>("/api/admin/servers"),
        apiFetch<{ ok: boolean; logs: UsageRecord[] }>(`/api/admin/usage/logs?${logParams.toString()}`)
      ]);
      setOverview(ov);
      setUsers(us.users ?? []);
      setAllKeys(ks.keys ?? []);
      setAllServers(srvs.servers ?? []);
      setLogs(lg.logs ?? []);
    } catch (err) {
      setMessage(`加载失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setLoading(false);
    }
  }, [month, filterUserId, filterTool]);

  useEffect(() => {
    void loadAll();
  }, [loadAll, refreshSignal]);

  const handleBalanceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!topupTarget) return;
    const deltaYuan = Number(topupAmount);
    if (!Number.isFinite(deltaYuan) || deltaYuan === 0) return;
    try {
      await apiFetch(`/api/admin/users/${encodeURIComponent(topupTarget.id)}/balance`, {
        method: "POST",
        body: JSON.stringify({ deltaYuan, memo: topupMemo })
      });
      setMessage(
        `已为队员 ${topupTarget.username} ${deltaYuan > 0 ? "充值" : "扣减"} ¥${Math.abs(deltaYuan).toFixed(2)}`
      );
      setTopupTarget(null);
      await loadAll();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePlanSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!planTarget) return;
    try {
      await apiFetch(`/api/admin/users/${encodeURIComponent(planTarget.id)}/subscription`, {
        method: "POST",
        body: JSON.stringify({
          planId: planForm.planId,
          status: planForm.status,
          days: Number(planForm.days) || 30,
          memo: planForm.memo
        })
      });
      setMessage(
        `已更新队员 ${planTarget.username} 订阅套餐为 ${
          planForm.planId === "pro" ? "专业版 (¥16.6/月)" : "基础版 (¥7.9/月)"
        } (${planForm.status === "active" ? "生效中" : "已过期"})`
      );
      setPlanTarget(null);
      await loadAll();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const toggleUserStatus = async (u: AdminUserItem) => {
    const nextStatus = u.status === "active" ? "suspended" : "active";
    try {
      await apiFetch(`/api/admin/users/${encodeURIComponent(u.id)}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus })
      });
      setMessage(`已将用户 ${u.username} 状态更新为 ${nextStatus === "active" ? "正常启用" : "停用冻结"}`);
      await loadAll();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const revokeAnyKey = async (k: AdminApiKeyItem) => {
    if (!confirm(`确定强制吊销队员 ${k.username} 的密钥「${k.name}」吗？`)) return;
    try {
      await apiFetch(`/api/admin/keys/${encodeURIComponent(k.id)}`, { method: "DELETE" });
      setMessage(`已吊销 ${k.username} 的密钥 ${k.keyPrefix}`);
      await loadAll();
    } catch (err) {
      setMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const dailySeries = overview?.monthlySummary.dailySeries ?? [];
  const maxReqs = Math.max(5, ...dailySeries.map((d) => d.requests));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">团队全局监控与管理</h1>
            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-[#4D6BFE] ring-1 ring-indigo-200">
              <ShieldAlert className="h-3.5 w-3.5" />
              仅管理员可见
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            实时巡检所有测试队员的 MCP 调用频次、Token 消耗、计费余额与 API Key 状态，支持一键增配额度或冻结异常账号
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="inline-flex items-center rounded-xl border border-slate-200 bg-white px-1 py-1 text-xs font-medium text-slate-700">
            <button
              onClick={() => setMonth((m) => shiftMonth(m, -1))}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="min-w-[84px] text-center font-mono">{month}</span>
            <button
              onClick={() => setMonth((m) => shiftMonth(m, 1))}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
          <button
            onClick={() => void loadAll()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            刷新全队数据
          </button>
        </div>
      </div>

      {message && (
        <div className="flex items-center justify-between rounded-xl border border-indigo-200 bg-[#EEF2FF] px-4 py-2.5 text-xs text-indigo-900">
          <span>{message}</span>
          <button onClick={() => setMessage(null)} className="text-indigo-500 hover:text-indigo-800">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Global Team KPIs */}
      {overview && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div className="ds-card rounded-2xl p-5">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>已注册队员数</span>
              <Users className="h-4 w-4 text-[#4D6BFE]" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold text-slate-900">
              {overview.teamStats.totalUsers}
              <span className="ml-1.5 text-xs font-normal text-slate-400">
                (队员 {overview.teamStats.standardUsers} · 正常 {overview.teamStats.activeUsers})
              </span>
            </div>
          </div>

          <div className="ds-card rounded-2xl p-5">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>全队活跃 API Key</span>
              <KeyRound className="h-4 w-4 text-[#4D6BFE]" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold text-slate-900">
              {overview.teamStats.activeApiKeys}
              <span className="ml-1.5 text-xs font-normal text-slate-400">
                / {overview.teamStats.totalApiKeys} 总计 · 在线会话 {overview.activeMcpSessions}
              </span>
            </div>
          </div>

          <div className="ds-card rounded-2xl p-5">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>全队累计调用次数</span>
              <Activity className="h-4 w-4 text-[#4D6BFE]" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold text-slate-900">
              {overview.teamStats.totalLifetimeRequests.toLocaleString()}
              <span className="ml-1.5 text-xs font-normal text-slate-400">
                (本月 {overview.monthlySummary.totals.requests})
              </span>
            </div>
          </div>

          <div className="ds-card rounded-2xl p-5">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>全队累计计费 / 节省</span>
              <Coins className="h-4 w-4 text-emerald-600" />
            </div>
            <div className="mt-2 font-mono text-2xl font-bold text-slate-900">
              ¥{overview.teamStats.totalLifetimeSpentYuan.toFixed(4)}
            </div>
            <div className="mt-1 text-xs text-emerald-600 tabular-nums">
              全队共省 {overview.teamStats.totalLifetimeSavedTokens.toLocaleString()} Tokens
            </div>
          </div>
        </div>
      )}

      {/* Team Daily Calls Bar Chart */}
      <div className="ds-card rounded-2xl p-5">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">全队 {month} 每日 API 请求量趋势</h3>
          <span className="font-mono text-xs text-slate-500">
            本月合计 {overview?.monthlySummary.totals.requests ?? 0} 次 · ¥
            {(overview?.monthlySummary.totals.costYuan ?? 0).toFixed(4)}
          </span>
        </div>
        <div className="flex h-32 items-end gap-1 border-b border-slate-200 px-1 pt-2">
          {dailySeries.map((d) => {
            const pct = d.requests > 0 ? Math.max(6, (d.requests / maxReqs) * 100) : 0;
            return (
              <div
                key={d.date}
                title={`${d.date}: ${d.requests} 次请求 · ¥${d.costYuan.toFixed(5)} · ${d.totalTokens} tok`}
                className="flex h-full flex-1 flex-col items-center justify-end"
              >
                <div
                  className="w-full max-w-[16px] rounded-t bg-[#4D6BFE] transition hover:bg-[#3B57E8]"
                  style={{ height: `${pct}%` }}
                />
              </div>
            );
          })}
        </div>
      </div>

      {/* Teammate Usage & Balance Table */}
      <div className="ds-card overflow-hidden rounded-2xl">
        <div className="border-b border-slate-100 px-5 py-4">
          <h3 className="text-sm font-semibold text-slate-900">队员账户用量排行与额度管控</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/70 text-slate-500">
                <th className="px-5 py-3 font-medium">队员 / 角色</th>
                <th className="px-3 py-3 font-medium">订阅套餐</th>
                <th className="px-3 py-3 font-medium text-right">活跃 Key</th>
                <th className="px-3 py-3 font-medium text-right">托管 / 工具</th>
                <th className="px-3 py-3 font-medium text-right">总调用</th>
                <th className="px-3 py-3 font-medium text-right">钱包余额</th>
                <th className="px-3 py-3 font-medium">最近活跃</th>
                <th className="px-3 py-3 font-medium">状态</th>
                <th className="px-5 py-3 font-medium text-right">管理员操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {users.map((u) => (
                <tr key={u.id} className="hover:bg-slate-50">
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-slate-900">{u.username}</span>
                      {u.role === "admin" && (
                        <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-[#4D6BFE]">
                          ADMIN
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {u.displayName} · {u.email}
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          u.subscription?.planId === "pro"
                            ? "bg-[#EEF2FF] text-[#4D6BFE]"
                            : "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {u.subscription?.planId === "pro" ? "专业版 ¥16.6" : "基础版 ¥7.9"}
                      </span>
                      {u.subscription?.status === "expired" && (
                        <span className="rounded-full bg-rose-50 px-1.5 py-0.5 text-[10px] text-rose-600">
                          已过期
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-slate-400">
                      至 {u.subscription?.currentPeriodEnd ? new Date(u.subscription.currentPeriodEnd).toLocaleDateString() : "—"}
                    </div>
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-slate-600">
                    {u.activeKeyCount}/{u.totalKeyCount}
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-slate-600">
                    {u.customServerCount ?? 0} 服 · {u.mountedToolCount ?? 0} 工具
                  </td>
                  <td className="px-3 py-3 text-right font-mono font-semibold text-slate-800">
                    {u.totalRequests.toLocaleString()}
                  </td>
                  <td className="px-3 py-3 text-right font-mono font-semibold text-emerald-700">
                    ¥{u.balanceYuan.toFixed(2)}
                  </td>
                  <td className="px-3 py-3 text-slate-500">
                    {u.lastActiveAt ? new Date(u.lastActiveAt).toLocaleString() : "—"}
                  </td>
                  <td className="px-3 py-3">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        u.status === "active"
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-rose-50 text-rose-700"
                      }`}
                    >
                      {u.status === "active" ? "正常" : "已停用"}
                    </span>
                  </td>
                  <td className="px-5 py-3 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        onClick={() => {
                          setPlanTarget(u);
                          setPlanForm({
                            planId: u.subscription?.planId ?? "starter",
                            status: u.subscription?.status ?? "active",
                            days: "30",
                            memo: "管理员配置套餐"
                          });
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-violet-50 px-2.5 py-1 text-[11px] font-medium text-violet-700 hover:bg-violet-100"
                      >
                        <Crown className="h-3 w-3" />
                        套餐
                      </button>
                      <button
                        onClick={() => {
                          setTopupTarget(u);
                          setTopupAmount("50");
                        }}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#EEF2FF] px-2.5 py-1 text-[11px] font-medium text-[#4D6BFE] hover:bg-indigo-100"
                      >
                        <PlusCircle className="h-3 w-3" />
                        调额
                      </button>
                      <button
                        onClick={() => setFilterUserId(u.id)}
                        className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-100"
                      >
                        看日志
                      </button>
                      {u.id !== currentAdminId && (
                        <button
                          onClick={() => void toggleUserStatus(u)}
                          className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium ${
                            u.status === "active"
                              ? "text-rose-600 hover:bg-rose-50"
                              : "text-emerald-600 hover:bg-emerald-50"
                          }`}
                        >
                          {u.status === "active" ? (
                            <>
                              <Ban className="h-3 w-3" /> 停用
                            </>
                          ) : (
                            <>
                              <CheckCircle2 className="h-3 w-3" /> 启用
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* All Team Custom Hosted MCP Servers (Sanitized Metadata Only) */}
      <div className="ds-card overflow-hidden rounded-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h3 className="text-sm font-semibold text-slate-900">
            队员自定义托管 MCP 清单（共 {allServers.length} 个 · 密钥已脱敏隔离）
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/70 text-slate-500">
                <th className="px-5 py-2.5 font-medium">所属队员</th>
                <th className="px-3 py-2.5 font-medium">服务名称 / 前缀</th>
                <th className="px-3 py-2.5 font-medium">传输 / 鉴权</th>
                <th className="px-3 py-2.5 font-medium text-right">工具数</th>
                <th className="px-3 py-2.5 font-medium text-right">累计调用</th>
                <th className="px-5 py-2.5 font-medium text-right">运行态</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {allServers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-slate-400">
                    暂无队员托管自定义 MCP 服务
                  </td>
                </tr>
              ) : (
                allServers.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50">
                    <td className="px-5 py-2.5 font-medium text-slate-900">{s.ownerUsername}</td>
                    <td className="px-3 py-2.5">
                      <div className="font-medium text-slate-800">{s.name}</div>
                      <div className="font-mono text-[10px] text-slate-400">{s.slug}__*</div>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] text-slate-600">
                      {s.transport.toUpperCase()} · {s.auth.type.toUpperCase()}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-slate-700">{s.toolCount}</td>
                    <td className="px-3 py-2.5 text-right font-mono text-slate-700">{s.callCount}</td>
                    <td className="px-5 py-2.5 text-right font-mono text-[11px] text-slate-500">
                      {s.runtimeState === "ready"
                        ? s.pid
                          ? `READY (PID ${s.pid})`
                          : "CONNECTED"
                        : "DORMANT"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* All Team API Keys Oversight */}
      <div className="ds-card overflow-hidden rounded-2xl">
        <div className="border-b border-slate-100 px-5 py-4">
          <h3 className="text-sm font-semibold text-slate-900">全队 API Key 清单（可强制吊销）</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/70 text-slate-500">
                <th className="px-5 py-2.5 font-medium">所属队员</th>
                <th className="px-3 py-2.5 font-medium">Key 名称</th>
                <th className="px-3 py-2.5 font-medium">掩码前缀</th>
                <th className="px-3 py-2.5 font-medium text-right">调用</th>
                <th className="px-3 py-2.5 font-medium text-right">消费</th>
                <th className="px-3 py-2.5 font-medium">状态</th>
                <th className="px-5 py-2.5 font-medium text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {allKeys.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-slate-400">
                    暂无队员创建 API Key
                  </td>
                </tr>
              ) : (
                allKeys.map((k) => (
                  <tr key={k.id} className="hover:bg-slate-50">
                    <td className="px-5 py-2.5 font-medium text-slate-900">{k.username}</td>
                    <td className="px-3 py-2.5 text-slate-700">{k.name}</td>
                    <td className="px-3 py-2.5 font-mono text-slate-500">{k.keyPrefix}</td>
                    <td className="px-3 py-2.5 text-right font-mono text-slate-700">{k.totalRequests}</td>
                    <td className="px-3 py-2.5 text-right font-mono text-slate-800">
                      ¥{k.totalCostYuan.toFixed(5)}
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          k.status === "active"
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-slate-100 text-slate-500"
                        }`}
                      >
                        {k.status === "active" ? "正常" : "已吊销"}
                      </span>
                    </td>
                    <td className="px-5 py-2.5 text-right">
                      {k.status === "active" ? (
                        <button
                          onClick={() => void revokeAnyKey(k)}
                          className="inline-flex items-center gap-1 rounded px-2 py-1 text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" /> 强制吊销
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

      {/* All Teammates Audit Logs */}
      <div className="ds-card rounded-2xl p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-slate-900">全队实时调用审计流水</h3>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={filterUserId}
              onChange={(e) => setFilterUserId(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
            >
              <option value="">全部队员</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.username} ({u.displayName})
                </option>
              ))}
            </select>
            <input
              type="text"
              value={filterTool}
              onChange={(e) => setFilterTool(e.target.value)}
              placeholder="按 tool_id 筛选..."
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 focus:border-[#4D6BFE] focus:outline-none"
            />
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 text-slate-400">
                <th className="py-2 pr-3 font-medium">时间</th>
                <th className="py-2 pr-3 font-medium">队员</th>
                <th className="py-2 pr-3 font-medium">API Key / 通道</th>
                <th className="py-2 pr-3 font-medium">工具</th>
                <th className="py-2 pr-3 font-medium text-right">计费 Tokens</th>
                <th className="py-2 pr-3 font-medium text-right">计费金额</th>
                <th className="py-2 pr-3 font-medium text-right">延迟</th>
                <th className="py-2 font-medium text-right">状态</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-slate-400">
                    暂无匹配的调用日志
                  </td>
                </tr>
              ) : (
                logs.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-50">
                    <td className="py-2 pr-3 font-mono text-[11px] text-slate-500">
                      {new Date(l.timestamp).toLocaleString()}
                    </td>
                    <td className="py-2 pr-3 font-medium text-slate-900">{l.username}</td>
                    <td className="py-2 pr-3 text-slate-600">{l.apiKeyName}</td>
                    <td className="py-2 pr-3 font-mono text-[#4D6BFE]">{l.toolId}</td>
                    <td className="py-2 pr-3 text-right font-mono text-slate-600">
                      {(l.inputTokens + l.outputTokens).toLocaleString()}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono font-semibold text-slate-900">
                      ¥{l.costYuan.toFixed(5)}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono text-slate-500">{l.latencyMs}ms</td>
                    <td className="py-2 text-right">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          l.status === "ok"
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-amber-50 text-amber-700"
                        }`}
                      >
                        {l.status === "ok" ? "成功" : l.status}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Admin Subscription Plan Modal */}
      {planTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm">
          <div className="ds-card relative w-full max-w-md rounded-2xl p-6 shadow-xl">
            <button
              onClick={() => setPlanTarget(null)}
              className="absolute right-4 top-4 rounded-lg p-1 text-slate-400 hover:bg-slate-100"
            >
              <X className="h-5 w-5" />
            </button>
            <h3 className="text-base font-semibold text-slate-900">
              调整队员订阅套餐：{planTarget.username}
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              当前已挂载 {planTarget.mountedToolCount ?? 0} 个工具 · 基础版(≤50工具 ¥7.9/月) / 专业版(&gt;50工具 ¥16.6/月)
            </p>
            <form onSubmit={(e) => void handlePlanSubmit(e)} className="mt-4 space-y-3">
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { id: "starter", label: "基础版 · ¥7.9/月 (≤50)" },
                    { id: "pro", label: "专业版 · ¥16.6/月 (>50)" }
                  ] as const
                ).map((opt) => (
                  <button
                    type="button"
                    key={opt.id}
                    onClick={() => setPlanForm({ ...planForm, planId: opt.id })}
                    className={`rounded-xl border px-3 py-2 text-xs font-medium transition ${
                      planForm.planId === opt.id
                        ? "border-[#4D6BFE] bg-[#EEF2FF] text-[#4D6BFE]"
                        : "border-slate-200 bg-white text-slate-600"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">订阅状态</label>
                  <select
                    value={planForm.status}
                    onChange={(e) =>
                      setPlanForm({ ...planForm, status: e.target.value as SubscriptionStatus })
                    }
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs focus:border-[#4D6BFE] focus:outline-none"
                  >
                    <option value="active">生效中 (Active)</option>
                    <option value="expired">已过期 (Expired)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">有效期（天）</label>
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    value={planForm.days}
                    onChange={(e) => setPlanForm({ ...planForm, days: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs focus:border-[#4D6BFE] focus:outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">备注</label>
                <input
                  type="text"
                  value={planForm.memo}
                  onChange={(e) => setPlanForm({ ...planForm, memo: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs focus:border-[#4D6BFE] focus:outline-none"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPlanTarget(null)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-xs text-slate-600 hover:bg-slate-50"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-[#4D6BFE] px-5 py-2 text-xs font-semibold text-white hover:bg-[#3B57E8]"
                >
                  保存套餐配置
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Admin Balance Adjustment Modal */}
      {topupTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm">
          <div className="ds-card relative w-full max-w-md rounded-2xl p-6 shadow-xl">
            <button
              onClick={() => setTopupTarget(null)}
              className="absolute right-4 top-4 rounded-lg p-1 text-slate-400 hover:bg-slate-100"
            >
              <X className="h-5 w-5" />
            </button>
            <h3 className="text-base font-semibold text-slate-900">
              调整队员额度：{topupTarget.username}
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              当前余额：¥{topupTarget.balanceYuan.toFixed(4)}（正数为充值，负数为扣减）
            </p>
            <form onSubmit={(e) => void handleBalanceSubmit(e)} className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">变动金额（元）</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={topupAmount}
                  onChange={(e) => setTopupAmount(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-sm focus:border-[#4D6BFE] focus:outline-none"
                />
                <div className="mt-2 flex gap-2">
                  {["20", "50", "100", "-10"].map((preset) => (
                    <button
                      type="button"
                      key={preset}
                      onClick={() => setTopupAmount(preset)}
                      className="rounded-lg border border-slate-200 px-2.5 py-1 font-mono text-xs text-slate-600 hover:border-[#4D6BFE] hover:text-[#4D6BFE]"
                    >
                      {Number(preset) > 0 ? `+¥${preset}` : `-¥${Math.abs(Number(preset))}`}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">流水备注</label>
                <input
                  type="text"
                  value={topupMemo}
                  onChange={(e) => setTopupMemo(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs focus:border-[#4D6BFE] focus:outline-none"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setTopupTarget(null)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-xs text-slate-600 hover:bg-slate-50"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-[#4D6BFE] px-5 py-2 text-xs font-semibold text-white hover:bg-[#3B57E8]"
                >
                  确认生效
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
