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
        apiFetch<{ ok: boolean; logs: UsageRecord[] }>(
          `/api/admin/usage/logs?${logParams.toString()}`
        )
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
      setMessage(
        `已将用户 ${u.username} 状态更新为 ${nextStatus === "active" ? "正常启用" : "停用冻结"}`
      );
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
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="mb-2 flex items-center gap-2.5">
            <h1 className="text-[24px] font-semibold leading-[32px] tracking-tight text-[#f9fafb]">
              团队全局监控与管理
            </h1>
            <span className="ds-tag-info inline-flex h-[22px] items-center gap-1 rounded-[4px] px-2 text-[11px] font-medium">
              <ShieldAlert className="h-3 w-3" />
              仅管理员可见
            </span>
          </div>
          <p className="text-[14px] leading-[22px] text-[#adb2b8]">
            实时巡检团队成员的 MCP 调用频次、Token 消耗、订阅套餐、钱包余额与 API Key 状态。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="ds-filter-pill">
            <span className="text-[#adb2b8]">月份</span>
            <span className="ds-filter-pill-sep" />
            <div className="inline-flex items-center gap-1">
              <button
                onClick={() => setMonth((m) => shiftMonth(m, -1))}
                className="rounded-md p-0.5 text-[#adb2b8] hover:bg-white/[0.08] hover:text-[#f9fafb]"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="min-w-[70px] text-center text-[13px]">{month}</span>
              <button
                onClick={() => setMonth((m) => shiftMonth(m, 1))}
                className="rounded-md p-0.5 text-[#adb2b8] hover:bg-white/[0.08] hover:text-[#f9fafb]"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          <button
            onClick={() => void loadAll()}
            disabled={loading}
            className="ds-btn-primary"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            刷新全队数据
          </button>
        </div>
      </div>

      {message && (
        <div className="ds-tag-info flex items-center justify-between rounded-xl px-4 py-3 text-xs">
          <span>{message}</span>
          <button onClick={() => setMessage(null)} className="opacity-75 hover:opacity-100">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Global Team KPIs */}
      {overview && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="ds-card p-5">
            <div className="flex items-center justify-between text-xs text-[#adb2b8]">
              <span>已注册队员数</span>
              <Users className="h-4 w-4 text-[#679efe]" />
            </div>
            <div className="mt-2 text-[26px] font-medium tabular-nums text-[#f9fafb]">
              {overview.teamStats.totalUsers}
            </div>
            <div className="mt-1 text-[11px] text-[#81858c]">
              队员 {overview.teamStats.standardUsers} · 正常 {overview.teamStats.activeUsers}
            </div>
          </div>

          <div className="ds-card p-5">
            <div className="flex items-center justify-between text-xs text-[#adb2b8]">
              <span>全队活跃 API Key</span>
              <KeyRound className="h-4 w-4 text-[#4ed17e]" />
            </div>
            <div className="mt-2 text-[26px] font-medium tabular-nums text-[#f9fafb]">
              {overview.teamStats.activeApiKeys}
            </div>
            <div className="mt-1 text-[11px] text-[#81858c]">
              总计 {overview.teamStats.totalApiKeys} · 在线会话 {overview.activeMcpSessions}
            </div>
          </div>

          <div className="ds-card p-5">
            <div className="flex items-center justify-between text-xs text-[#adb2b8]">
              <span>全队累计调用次数</span>
              <Activity className="h-4 w-4 text-[#60b3fe]" />
            </div>
            <div className="mt-2 text-[26px] font-medium tabular-nums text-[#f9fafb]">
              {overview.teamStats.totalLifetimeRequests.toLocaleString()}
            </div>
            <div className="mt-1 text-[11px] text-[#81858c]">
              本月 {overview.monthlySummary.totals.requests} 次
            </div>
          </div>

          <div className="ds-card p-5">
            <div className="flex items-center justify-between text-xs text-[#adb2b8]">
              <span>全队累计节省 Token</span>
              <Coins className="h-4 w-4 text-[#4ed17e]" />
            </div>
            <div className="mt-2 flex items-baseline gap-1.5">
              <span className="text-[26px] font-medium tabular-nums text-[#f9fafb]">
                {overview.teamStats.totalLifetimeSavedTokens.toLocaleString()}
              </span>
              <span className="text-xs text-[#81858c]">Tokens</span>
            </div>
            <div className="mt-1 text-[11px] text-[#4ed17e] tabular-nums">
              本月已压缩 {(overview.monthlySummary.totals.savedTokens ?? 0).toLocaleString()} Tokens
            </div>
          </div>
        </div>
      )}

      {/* Team Daily Calls Bar Chart */}
      <div className="ds-card p-5">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-[14px] font-medium text-[#f9fafb]">
            全队 {month} 每日 API 请求量趋势
          </h3>
          <span className="text-xs text-[#adb2b8] tabular-nums">
            本月合计 {overview?.monthlySummary.totals.requests ?? 0} 次 · 节省{" "}
            {(overview?.monthlySummary.totals.savedTokens ?? 0).toLocaleString()} Tokens
          </span>
        </div>
        <div className="relative flex h-36 items-end gap-1 border-b border-white/[0.12] px-1 pt-2">
          <div className="pointer-events-none absolute left-0 right-0 top-0 border-t border-white/[0.12]" />
          <div className="pointer-events-none absolute left-0 right-0 top-1/2 border-t border-white/[0.12]" />
          {dailySeries.map((d) => {
            const pct = d.requests > 0 ? Math.max(5, (d.requests / maxReqs) * 100) : 0;
            return (
              <div
                key={d.date}
                title={`${d.date}: ${d.requests} 次请求 · 已压缩 ${(d.savedTokens ?? 0).toLocaleString()} tok · 实传 ${d.totalTokens.toLocaleString()} tok`}
                className="flex h-full flex-1 flex-col items-center justify-end"
              >
                <div
                  className="w-full max-w-[14px] rounded-t-[4px] bg-[#3b82f6] transition hover:bg-[#60b3fe]"
                  style={{ height: `${pct}%` }}
                />
              </div>
            );
          })}
        </div>
      </div>

      {/* Teammate Usage & Balance Table */}
      <div>
        <h3 className="mb-3 text-[16px] font-semibold text-[#f9fafb]">队员账户用量排行与额度管控</h3>
        <div className="ds-table-wrap overflow-x-auto">
          <table className="ds-table">
            <thead>
              <tr>
                <th>队员 / 角色</th>
                <th>订阅套餐</th>
                <th className="text-right">活跃 Key</th>
                <th className="text-right">托管 / 工具</th>
                <th className="text-right">总调用</th>
                <th className="text-right">钱包余额</th>
                <th>状态</th>
                <th className="text-right">管理员操作</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {users.map((u) => (
                <tr key={u.id}>
                  <td>
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-[#f9fafb]">{u.username}</span>
                      {u.role === "admin" && (
                        <span className="ds-tag-info rounded px-1.5 py-0.5 text-[10px] font-semibold">
                          ADMIN
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[#81858c]">
                      {u.displayName} · {u.email}
                    </div>
                  </td>
                  <td>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`rounded-[4px] px-2 py-0.5 text-[10px] font-medium ${
                          u.subscription?.planId === "pro" ? "ds-tag-info" : "ds-tag-neutral"
                        }`}
                      >
                        {u.subscription?.planId === "pro" ? "专业版 ¥16.6" : "基础版 ¥7.9"}
                      </span>
                      {u.subscription?.status === "expired" && (
                        <span className="ds-tag-error rounded-[4px] px-1.5 py-0.5 text-[10px]">
                          已过期
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[10px] text-[#81858c]">
                      至{" "}
                      {u.subscription?.currentPeriodEnd
                        ? new Date(u.subscription.currentPeriodEnd).toLocaleDateString()
                        : "—"}
                    </div>
                  </td>
                  <td className="text-right text-[#cfd3d6]">
                    {u.activeKeyCount}/{u.totalKeyCount}
                  </td>
                  <td className="whitespace-nowrap text-right text-[#cfd3d6]">
                    {u.customServerCount ?? 0} 服 · {u.mountedToolCount ?? 0} 工具
                  </td>
                  <td className="text-right font-medium text-[#f9fafb]">
                    {u.totalRequests.toLocaleString()}
                  </td>
                  <td className="text-right font-medium text-[#4ed17e]">
                    ¥{u.balanceYuan.toFixed(2)}
                  </td>
                  <td>
                    <span
                      className={`inline-flex h-[21px] items-center rounded-[10px] px-2 text-[11px] font-medium ${
                        u.status === "active" ? "ds-tag-success" : "ds-tag-error"
                      }`}
                    >
                      {u.status === "active" ? "正常" : "已停用"}
                    </span>
                  </td>
                  <td className="whitespace-nowrap text-right">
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
                        className="ds-btn-ghost !h-7 !px-2 !text-[11px]"
                      >
                        <Crown className="h-3 w-3 text-[#f59e0b]" />
                        套餐
                      </button>
                      <button
                        onClick={() => {
                          setTopupTarget(u);
                          setTopupAmount("50");
                        }}
                        className="ds-btn-ghost !h-7 !px-2 !text-[11px]"
                      >
                        <PlusCircle className="h-3 w-3 text-[#679efe]" />
                        调额
                      </button>
                      <button
                        onClick={() => setFilterUserId(u.id)}
                        className="ds-btn-ghost !h-7 !px-2 !text-[11px]"
                      >
                        日志
                      </button>
                      {u.id !== currentAdminId && (
                        <button
                          onClick={() => void toggleUserStatus(u)}
                          className={`inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[11px] font-medium transition-colors ${
                            u.status === "active"
                              ? "text-[#f25a5a] hover:bg-[#f25a5a]/15"
                              : "text-[#4ed17e] hover:bg-[#233c2c]"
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

      {/* All Team Custom Hosted MCP Servers */}
      <div>
        <h3 className="mb-3 text-[16px] font-semibold text-[#f9fafb]">
          队员自定义托管 MCP 清单（共 {allServers.length} 个 · 密钥已脱敏隔离）
        </h3>
        <div className="ds-table-wrap overflow-x-auto">
          <table className="ds-table">
            <thead>
              <tr>
                <th>所属队员</th>
                <th>服务名称 / 前缀</th>
                <th>传输 / 鉴权</th>
                <th className="text-right">工具数</th>
                <th className="text-right">累计调用</th>
                <th className="text-right">运行态</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {allServers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[#81858c]">
                    暂无队员托管自定义 MCP 服务
                  </td>
                </tr>
              ) : (
                allServers.map((s) => (
                  <tr key={s.id}>
                    <td className="font-medium text-[#f9fafb]">{s.ownerUsername}</td>
                    <td>
                      <div className="font-medium text-[#f9fafb]">{s.name}</div>
                      <div className="text-[11px] text-[#81858c]">{s.slug}__*</div>
                    </td>
                    <td className="text-[12px] text-[#cfd3d6]">
                      {s.transport.toUpperCase()} · {s.auth.type.toUpperCase()}
                    </td>
                    <td className="text-right text-[#cfd3d6]">{s.toolCount}</td>
                    <td className="text-right text-[#cfd3d6]">{s.callCount}</td>
                    <td className="text-right text-[12px] text-[#adb2b8]">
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
      <div>
        <h3 className="mb-3 text-[16px] font-semibold text-[#f9fafb]">
          全队 API Key 清单（可强制吊销）
        </h3>
        <div className="ds-table-wrap overflow-x-auto">
          <table className="ds-table">
            <thead>
              <tr>
                <th>所属队员</th>
                <th>Key 名称</th>
                <th>掩码前缀</th>
                <th className="text-right">调用</th>
                <th className="text-right">消费</th>
                <th>状态</th>
                <th className="text-right">操作</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {allKeys.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-[#81858c]">
                    暂无队员创建 API Key
                  </td>
                </tr>
              ) : (
                allKeys.map((k) => (
                  <tr key={k.id}>
                    <td className="font-medium text-[#f9fafb]">{k.username}</td>
                    <td className="text-[#cfd3d6]">{k.name}</td>
                    <td className="text-[#adb2b8]">{k.keyPrefix}</td>
                    <td className="text-right text-[#cfd3d6]">{k.totalRequests}</td>
                    <td className="text-right text-[#cfd3d6]">
                      ¥{k.totalCostYuan.toFixed(5)}
                    </td>
                    <td>
                      <span
                        className={`inline-flex h-[21px] items-center rounded-[10px] px-2 text-[11px] font-medium ${
                          k.status === "active" ? "ds-tag-success" : "ds-tag-neutral"
                        }`}
                      >
                        {k.status === "active" ? "正常" : "已吊销"}
                      </span>
                    </td>
                    <td className="text-right">
                      {k.status === "active" ? (
                        <button
                          onClick={() => void revokeAnyKey(k)}
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-[#f25a5a] hover:bg-[#f25a5a]/15"
                        >
                          <Trash2 className="h-3.5 w-3.5" /> 强制吊销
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
      </div>

      {/* All Teammates Audit Logs */}
      <div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-[16px] font-semibold text-[#f9fafb]">全队实时调用审计流水</h3>
          <div className="flex flex-wrap items-center gap-2">
            <label className="ds-filter-pill cursor-pointer">
              <span className="text-[#adb2b8]">队员</span>
              <span className="ds-filter-pill-sep" />
              <select
                value={filterUserId}
                onChange={(e) => setFilterUserId(e.target.value)}
                className="cursor-pointer bg-transparent pr-1 text-[13px] text-[#f9fafb] focus:outline-none"
              >
                <option value="">全部</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.username} ({u.displayName})
                  </option>
                ))}
              </select>
            </label>
            <input
              type="text"
              value={filterTool}
              onChange={(e) => setFilterTool(e.target.value)}
              placeholder="按 tool_id 筛选..."
              className="ds-input !w-48 !rounded-full px-3.5 py-1.5 text-xs"
            />
          </div>
        </div>
        <div className="ds-table-wrap">
          <div className="ds-table-scroll max-h-[380px]">
          <table className="ds-table">
            <thead>
              <tr>
                <th>时间</th>
                <th>队员</th>
                <th>API Key / 通道</th>
                <th>工具</th>
                <th className="text-right">已压缩 Token</th>
                <th className="text-right">实传 Token</th>
                <th className="text-right">延迟</th>
                <th className="text-right">状态</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-[#81858c]">
                    暂无匹配的调用日志
                  </td>
                </tr>
              ) : (
                logs.map((l) => (
                  <tr key={l.id}>
                    <td className="whitespace-nowrap text-[12px] text-[#adb2b8]">
                      {new Date(l.timestamp).toLocaleString()}
                    </td>
                    <td className="font-medium text-[#f9fafb]">{l.username}</td>
                    <td className="text-[#cfd3d6]">{l.apiKeyName}</td>
                    <td className="text-[12px] text-[#679efe]">{l.toolId}</td>
                    <td
                      className={`text-right font-medium ${
                        l.savedTokens > 0 ? "text-[#4ed17e]" : "text-[#81858c]"
                      }`}
                    >
                      {l.savedTokens.toLocaleString()}
                    </td>
                    <td className="text-right text-[#cfd3d6]">
                      {(l.inputTokens + l.outputTokens).toLocaleString()}
                    </td>
                    <td className="whitespace-nowrap text-right text-[#adb2b8]">{l.latencyMs}ms</td>
                    <td className="whitespace-nowrap text-right">
                      <span
                        className={`inline-flex h-[21px] whitespace-nowrap items-center rounded-[10px] px-2.5 text-[11px] font-medium ${
                          l.status === "ok" ? "ds-tag-success" : "ds-tag-warn"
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
      </div>

      {/* Admin Subscription Plan Modal */}
      {planTarget && (
        <div className="fixed inset-0 z-[60] !mt-0 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]">
          <div className="ds-modal relative w-full max-w-md p-6">
            <button
              onClick={() => setPlanTarget(null)}
              className="absolute right-5 top-5 rounded-lg p-1.5 text-[#adb2b8] hover:bg-white/[0.08] hover:text-[#f9fafb]"
            >
              <X className="h-5 w-5" />
            </button>
            <h3 className="text-[16px] font-semibold text-[#f9fafb]">
              调整队员订阅套餐：{planTarget.username}
            </h3>
            <p className="mt-1 text-xs text-[#adb2b8]">
              当前已挂载 {planTarget.mountedToolCount ?? 0} 个工具 · 基础版(≤50工具 ¥7.9/月) /
              专业版(&gt;50工具 ¥16.6/月)
            </p>
            <form onSubmit={(e) => void handlePlanSubmit(e)} className="mt-4 space-y-3.5">
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { id: "starter", label: "基础版 · ¥7.9/月" },
                    { id: "pro", label: "专业版 · ¥16.6/月" }
                  ] as const
                ).map((opt) => (
                  <button
                    type="button"
                    key={opt.id}
                    onClick={() => setPlanForm({ ...planForm, planId: opt.id })}
                    className={`rounded-xl px-3 py-2.5 text-xs font-medium transition ${
                      planForm.planId === opt.id
                        ? "bg-[#f9fafb] text-[#0f1115]"
                        : "border border-white/[0.12] bg-[#232324] text-[#cfd3d6] hover:bg-[#353638]"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#cfd3d6]">订阅状态</label>
                  <select
                    value={planForm.status}
                    onChange={(e) =>
                      setPlanForm({ ...planForm, status: e.target.value as SubscriptionStatus })
                    }
                    className="ds-input px-3 py-2 text-xs"
                  >
                    <option value="active">生效中 (Active)</option>
                    <option value="expired">已过期 (Expired)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#cfd3d6]">有效期（天）</label>
                  <input
                    type="number"
                    min={1}
                    max={3650}
                    value={planForm.days}
                    onChange={(e) => setPlanForm({ ...planForm, days: e.target.value })}
                    className="ds-input px-3 py-2 text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#cfd3d6]">备注</label>
                <input
                  type="text"
                  value={planForm.memo}
                  onChange={(e) => setPlanForm({ ...planForm, memo: e.target.value })}
                  className="ds-input px-3 py-2 text-xs"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPlanTarget(null)}
                  className="ds-btn-outlined"
                >
                  取消
                </button>
                <button type="submit" className="ds-btn-primary">
                  保存套餐配置
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Admin Balance Adjustment Modal */}
      {topupTarget && (
        <div className="fixed inset-0 z-[60] !mt-0 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]">
          <div className="ds-modal relative w-full max-w-md p-6">
            <button
              onClick={() => setTopupTarget(null)}
              className="absolute right-5 top-5 rounded-lg p-1.5 text-[#adb2b8] hover:bg-white/[0.08] hover:text-[#f9fafb]"
            >
              <X className="h-5 w-5" />
            </button>
            <h3 className="text-[16px] font-semibold text-[#f9fafb]">
              调整队员额度：{topupTarget.username}
            </h3>
            <p className="mt-1 text-xs text-[#adb2b8]">
              当前余额：¥{topupTarget.balanceYuan.toFixed(4)}（正数为充值，负数为扣减）
            </p>
            <form onSubmit={(e) => void handleBalanceSubmit(e)} className="mt-4 space-y-3.5">
              <div>
                <label className="mb-1 block text-xs font-medium text-[#cfd3d6]">变动金额（元）</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={topupAmount}
                  onChange={(e) => setTopupAmount(e.target.value)}
                  className="ds-input px-3 py-2 text-sm"
                />
                <div className="mt-2 flex flex-wrap gap-2">
                  {["20", "50", "100", "-10"].map((preset) => (
                    <button
                      type="button"
                      key={preset}
                      onClick={() => setTopupAmount(preset)}
                      className={`rounded-lg px-2.5 py-1 text-xs transition ${
                        topupAmount === preset
                          ? "bg-[#f9fafb] font-medium text-[#0f1115]"
                          : "bg-[#353638] text-[#cfd3d6] hover:bg-[#43454a]"
                      }`}
                    >
                      {Number(preset) > 0 ? `+¥${preset}` : `-¥${Math.abs(Number(preset))}`}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#cfd3d6]">流水备注</label>
                <input
                  type="text"
                  value={topupMemo}
                  onChange={(e) => setTopupMemo(e.target.value)}
                  className="ds-input px-3 py-2 text-xs"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setTopupTarget(null)}
                  className="ds-btn-outlined"
                >
                  取消
                </button>
                <button type="submit" className="ds-btn-primary">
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
