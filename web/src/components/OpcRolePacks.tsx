import React, { useState } from "react";
import {
  Cpu,
  Power,
  PowerOff,
  ShieldAlert,
  Sparkles,
  Server,
  ChevronDown,
  ChevronUp
} from "lucide-react";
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
      <div className="glass-card rounded-2xl p-8 text-center text-sm text-slate-400">
        正在加载六大 OPC 赛道工具池与进程状态…
      </div>
    );
  }

  const handleWake = async (serverId: string) => {
    setBusyId(serverId);
    setProbeMessage(null);
    try {
      const res = await fetch(`/api/pool/wake/${serverId}`, { method: "POST" });
      const json = await res.json();
      if (json.server?.pid) {
        setProbeMessage(
          `✅ 真实子进程 ${serverId} 已被按需懒唤醒！OS PID = ${json.server.pid}，冷启动耗时 ${json.server.wakeLatencyMs}ms。`
        );
      }
      onRefresh();
    } finally {
      setBusyId(null);
    }
  };

  const handleInvalidAjvTest = async () => {
    setBusyId("ajv-test");
    setProbeMessage(null);
    try {
      const res = await fetch("/api/tools/call", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tool_id: "echo__ping_service",
          args: { message: 12345, repeat: "not-an-integer" }
        })
      });
      const json = await res.json();
      setProbeMessage(
        `🛡️ Ajv 前置拦截成功（耗时 ${json.latencyMs}ms，未唤醒子进程！）：${String(json.text).split("\n")[1] ?? json.text}`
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
      await fetch(`/api/pool/reap/${serverId}`, { method: "POST" });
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
      const res = await fetch(`/api/tools?serverId=${encodeURIComponent(srv.id)}`);
      const json = await res.json();
      setServerTools((prev) => ({ ...prev, [srv.id]: json.tools ?? [] }));
    }
  };

  return (
    <div className="space-y-5">
      <div className="glass-card flex flex-wrap items-center justify-between gap-4 rounded-2xl p-5">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Sparkles className="h-4 w-4 text-cyan-400" />
            呼应上海青年 OPC 创新创业大赛 · 六大赛道 215+ 工具池与懒唤醒连接池
          </div>
          <p className="mt-1 text-xs text-slate-400">
            内置 {data.totalPacks} 个 OPC 超级个体岗位包、{data.totalServers} 个 MCP Server（含真实 Node.js stdio 子进程{" "}
            <code className="text-cyan-300">local-echo-mcp</code>），平时休眠 0 MB 内存，Ajv 校验通过后毫秒级按需拉起。
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => void handleInvalidAjvTest()}
            disabled={busyId !== null}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-300 hover:bg-amber-500/20 disabled:opacity-50"
          >
            <ShieldAlert className="h-3.5 w-3.5" />
            测试错误参数 Ajv 拦截（不唤醒）
          </button>
          <button
            onClick={() => void handleWake("local-echo-mcp")}
            disabled={busyId !== null}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
          >
            <Power className="h-3.5 w-3.5" />
            懒唤醒真实子进程
          </button>
          <button
            onClick={() => void handleReap("local-echo-mcp")}
            disabled={busyId !== null}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-600 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-700 disabled:opacity-50"
          >
            <PowerOff className="h-3.5 w-3.5" />
            立即回收休眠
          </button>
        </div>
      </div>

      {probeMessage && (
        <div className="rounded-xl border border-cyan-500/30 bg-cyan-950/40 px-4 py-3 text-xs text-cyan-200">
          {probeMessage}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {data.packs.map((pack) => (
          <div key={pack.id} className="glass-card rounded-2xl p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="inline-block rounded-full bg-indigo-500/15 px-2.5 py-0.5 text-[11px] font-medium text-indigo-300">
                  {pack.track}
                </span>
                <h3 className="mt-1.5 text-base font-semibold text-white">{pack.name}</h3>
                <p className="mt-1 text-xs text-slate-400">{pack.description}</p>
              </div>
              <div className="shrink-0 rounded-xl bg-slate-900/90 px-3 py-1.5 text-right">
                <div className="font-mono text-lg font-bold text-cyan-400">{pack.toolCount}</div>
                <div className="text-[10px] text-slate-400">已索引工具</div>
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
                        ? "border-cyan-500/40 bg-cyan-950/20"
                        : "border-slate-800 bg-slate-900/60"
                    }`}
                  >
                    <button
                      onClick={() => void toggleExpand(srv)}
                      className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        {isReal ? (
                          <Cpu className="h-4 w-4 shrink-0 text-cyan-400" />
                        ) : (
                          <Server className="h-4 w-4 shrink-0 text-slate-400" />
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-xs font-semibold text-slate-100">
                              {srv.name}
                            </span>
                            {isReal && (
                              <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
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
                              ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30"
                              : "bg-slate-800 text-slate-400"
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              isReady ? "bg-emerald-400 animate-pulse" : "bg-slate-500"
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
                      <div className="border-t border-slate-800/80 px-3.5 py-2.5">
                        <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                          {(serverTools[srv.id] ?? []).map((t) => (
                            <div
                              key={t.toolId}
                              className="rounded-lg bg-slate-950/90 px-2.5 py-2 text-[11px]"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-mono font-medium text-cyan-300">{t.toolId}</span>
                                <span className="shrink-0 font-mono text-[10px] text-emerald-400">
                                  {t.rawSchemaTokens} → {t.distilledTokens} tok
                                </span>
                              </div>
                              <div className="mt-0.5 text-slate-400">{t.summaryZh}</div>
                              <div className="mt-1 truncate font-mono text-[10px] text-slate-500">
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
