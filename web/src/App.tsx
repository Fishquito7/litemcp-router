import React, { useCallback, useEffect, useState } from "react";
import {
  BarChart3,
  BookOpen,
  Boxes,
  Home,
  KeyRound,
  LogOut,
  Menu,
  Radio,
  ShieldAlert,
  Tag,
  Wallet,
  X
} from "lucide-react";
import { AdminPanel } from "./components/AdminPanel";
import { ApiKeysPanel } from "./components/ApiKeysPanel";
import { AuthPage } from "./components/AuthPage";
import { BillingPanel } from "./components/BillingPanel";
import { JudgeConnectModal } from "./components/JudgeConnectModal";
import { LandingPage } from "./components/LandingPage";
import { ToolsHubPanel } from "./components/ToolsHubPanel";
import { UsagePanel } from "./components/UsagePanel";
import {
  apiFetch,
  getAuthToken,
  setAuthToken,
  setUnauthorizedHandler
} from "./lib/api";
import type { LedgerEvent, OverviewResponse, PacksResponse, PublicUser } from "./types";

type NavTab = "usage" | "keys" | "billing" | "packs" | "admin";
type AppView = "landing" | "auth" | "console";

function detectInitialView(): AppView {
  if (typeof window === "undefined") return "landing";
  const p = window.location.pathname;
  if (p.startsWith("/console")) return "console";
  if (p.startsWith("/login") || p.startsWith("/register")) return "auth";
  return "landing";
}

