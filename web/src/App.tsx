import React, { useCallback, useEffect, useState } from "react";
import {
  BarChart3,
  Boxes,
  KeyRound,
  LogOut,
  Menu,
  Plug,
  Radio,
  ShieldAlert,
  Sparkles,
  Wallet,
  X,
  Zap
} from "lucide-react";
import { AdminPanel } from "./components/AdminPanel";
import { ApiKeysPanel } from "./components/ApiKeysPanel";
import { ArenaCompare } from "./components/ArenaCompare";
import { AuthPage } from "./components/AuthPage";
import { BillingPanel } from "./components/BillingPanel";
import { JudgeConnectModal } from "./components/JudgeConnectModal";
import { ToolsHubPanel } from "./components/ToolsHubPanel";
import { UsagePanel } from "./components/UsagePanel";
import {
  apiFetch,
  getAuthToken,
  setAuthToken,
  setUnauthorizedHandler
} from "./lib/api";
import type { LedgerEvent, OverviewResponse, PacksResponse, PublicUser } from "./types";

type NavTab = "usage" | "keys" | "billing" | "arena" | "packs" | "admin";

export default function App() {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [activeTab, setActiveTab] = useState<NavTab>("usage");
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [packs, setPacks] = useState<PacksResponse | null>(null);
  const [events, setEvents] = useState<LedgerEvent[]>([]);
  const [sseConnected, setSseConnected] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [refreshSignal, setRefreshSignal] = useState(0);

  const handleLogout = useCallback(() => {
    setAuthToken(null);
    setUser(null);
    setOverview(null);
    setPacks(null);
    setEvents([]);
    setActiveTab("usage");
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(handleLogout);
    return () => setUnauthorizedHandler(null);
  }, [handleLogout]);

  // Restore session on page load
  useEffect(() => {
    const token = getAuthToken();
    if (!token) {
      setAuthChecking(false);
      return;
    }
    void apiFetch<{ ok: boolean; user: PublicUser }>("/api/auth/me")
      .then((res) => {
        if (res.user) setUser(res.user);
      })
      .catch(() => {
        setAuthToken(null);
      })
      .finally(() => setAuthChecking(false));
  }, []);

  const fetchDashboardData = useCallback(async () => {
    if (!user) return;
    try {
      const [ov, pk] = await Promise.all([
        apiFetch<OverviewResponse>("/api/overview"),
        apiFetch<PacksResponse>("/api/packs")
      ]);
      setOverview(ov);
      setEvents(ov.recentEvents ?? []);
      if (ov.user) setUser(ov.user);
      setPacks(pk);
    } catch {
      // handled by apiFetch
    }
  }, [user?.id]);

  useEffect(() => {
    if (!user) return;
    void fetchDashboardData();

    const token = getAuthToken();
    if (!token) return;
    const es = new EventSource(`/api/events?token=${encodeURIComponent(token)}`);
    es.onopen = () => setSseConnected(true);
    es.onerror = () => setSseConnected(false);

    es.addEventListener("usage", (msg) => {
      try {
        const payload = JSON.parse((msg as MessageEvent).data) as { user?: PublicUser };
        if (payload.user) setUser(payload.user);
        setRefreshSignal((s) => s + 1);
      } catch {
        // ignore parse errors
      }
    });

    es.addEventListener("ledger", (msg) => {
      try {
        const payload = JSON.parse((msg as MessageEvent).data) as {
          event: LedgerEvent;
          summary: OverviewResponse["tokens"];
        };
        setEvents((prev) => [payload.event, ...prev].slice(0, 40));
        setOverview((prev) => (prev ? { ...prev, tokens: payload.summary } : prev));
      } catch {
        // ignore parse errors
      }
    });

    es.addEventListener("pool", () => {
      void fetchDashboardData();
    });

    return () => {
      es.close();
    };
  }, [user?.id, fetchDashboardData]);

  if (authChecking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F7F8FA] text-sm text-slate-500">
        正在加载 LiteMCP-Router 开放平台…
      </div>
    );
  }

  if (!user) {
    return (
      <AuthPage
        onAuthenticated={(u) => {
          setUser(u);
          setActiveTab("usage");
        }}
      />
    );
  }

  const primaryNav: Array<{ id: NavTab; label: string; icon: React.ReactNode }> = [
    { id: "usage", label: "用量信息", icon: <BarChart3 className="h-4 w-4" /> },
    { id: "keys", label: "API keys", icon: <KeyRound className="h-4 w-4" /> },
    { id: "billing", label: "订阅与计费", icon: <Wallet className="h-4 w-4" /> }
  ];

  const workbenchNav: Array<{ id: NavTab; label: string; icon: React.ReactNode }> = [
    { id: "packs", label: "Profile 与 MCP 托管", icon: <Boxes className="h-4 w-4" /> },
    { id: "arena", label: "在线实测台", icon: <Zap className="h-4 w-4" /> }
  ];

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col justify-between bg-white">
      <div>
        {/* Brand */}
        <div className="flex items-center gap-2.5 border-b border-slate-100 px-5 py-4">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#4D6BFE] text-white shadow-sm">
            <Sparkles className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-bold tracking-tight text-slate-900">
              LiteMCP-Router
            </div>
            <div className="truncate text-[10px] font-medium text-slate-400">
              MCP 开放平台
            </div>
          </div>
        </div>

        {/* Navigation Sections */}
        <nav className="space-y-5 px-3 py-4">
          <div>
            <div className="mb-1.5 px-2.5 text-[11px] font-medium text-slate-400">API 控制台</div>
            <div className="space-y-1">
              {primaryNav.map((item) => {
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition ${
                      active
                        ? "bg-[#EEF2FF] text-[#4D6BFE]"
                        : "text-slate-600 hover:bg-slate-100/80 hover:text-slate-900"
                    }`}
                  >
                    {item.icon}
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="mb-1.5 px-2.5 text-[11px] font-medium text-slate-400">语义路由工作台</div>
            <div className="space-y-1">
              {workbenchNav.map((item) => {
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition ${
                      active
                        ? "bg-[#EEF2FF] text-[#4D6BFE]"
                        : "text-slate-600 hover:bg-slate-100/80 hover:text-slate-900"
                    }`}
                  >
                    {item.icon}
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Admin-only navigation — completely hidden for standard users */}
          {user.role === "admin" && (
            <div>
              <div className="mb-1.5 px-2.5 text-[11px] font-medium text-indigo-400">管理员专区</div>
              <button
                onClick={() => {
                  setActiveTab("admin");
                  setMobileMenuOpen(false);
                }}
                className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium transition ${
                  activeTab === "admin"
                    ? "bg-[#EEF2FF] text-[#4D6BFE]"
                    : "text-slate-700 hover:bg-indigo-50/70 hover:text-[#4D6BFE]"
                }`}
              >
                <ShieldAlert className="h-4 w-4" />
                团队监控与管理
              </button>
            </div>
          )}
        </nav>
      </div>

      {/* Sidebar Footer: User Profile & Balance */}
      <div className="border-t border-slate-100 p-3.5">
        <div className="rounded-xl bg-slate-50 p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#4D6BFE] text-xs font-bold uppercase text-white">
                {user.username.slice(0, 2)}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-xs font-semibold text-slate-900">
                    {user.displayName}
                  </span>
                  {user.role === "admin" && (
                    <span className="rounded bg-[#EEF2FF] px-1 py-0.5 text-[9px] font-bold text-[#4D6BFE]">
                      ADMIN
                    </span>
                  )}
                </div>
                <div className="truncate font-mono text-[11px] text-slate-500">
                  {user.subscription?.planId === "pro" ? "专业版 ¥16.6/月" : "基础版 ¥7.9/月"} · 余额 ¥
                  {user.balanceYuan.toFixed(2)}
                </div>
              </div>
            </div>
            <button
              onClick={handleLogout}
              title="退出登录"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F7F8FA] text-slate-900">
      {/* Desktop Fixed Left Sidebar */}
      <aside className="hidden w-[236px] shrink-0 border-r border-slate-200/80 bg-white lg:block">
        <div className="sticky top-0 h-screen">{renderSidebarContent()}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="w-[250px] border-r border-slate-200 bg-white shadow-xl">
            <div className="flex justify-end p-2">
              <button
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="h-[calc(100%-48px)]">{renderSidebarContent()}</div>
          </div>
          <div
            className="flex-1 bg-slate-900/30 backdrop-blur-sm"
            onClick={() => setMobileMenuOpen(false)}
          />
        </div>
      )}

      {/* Main Workspace */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Clean Top Header Bar */}
        <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-slate-200/80 bg-white/90 px-4 py-3 backdrop-blur-md sm:px-8">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-label="菜单"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="hidden items-center gap-2 text-xs text-slate-500 sm:flex">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-mono text-[11px] ${
                  sseConnected
                    ? "bg-emerald-50 text-emerald-700"
                    : "bg-slate-100 text-slate-500"
                }`}
              >
                <Radio className={`h-3 w-3 ${sseConnected ? "animate-pulse" : ""}`} />
                {sseConnected ? "实时计费流在线" : "连接中"}
              </span>
              {overview && (
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-mono text-[11px] text-slate-600">
                  {overview.tokens.totalToolsRegistered} 工具 · {overview.gateway.embedModel}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={() => setActiveTab("billing")}
              className="hidden items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-[#4D6BFE] hover:text-[#4D6BFE] sm:inline-flex"
            >
              <Wallet className="h-3.5 w-3.5 text-[#4D6BFE]" />
              <span className="font-semibold text-[#4D6BFE]">
                {user.subscription?.planId === "pro" ? "专业版" : "基础版"}
              </span>
              <span className="text-slate-300">|</span>
              <span className="font-mono">¥{user.balanceYuan.toFixed(2)}</span>
            </button>
            <button
              onClick={() => setConnectOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#4D6BFE] px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#3B57E8]"
            >
              <Plug className="h-3.5 w-3.5" />
              MCP Bearer 接入指南
            </button>
          </div>
        </header>

        {/* Page Container */}
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-8">
          {activeTab === "usage" && (
            <UsagePanel
              user={user}
              onNavigate={(t) => setActiveTab(t)}
              onUserUpdated={(u) => setUser(u)}
              refreshSignal={refreshSignal}
            />
          )}
          {activeTab === "keys" && (
            <ApiKeysPanel onKeysChanged={() => setRefreshSignal((s) => s + 1)} />
          )}
          {activeTab === "billing" && (
            <BillingPanel
              user={user}
              tokens={overview?.tokens ?? null}
              events={events}
              refreshSignal={refreshSignal}
              onUserUpdated={(u) => {
                setUser(u);
                void fetchDashboardData();
                setRefreshSignal((s) => s + 1);
              }}
            />
          )}
          {activeTab === "arena" && (
            <ArenaCompare
              overview={overview}
              onActivity={() => {
                void fetchDashboardData();
                setRefreshSignal((s) => s + 1);
              }}
            />
          )}
          {activeTab === "packs" && (
            <ToolsHubPanel
              user={user}
              packs={packs}
              refreshSignal={refreshSignal}
              onNavigateBilling={() => setActiveTab("billing")}
              onRefresh={() => {
                void fetchDashboardData();
                setRefreshSignal((s) => s + 1);
              }}
            />
          )}
          {activeTab === "admin" && user.role === "admin" && (
            <AdminPanel currentAdminId={user.id} refreshSignal={refreshSignal} />
          )}
        </main>
      </div>

      <JudgeConnectModal
        open={connectOpen}
        onClose={() => setConnectOpen(false)}
        publicBaseUrl={overview?.gateway.publicBaseUrl ?? "http://localhost:3088"}
        onGoToApiKeys={() => setActiveTab("keys")}
      />
    </div>
  );
}
