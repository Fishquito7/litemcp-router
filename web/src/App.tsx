import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  BarChart3,
  Boxes,
  Cpu,
  Plug,
  Radio,
  Sparkles,
  Zap
} from "lucide-react";
import { ArenaCompare } from "./components/ArenaCompare";
import { JudgeConnectModal } from "./components/JudgeConnectModal";
import { OpcRolePacks } from "./components/OpcRolePacks";
import { RouteTraceView } from "./components/RouteTraceView";
import { TokenLedgerPanel } from "./components/TokenLedgerPanel";
import type { LedgerEvent, OverviewResponse, PacksResponse } from "./types";

type TabId = "arena" | "ledger" | "router" | "packs";

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>("arena");
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [packs, setPacks] = useState<PacksResponse | null>(null);
  const [events, setEvents] = useState<LedgerEvent[]>([]);
  const [sseConnected, setSseConnected] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);

  const fetchAll = useCallback(async () => {
    try {
      const [ovRes, pkRes] = await Promise.all([fetch("/api/overview"), fetch("/api/packs")]);
      if (ovRes.ok) {
        const ov = (await ovRes.json()) as OverviewResponse;
        setOverview(ov);
        setEvents(ov.recentEvents ?? []);
      }
      if (pkRes.ok) {
        setPacks((await pkRes.json()) as PacksResponse);
      }
    } catch {
      // ignore transient network errors
    }
  }, []);

  useEffect(() => {
    void fetchAll();

    const es = new EventSource("/api/events");
    es.onopen = () => setSseConnected(true);
    es.onerror = () => setSseConnected(false);

    es.addEventListener("ledger", (msg) => {
      try {
        const payload = JSON.parse((msg as MessageEvent).data) as {
          event: LedgerEvent;
          summary: OverviewResponse["tokens"];
        };
        setEvents((prev) => [payload.event, ...prev].slice(0, 40));
        setOverview((prev) => (prev ? { ...prev, tokens: payload.summary } : prev));
      } catch {
        // ignore parse failure
      }
    });

    es.addEventListener("pool", () => {
      void fetchAll();
    });

    return () => {
      es.close();
    };
  }, [fetchAll]);

  const tabs: Array<{ id: TabId; label: string; icon: React.ReactNode }> = [
    { id: "arena", label: "同屏三方实测台", icon: <Zap className="h-4 w-4" /> },
    { id: "ledger", label: "KV-Cache 省钱账本", icon: <BarChart3 className="h-4 w-4" /> },
    { id: "router", label: "混合语义路由解剖", icon: <Cpu className="h-4 w-4" /> },
    { id: "packs", label: "OPC 六大赛道工具池", icon: <Boxes className="h-4 w-4" /> }
  ];

  return (
    <div className="min-h-screen pb-12 text-slate-100">
      {/* Top Control Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#070b14]/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500 to-indigo-600 shadow-lg shadow-cyan-500/20">
              <Sparkles className="h-5 w-5 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-tight text-white">LiteMCP-Router</h1>
                <span className="rounded-full bg-cyan-500/15 px-2 py-0.5 font-mono text-[10px] font-medium text-cyan-300 ring-1 ring-cyan-500/30">
                  OPC 双栈语义路由网关
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                上海市青年 OPC 创新创业大赛 · 方向一：AI工具与基础技术 · 实时评委验收工作台
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-mono text-[11px] ${
                sseConnected
                  ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30"
                  : "bg-slate-800 text-slate-400"
              }`}
            >
              <Radio className={`h-3 w-3 ${sseConnected ? "animate-pulse" : ""}`} />
              {sseConnected ? "SSE 实时遥测在线" : "重连中…"}
            </span>

            {overview && (
              <span className="hidden rounded-full bg-slate-900 px-2.5 py-1 font-mono text-[11px] text-slate-300 ring-1 ring-slate-700 sm:inline-flex">
                向量引擎: {overview.gateway.embedModel}
              </span>
            )}

            <button
              onClick={() => setConnectOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 shadow-md shadow-cyan-500/20 transition hover:bg-cyan-400"
            >
              <Plug className="h-3.5 w-3.5" />
              评委一键接入 /mcp
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-7xl px-4 pt-6 sm:px-6">
        {/* Compact Hero KPI Ribbon */}
        {overview && (
          <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-5">
            <div className="glass-card rounded-xl px-4 py-3">
              <div className="text-[11px] text-slate-400">注册 OPC 工具规模</div>
              <div className="mt-1 font-mono text-xl font-bold text-white">
                {overview.tokens.totalToolsRegistered}{" "}
                <span className="text-xs font-normal text-slate-400">
                  / {overview.servers.total} Servers
                </span>
              </div>
            </div>
            <div className="glass-card rounded-xl px-4 py-3">
              <div className="text-[11px] text-slate-400">全量原生 Schema 体积</div>
              <div className="mt-1 font-mono text-xl font-bold text-rose-300">
                {overview.tokens.fullCatalogTokens.toLocaleString()}{" "}
                <span className="text-xs font-normal text-slate-400">Tokens</span>
              </div>
            </div>
            <div className="glass-card rounded-xl px-4 py-3">
              <div className="text-[11px] text-slate-400">冻结北向元工具前缀</div>
              <div className="mt-1 font-mono text-xl font-bold text-cyan-300">
                {overview.tokens.metaToolsTokens}{" "}
                <span className="text-xs font-normal text-slate-400">Tokens (2 Tools)</span>
              </div>
            </div>
            <div className="glass-card rounded-xl px-4 py-3">
              <div className="text-[11px] text-slate-400">首轮入向 Schema 节省</div>
              <div className="mt-1 font-mono text-xl font-bold text-emerald-400">
                {overview.tokens.inboundCompressionPct}%
              </div>
            </div>
            <div className="glass-card col-span-2 rounded-xl px-4 py-3 lg:col-span-1">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>休眠 / 活跃服务</span>
                <Activity className="h-3.5 w-3.5 text-indigo-400" />
              </div>
              <div className="mt-1 font-mono text-xl font-bold text-indigo-300">
                {overview.servers.dormantCount} 休眠{" "}
                <span className="text-xs font-normal text-emerald-400">
                  · {overview.servers.readyCount} 活跃
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Navigation Tabs */}
        <div className="mb-5 flex flex-wrap gap-2 border-b border-slate-800/80 pb-3">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-medium transition ${
                  active
                    ? "bg-cyan-500/15 text-cyan-300 ring-1 ring-cyan-500/40"
                    : "text-slate-400 hover:bg-slate-900 hover:text-slate-200"
                }`}
              >
                {tab.icon}
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Active Panel */}
        {activeTab === "arena" && <ArenaCompare overview={overview} onActivity={() => void fetchAll()} />}
        {activeTab === "ledger" && (
          <TokenLedgerPanel tokens={overview?.tokens ?? null} events={events} />
        )}
        {activeTab === "router" && <RouteTraceView />}
        {activeTab === "packs" && <OpcRolePacks data={packs} onRefresh={() => void fetchAll()} />}
      </main>

      <JudgeConnectModal
        open={connectOpen}
        onClose={() => setConnectOpen(false)}
        publicBaseUrl={overview?.gateway.publicBaseUrl ?? "http://localhost:3088"}
        authRequired={overview?.gateway.authRequired ?? false}
      />
    </div>
  );
}