export default function App() {
  const [view, setView] = useState<AppView>(detectInitialView);
  const [authInitialMode, setAuthInitialMode] = useState<"login" | "register">(() =>
    typeof window !== "undefined" && window.location.pathname.startsWith("/register")
      ? "register"
      : "login"
  );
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

  const navigateView = useCallback((next: AppView, authMode?: "login" | "register") => {
    if (authMode) setAuthInitialMode(authMode);
    setView(next);
    if (typeof window !== "undefined") {
      const targetPath =
        next === "landing"
          ? "/"
          : next === "console"
            ? "/console"
            : authMode === "register"
              ? "/register"
              : "/login";
      if (window.location.pathname !== targetPath) {
        window.history.pushState({ view: next }, "", targetPath);
      }
      window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      const next = detectInitialView();
      setView(next);
      if (window.location.pathname.startsWith("/register")) {
        setAuthInitialMode("register");
      } else if (window.location.pathname.startsWith("/login")) {
        setAuthInitialMode("login");
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const handleLogout = useCallback(() => {
    setAuthToken(null);
    setUser(null);
    setOverview(null);
    setPacks(null);
    setEvents([]);
    setActiveTab("usage");
    navigateView("landing");
  }, [navigateView]);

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
      <div className="flex min-h-screen items-center justify-center bg-[#151517] text-sm text-[#adb2b8]">
        正在加载 LiteMCP 开放平台…
      </div>
    );
  }

  if (view === "landing") {
    return (
      <LandingPage
        user={user}
        onEnterConsole={() => {
          if (user) {
            navigateView("console");
          } else {
            navigateView("auth", "login");
          }
        }}
        onOpenAuth={(mode) => navigateView("auth", mode)}
      />
    );
  }

  if (!user || view === "auth") {
    return (
      <AuthPage
        key={authInitialMode}
        initialMode={authInitialMode}
        onBackToLanding={() => navigateView("landing")}
        onAuthenticated={(u) => {
          setUser(u);
          setActiveTab("usage");
          navigateView("console");
        }}
      />
    );
  }

  // DeepSeek Open Platform sidebar items with signature active accent icon colors
  const navItems: Array<{
    id: NavTab;
    label: string;
    activeIconColor: string;
    icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
  }> = [
    { id: "usage", label: "用量信息", activeIconColor: "#0c70f3", icon: BarChart3 },
    { id: "keys", label: "API keys", activeIconColor: "#22c55e", icon: KeyRound },
    { id: "packs", label: "Profile 与 MCP 托管", activeIconColor: "#679efe", icon: Boxes },
    { id: "billing", label: "订阅与计费", activeIconColor: "#f59e0b", icon: Wallet }
  ];

  if (user.role === "admin") {
    navItems.push({
      id: "admin",
      label: "团队监控与管理",
      activeIconColor: "#f25a5a",
      icon: ShieldAlert
    });
  }

  const renderSidebarContent = () => (
    <div className="flex h-full flex-col bg-[#1b1b1c] p-3 text-[#cfd3d6]">
      {/* Brand Header — clicking opens top-level Project Intro page */}
      <div className="mb-5 flex items-center justify-between px-3 pt-2.5">
        <button
          onClick={() => {
            navigateView("landing");
            setMobileMenuOpen(false);
          }}
          title="返回项目介绍页"
          className="flex items-center gap-1.5 text-left focus:outline-none"
        >
          <span className="whitespace-nowrap text-[17px] font-bold tracking-tight text-[#f9fafb]">
            LiteMCP-Router
          </span>
          <span className="shrink-0 whitespace-nowrap rounded-[4px] bg-[#f9fafb] px-1.5 py-[1px] text-[10px] font-bold leading-[14px] text-[#0f1115]">
            开放平台
          </span>
        </button>
      </div>

      {/* Primary Menu (.ds-menu) */}
      <nav className="flex flex-1 flex-col gap-[2px]" role="menu">
        {navItems.map((item) => {
          const active = activeTab === item.id;
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              role="menuitem"
              onClick={() => {
                setActiveTab(item.id);
                setMobileMenuOpen(false);
              }}
              className={`flex h-[42px] w-full items-center gap-2.5 rounded-[14px] px-4 text-[14px] leading-[22px] transition-colors ${
                active
                  ? "bg-[#43454a] font-medium text-[#f9fafb]"
                  : "font-normal text-[#cfd3d6] hover:bg-[#2c2c2e] hover:text-[#f9fafb]"
              }`}
            >
              <Icon
                className="h-[18px] w-[18px] shrink-0 transition-colors"
                style={{ color: active ? item.activeIconColor : "#adb2b8" }}
              />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}

        {/* Flex spacer to push utility links + user footer to bottom */}
        <div className="flex-1" />

        {/* Bottom Utility Links — mirroring DeepSeek `接口文档 / 产品定价` */}
        <div className="mt-4 flex flex-col gap-[2px] pb-2">
          <button
            onClick={() => {
              navigateView("landing");
              setMobileMenuOpen(false);
            }}
            className="flex h-[40px] w-full items-center gap-2.5 rounded-[14px] px-4 text-[14px] text-[#cfd3d6] transition-colors hover:bg-[#2c2c2e] hover:text-[#f9fafb]"
          >
            <Home className="h-[17px] w-[17px] shrink-0 text-[#81858c]" />
            <span className="truncate">项目介绍首页</span>
          </button>

          <button
            onClick={() => {
              setConnectOpen(true);
              setMobileMenuOpen(false);
            }}
            className="flex h-[40px] w-full items-center gap-2.5 rounded-[14px] px-4 text-[14px] text-[#cfd3d6] transition-colors hover:bg-[#2c2c2e] hover:text-[#f9fafb]"
          >
            <BookOpen className="h-[17px] w-[17px] shrink-0 text-[#81858c]" />
            <span className="truncate">MCP 接入文档</span>
          </button>

          <button
            onClick={() => {
              setActiveTab("billing");
              setMobileMenuOpen(false);
            }}
            className="flex h-[40px] w-full items-center gap-2.5 rounded-[14px] px-4 text-[14px] text-[#cfd3d6] transition-colors hover:bg-[#2c2c2e] hover:text-[#f9fafb]"
          >
            <Tag className="h-[17px] w-[17px] shrink-0 text-[#81858c]" />
            <span className="truncate">产品定价</span>
            <span className="ml-auto text-[12px] text-[#adb2b8]">
              {user.subscription?.planId === "pro" ? "Pro" : "Starter"}
            </span>
          </button>

          <div className="flex h-[34px] items-center gap-2 px-4 text-[12px] text-[#adb2b8]">
            <Radio
              className={`h-3.5 w-3.5 shrink-0 ${
                sseConnected ? "animate-pulse text-[#22c55e]" : "text-[#81858c]"
              }`}
            />
            <span className="truncate">
              {sseConnected ? "实时遥测流在线" : "正在连接遥测…"}
            </span>
            {overview && (
              <span className="ml-auto text-[12px] text-[#adb2b8] tabular-nums">
                {overview.tokens.totalToolsRegistered} 工具
              </span>
            )}
          </div>
        </div>
      </nav>

      {/* Bottom User Profile Row — mirroring DeepSeek bottom avatar row */}
      <div className="mt-1 flex items-center justify-between gap-2 rounded-[12px] px-2.5 py-2 transition-colors hover:bg-[#2c2c2e]">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#34415b] text-xs font-semibold uppercase text-[#679efe]">
            {user.username.slice(0, 2)}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-[14px] font-medium text-[#f9fafb]">
                {user.displayName}
              </span>
              {user.role === "admin" && (
                <span className="ds-tag-info rounded px-1 py-[1px] text-[10px] font-semibold">
                  ADMIN
                </span>
              )}
            </div>
            <div className="truncate text-[12px] text-[#adb2b8] tabular-nums">
              ¥{user.balanceYuan.toFixed(2)} CNY
            </div>
          </div>
        </div>

        <button
          onClick={handleLogout}
          title="退出登录"
          aria-label="退出登录"
          className="rounded-lg p-1.5 text-[#81858c] transition-colors hover:bg-white/[0.08] hover:text-[#f9fafb]"
        >
          <LogOut className="h-4 w-4" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen flex-col bg-[#151517] text-[#f9fafb]">
      {/* Mobile Top Bar (only on < lg screens) */}
      <div className="flex items-center justify-between border-b border-white/[0.06] bg-[#1b1b1c] px-4 py-2.5 lg:hidden">
        <div className="flex items-center gap-2.5">
          <button
            onClick={() => setMobileMenuOpen(true)}
            className="rounded-lg p-1.5 text-[#cfd3d6] hover:bg-[#2c2c2e]"
            aria-label="打开菜单"
          >
            <Menu className="h-5 w-5" />
          </button>
          <span className="whitespace-nowrap text-[15px] font-bold tracking-tight text-[#f9fafb]">
            LiteMCP-Router
          </span>
          <span className="shrink-0 whitespace-nowrap rounded bg-[#f9fafb] px-1.5 py-[1px] text-[10px] font-bold text-[#0f1115]">
            开放平台
          </span>
        </div>
        <button
          onClick={() => setConnectOpen(true)}
          className="ds-btn-primary !h-8 !px-3 !text-xs"
        >
          接入指南
        </button>
      </div>

      {/* Main App Shell: 260px Left Sidebar + #151517 Main Viewport */}
      <div className="flex min-h-0 flex-1">
        {/* Desktop Fixed Left Sidebar (260px, #1b1b1c) */}
        <aside className="hidden w-[260px] shrink-0 bg-[#1b1b1c] lg:block">
          <div className="sticky top-0 h-screen">
            {renderSidebarContent()}
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 flex lg:hidden">
            <div className="relative w-[260px] bg-[#1b1b1c] shadow-2xl">
              <button
                onClick={() => setMobileMenuOpen(false)}
                className="absolute right-3 top-3 z-10 rounded-lg p-1.5 text-[#adb2b8] hover:bg-[#2c2c2e] hover:text-[#f9fafb]"
                aria-label="关闭菜单"
              >
                <X className="h-5 w-5" />
              </button>
              <div className="h-full">{renderSidebarContent()}</div>
            </div>
            <div
              className="flex-1 bg-black/60 backdrop-blur-[2px]"
              onClick={() => setMobileMenuOpen(false)}
            />
          </div>
        )}

        {/* Centered Main Workspace (DeepSeek .b7e4e307: max-width ~960px, padding 32px 40px) */}
        <main className="min-w-0 flex-1 bg-[#151517] px-5 py-7 sm:px-10 sm:py-8">
          <div className="mx-auto w-full max-w-[960px]">
            {activeTab === "usage" && (
              <UsagePanel
                user={user}
                onNavigate={(t) => setActiveTab(t)}
                onUserUpdated={(u) => setUser(u)}
                refreshSignal={refreshSignal}
              />
            )}
            {activeTab === "keys" && (
              <ApiKeysPanel
                onKeysChanged={() => setRefreshSignal((s) => s + 1)}
                onNavigateUsage={() => setActiveTab("usage")}
              />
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
          </div>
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
