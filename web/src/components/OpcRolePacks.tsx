import React, { useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Cpu,
  Power,
  PowerOff,
  Server,
  ShieldAlert
} from "lucide-react";
import { apiFetch } from "../lib/api";
import type { PacksResponse, ServerStatusSnapshot } from "../types";

interface OpcRolePacksProps {
  data: PacksResponse | null;
  onRefresh: () => void;
}

interface ToolPreviewItem {
  toolId: string;
  summaryZh: string;
  tsSignature: string;
  rawSchemaTokens: number;
  distilledTokens: number;
  returnsLargePayload: boolean;
}

export const OpcRolePacks: React.FC<OpcRolePacksProps> = ({ data, onRefresh }) => {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [probeMessage, setProbeMessage] = useState<string | null>(null);
  const [expandedServer, setExpandedServer] = useState<string | null>(null);
  const [serverTools, setServerTools] = useState<Record<string, ToolPreviewItem[]>>({});

  if (!data) {
    return (
      <div className="ds-card rounded-2xl p-8 text-center text-sm text-slate-400">
        正在加载六大 OPC 赛道工具池与进程状态…
      </div>
    );
  }

  const handleWake = async (serverId: string) => {
    setBusyId(serverId);
    setProbeMessage(null);
    try {
      const json = await apiFetch<{ server?: ServerStatusSnapshot }>(`/api/pool/wake/${serverId}`, {
        method: "POST"
      });
      if (json.server?.pid) {
        setProbeMessage(
          `✅ 真实子进程 ${serverId} 已按需懒唤醒！OS PID = ${json.server.pid}，冷启动耗时 ${json.server.wakeLatencyMs}ms。`
        );
      }
      onRefresh();
    } catch (err) {
      setProbeMessage(`调用失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyId(null);
    }
  };

  const handleInvalidAjvTest = async () => {
    setBusyId("ajv-test");
    setProbeMessage(null);
    try {
      const json = await apiFetch<{ latencyMs: number; text: string }>("/api/tools/call", {
        method: "POST",
        body: JSON.stringify({
          tool_id: "echo__ping_service",
          args: { message: 12345, repeat: "not-an-integer" }
        })
      });
      setProbeMessage(
        `🛡️ Ajv 前置免费拦截成功（耗时 ${json.latencyMs}ms，¥0.00，未唤醒子进程）：${String(json.text).split("\n")[1] ?? json.text}`
      );
      onRefresh();
    } finally {
      setBusyId(null);
    }
  };

  const handleReap = async (serverId: string) => {
    setBusyId(serverId);
    setProbeMessage(null);
    try {
      await apiFetch(`/api/pool/reap/${serverId}`, { method: "POST" });
      setProbeMessage(`💤 已主动回收 ${serverId} 子进程，当前回归 Dormant 休眠态（0 MB 常驻内存）。`);
      onRefresh();
    } finally {
      setBusyId(null);
    }
  };

  const toggleExpand = async (srv: ServerStatusSnapshot) => {
    if (expandedServer === srv.id) {
      setExpandedServer(null);
      return;
    }
    setExpandedServer(srv.id);
    if (!serverTools[srv.id]) {
      const json = await apiFetch<{ tools?: ToolPreviewItem[] }>(
        `/api/tools?serverId=${encodeURIComponent(srv.id)}`
      );
      setServerTools((prev) => ({ ...prev, [srv.id]: json.tools ?? [] }));
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">OPC 六大赛道工具池</h1>
          <p className="mt-1 text-xs text-slate-500">
            内置 {data.totalPacks} 个 OPC 岗位包、{data.totalServers} 个 MCP Server、{data.totalTools} 个注册工具（含真实 Node.js stdio 子进程按需懒唤醒）
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => void handleInvalidAjvTest()}
            disabled={busyId !== null}
            className="inline-flex items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50"
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            测试错误参数 Ajv 免费拦截
          </button>
          <button
            onClick={() => void handleWake("local-echo-mcp")}
            disabled={busyId !== null}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#4D6BFE] px-3 py-2 text-xs font-semibold text-white hover:bg-[#3B57E8] disabled:opacity-50"
          >
            <Power className="h-3.5 w-3.5" />
            懒唤醒真实子进程
          </button>
          <button
            onClick={() => void handleReap("local-echo-mcp")}
            disabled={busyId !== null}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <PowerOff className="h-3.5 w-3.5" />
            立即回收休眠
          </button>
        </div>
      </div>

      {probeMessage && (
        <div className="rounded-xl border border-[#C7D2FE] bg-[#EEF2FF] px-4 py-3 text-xs text-slate-800">
          {probeMessage}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {data.packs.map((pack) => (
          <div key={pack.id} className="ds-card rounded-2xl p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="inline-block rounded-full bg-[#EEF2FF] px-2.5 py-0.5 text-[11px] font-medium text-[#4D6BFE]">
                  {pack.track}
                </span>
                <h3 className="mt-1.5 text-base font-semibold text-slate-900">{pack.name}</h3>
                <p className="mt-1 text-xs text-slate-500">{pack.description}</p>
              </div>
              <div className="shrink-0 rounded-xl bg-slate-50 px-3 py-1.5 text-right ring-1 ring-slate-200/70">
                <div className="font-mono text-lg font-bold text-[#4D6BFE]">{pack.toolCount}</div>
                <div className="text-[10px] text-slate-500">已索引工具</div>
              </div>
            </div>

            <div className="mt-4 space-y-2">
              {pack.servers.map((srv) => {
                const isReal = srv.source === "real";
                const isReady = srv.state === "ready";
                const isExpanded = expandedServer === srv.id;

                return (
                  <div
                    key={srv.id}
                    className={`rounded-xl border transition ${
                      isReal
                        ? "border-[#C7D2FE] bg-[#EEF2FF]/45"
                        : "border-slate-200/80 bg-slate-50/60"
                    }`}
                  >
                    <button
                      onClick={() => void toggleExpand(srv)}
                      className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        {isReal ? (
                          <Cpu className="h-4 w-4 shrink-0 text-[#4D6BFE]" />
                        ) : (
                          <Server className="h-4 w-4 shrink-0 text-slate-400" />
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-xs font-semibold text-slate-900">
                              {srv.name}
                            </span>
                            {isReal && (
                              <span className="rounded bg-[#4D6BFE] px-1.5 py-0.5 font-mono text-[10px] font-medium text-white">
                                REAL STDIO
                              </span>
                            )}
                          </div>
                          <div className="truncate font-mono text-[11px] text-slate-500">
                            {srv.id} · {srv.toolCount} tools · 调用 {srv.callCount} 次
                            {srv.pid ? ` · PID ${srv.pid}` : ""}
                            {srv.wakeLatencyMs !== null ? ` · 唤醒 ${srv.wakeLatencyMs}ms` : ""}
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                            isReady
                              ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                              : "bg-slate-200/70 text-slate-600"
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              isReady ? "bg-emerald-500 animate-pulse" : "bg-slate-400"
                            }`}
                          />
                          {isReady ? (srv.pid ? `READY (PID ${srv.pid})` : "ACTIVE") : "DORMANT (0MB)"}
                        </span>
                        {isExpanded ? (
                          <ChevronUp className="h-4 w-4 text-slate-400" />
                        ) : (
                          <ChevronDown className="h-4 w-4 text-slate-400" />
                        )}
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="border-t border-slate-200/80 px-3.5 py-2.5">
                        <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                          {(serverTools[srv.id] ?? []).map((t) => (
                            <div
                              key={t.toolId}
                              className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-[11px]"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-mono font-semibold text-[#4D6BFE]">{t.toolId}</span>
                                <span className="shrink-0 font-mono text-[10px] font-medium text-emerald-600">
                                  {t.rawSchemaTokens} → {t.distilledTokens} tok
                                </span>
                              </div>
                              <div className="mt-0.5 text-slate-600">{t.summaryZh}</div>
                              <div className="mt-1 truncate font-mono text-[10px] text-slate-400">
                                {t.tsSignature}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
