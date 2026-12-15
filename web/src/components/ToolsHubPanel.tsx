import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Cpu,
  Crown,
  Edit3,
  ExternalLink,
  FolderArchive,
  Globe,
  HardDrive,
  KeyRound,
  Lock,
  Package,
  Play,
  Plus,
  Power,
  PowerOff,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  Unlink,
  Upload,
  Wrench,
  X
} from "lucide-react";
import { apiFetch } from "../lib/api";
import type {
  CustomAuthType,
  CustomHttpProtocol,
  CustomServerTransport,
  OAuthGrantMode,
  PacksResponse,
  PublicCustomMcpServer,
  PublicProfilePackage,
  PublicUser,
  ServerStatusSnapshot,
  UserProfileSummary
} from "../types";

interface ToolsHubPanelProps {
  user: PublicUser;
  packs: PacksResponse | null;
  onRefresh: () => void;
  onNavigateBilling?: () => void;
  refreshSignal: number;
}

interface ToolPreviewItem {
  toolId: string;
  summaryZh: string;
  tsSignature: string;
  rawSchemaTokens: number;
  distilledTokens: number;
  returnsLargePayload: boolean;
}

interface KvRow {
  key: string;
  value: string;
}

interface ServerFormState {
  name: string;
  slug: string;
  description: string;
  domain: string;
  transport: CustomServerTransport;
  command: string;
  argsText: string;
  cwd: string;
  idleTtlSec: string;
  envRows: KvRow[];
  url: string;
  httpProtocol: CustomHttpProtocol;
  headerRows: KvRow[];
  authType: CustomAuthType;
  bearerToken: string;
  bearerHeaderName: string;
  bearerPrefix: string;
  bearerEnvVar: string;
  oauthGrantType: OAuthGrantMode;
  oauthAuthorizationUrl: string;
  oauthTokenUrl: string;
  oauthClientId: string;
  oauthClientSecret: string;
  oauthScope: string;
  oauthAudience: string;
  oauthRedirectUri: string;
  oauthEnvVar: string;
  autoSync: boolean;
}

const DOMAIN_OPTIONS = [
  { value: "dev", label: "研发与云运维" },
  { value: "ecommerce", label: "电商与商业协同" },
  { value: "finance", label: "财务与合规" },
  { value: "aigc", label: "内容与媒体" },
  { value: "manufacturing", label: "工业与物联网" },
  { value: "agriculture", label: "农业与供应链" },
  { value: "tourism", label: "文旅与票务" }
];

function createEmptyForm(transport: CustomServerTransport = "http"): ServerFormState {
  return {
    name: "",
    slug: "",
    description: "",
    domain: "dev",
    transport,
    command: "npx",
    argsText: "",
    cwd: "",
    idleTtlSec: "300",
    envRows: [],
    url: "",
    httpProtocol: "streamable-http",
    headerRows: [],
    authType: "none",
    bearerToken: "",
    bearerHeaderName: "Authorization",
    bearerPrefix: "Bearer",
    bearerEnvVar: "MCP_BEARER_TOKEN",
    oauthGrantType: "authorization_code",
    oauthAuthorizationUrl: "",
    oauthTokenUrl: "",
    oauthClientId: "",
    oauthClientSecret: "",
    oauthScope: "",
    oauthAudience: "",
    oauthRedirectUri: "",
    oauthEnvVar: "MCP_OAUTH_ACCESS_TOKEN",
    autoSync: true
  };
}

function formFromExisting(srv: PublicCustomMcpServer): ServerFormState {
  const envRows = Object.entries(srv.env ?? {}).map(([key, value]) => ({ key, value }));
  const headerRows = Object.entries(srv.headers ?? {}).map(([key, value]) => ({ key, value }));
  return {
    name: srv.name,
    slug: srv.slug,
    description: srv.description,
    domain: srv.domain,
    transport: srv.transport,
    command: srv.command ?? "",
    argsText: (srv.args ?? []).join("\n"),
    cwd: srv.cwd ?? "",
    idleTtlSec: String(Math.round((srv.idleTtlMs || 300000) / 1000)),
    envRows,
    url: srv.url ?? "",
    httpProtocol: srv.httpProtocol ?? "streamable-http",
    headerRows,
    authType: srv.auth.type,
    bearerToken: "",
    bearerHeaderName: srv.auth.bearerHeaderName || "Authorization",
    bearerPrefix: srv.auth.bearerPrefix ?? "Bearer",
    bearerEnvVar: srv.auth.bearerEnvVar || "MCP_BEARER_TOKEN",
    oauthGrantType: srv.auth.oauth?.grantType ?? "authorization_code",
    oauthAuthorizationUrl: srv.auth.oauth?.authorizationUrl ?? "",
    oauthTokenUrl: srv.auth.oauth?.tokenUrl ?? "",
    oauthClientId: srv.auth.oauth?.clientId ?? "",
    oauthClientSecret: "",
    oauthScope: srv.auth.oauth?.scope ?? "",
    oauthAudience: srv.auth.oauth?.audience ?? "",
    oauthRedirectUri: srv.auth.oauth?.redirectUri ?? "",
    oauthEnvVar: srv.auth.oauth?.oauthEnvVar || "MCP_OAUTH_ACCESS_TOKEN",
    autoSync: false
  };
}

function stripQuotes(s: string): string {
  const t = s.trim();
  if (
    (t.startsWith('"') && t.endsWith('"') && t.length >= 2) ||
    (t.startsWith("'") && t.endsWith("'") && t.length >= 2)
  ) {
    return t.slice(1, -1).trim();
  }
  return t;
}

function parseArgsText(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) return parsed.map((v) => stripQuotes(String(v)));
    } catch {
      // fall through to line/token parsing
    }
  }
  if (trimmed.includes("\n")) {
    return trimmed
      .split(/\r?\n/)
      .map((s) => stripQuotes(s))
      .filter(Boolean);
  }
  // Split shell-like single line respecting quotes
  const matches = trimmed.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? [];
  return matches.map((m) => stripQuotes(m));
}

function rowsToRecord(rows: KvRow[]): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const r of rows) {
    const k = r.key.trim();
    if (!k) continue;
    out[k] = r.value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function openOAuthLoadingPopup(): Window | null {
  if (typeof window === "undefined") return null;
  const popup = window.open("about:blank", "litemcp_oauth_popup", "width=580,height=720");
  if (popup) {
    try {
      popup.document.write(
        `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>正在连接 OAuth 认证…</title></head>
<body style="font-family:system-ui,sans-serif;background:#f7f8fa;color:#0f172a;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0">
<div style="text-align:center;padding:24px">
<div style="width:36px;height:36px;border:3px solid #e2e8f0;border-top-color:#4d6bfe;border-radius:50%;margin:0 auto 14px;animation:spin .8s linear infinite"></div>
<div style="font-size:15px;font-weight:600">正在拉起 OAuth 认证页面…</div>
<div style="font-size:12px;color:#64748b;margin-top:6px">正在探测 MCP 服务端 OAuth 元数据并完成客户端握手</div>
</div>
<style>@keyframes spin{to{transform:rotate(360deg)}}</style>
</body></html>`
      );
      popup.document.close();
    } catch {
      // ignore cross-origin write restrictions
    }
  }
  return popup;
}

export const ToolsHubPanel: React.FC<ToolsHubPanelProps> = ({
  user,
  packs,
  onRefresh,
  onNavigateBilling,
  refreshSignal
}) => {
  const [activeSubTab, setActiveSubTab] = useState<"custom" | "packages" | "builtin">("custom");
  const [customServers, setCustomServers] = useState<PublicCustomMcpServer[]>([]);
  const [profile, setProfile] = useState<UserProfileSummary | null>(null);
  const [loadingCustom, setLoadingCustom] = useState(false);
  const [uploadingPkg, setUploadingPkg] = useState(false);
  const [uploadingLabel, setUploadingLabel] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [mountingPkg, setMountingPkg] = useState<PublicProfilePackage | null>(null);
  const [mountForm, setMountForm] = useState({
    name: "",
    slug: "",
    command: "",
    argsText: "",
    domain: "dev",
    envText: ""
  });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    type: "info" | "error" | "success";
    text: string;
    actionUrl?: string;
    actionLabel?: string;
    upgradeOAuthServer?: PublicCustomMcpServer;
    requiresProUpgrade?: boolean;
  } | null>(null);

  // Built-in catalog filter & expansion
  const [builtinSearch, setBuiltinSearch] = useState("");
  const [expandedBuiltinServer, setExpandedBuiltinServer] = useState<string | null>(null);
  const [builtinServerTools, setBuiltinServerTools] = useState<Record<string, ToolPreviewItem[]>>({});

  // Custom server expansion & inline tool test
  const [expandedCustomServer, setExpandedCustomServer] = useState<string | null>(null);
  const [customToolSearch, setCustomToolSearch] = useState("");
  const [testingToolId, setTestingToolId] = useState<string | null>(null);
  const [testArgsJson, setTestArgsJson] = useState("{}");
  const [testOutput, setTestOutput] = useState<string | null>(null);
  const [testingBusy, setTestingBusy] = useState(false);

  // Add / Edit Custom MCP Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [modalTab, setModalTab] = useState<"form" | "json">("form");
  const [editingServer, setEditingServer] = useState<PublicCustomMcpServer | null>(null);
  const [form, setForm] = useState<ServerFormState>(() => createEmptyForm("http"));
  const [jsonImportText, setJsonImportText] = useState("");
  const [saving, setSaving] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [localDirPath, setLocalDirPath] = useState("");
  const [inspectingDir, setInspectingDir] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [copiedCallback, setCopiedCallback] = useState(false);
  const [showOAuthAdvanced, setShowOAuthAdvanced] = useState(false);

  const callbackUrl =
    typeof window !== "undefined" ? `${window.location.origin}/api/oauth/callback` : "/api/oauth/callback";

  const loadCustomServers = useCallback(async () => {
    setLoadingCustom(true);
    try {
      const [srvRes, profRes] = await Promise.all([
        apiFetch<{ ok: boolean; servers: PublicCustomMcpServer[] }>("/api/servers"),
        apiFetch<{ ok: boolean; profile: UserProfileSummary }>("/api/profile")
      ]);
      setCustomServers(srvRes.servers ?? []);
      setProfile(profRes.profile ?? null);
    } catch (err) {
      setNotice({
        type: "error",
        text: `加载 Profile 与托管服务失败：${err instanceof Error ? err.message : String(err)}`
      });
    } finally {
      setLoadingCustom(false);
    }
  }, []);

  const handleToggleIncludeBuiltin = async () => {
    if (!profile) return;
    setBusyId("profile-settings");
    try {
      const nextVal = !profile.settings.includeBuiltinTools;
      const res = await apiFetch<{ ok: boolean; profile: UserProfileSummary }>("/api/profile/settings", {
        method: "PATCH",
        body: JSON.stringify({ includeBuiltinTools: nextVal })
      });
      setProfile(res.profile);
      setNotice({
        type: "success",
        text: nextVal
          ? "已开启「路由时混入内置演示工具」，语义路由将同时检索内置工具库与您的个人托管 MCP。"
          : "已切换为「纯个人 Profile 模式」，语义路由将仅检索您自己上传和托管的私有 MCP 工具！"
      });
      onRefresh();
    } catch (err) {
      setNotice({
        type: "error",
        text: err instanceof Error ? err.message : String(err)
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleUploadPackageFile = async (file: File) => {
    const sizeMb = file.size / (1024 * 1024);
    if (sizeMb > 300) {
      setNotice({
        type: "error",
        text: `文件「${file.name}」体积为 ${sizeMb.toFixed(1)} MB，超过单文件 300 MB 上限。建议打包前剔除 node_modules / .git / .venv，上传后再点击「沙箱安装依赖」。`
      });
      return;
    }
    setUploadingPkg(true);
    setUploadingLabel(`${file.name} (${sizeMb >= 1 ? `${sizeMb.toFixed(1)} MB` : `${(file.size / 1024).toFixed(0)} KB`})`);
    setNotice(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        package: PublicProfilePackage;
        profile: UserProfileSummary;
      }>("/api/profile/packages/upload", {
        method: "POST",
        headers: {
          "Content-Type": "application/octet-stream",
          "X-File-Name": encodeURIComponent(file.name)
        },
        body: file
      });
      setProfile(res.profile);
      setActiveSubTab("packages");
      setNotice({
        type: "success",
        text: `已成功上传并解压「${res.package.originalFileName}」到您的独立 Profile 沙箱（识别运行时：${res.package.runtime.toUpperCase()}，入口：${
          res.package.entryRelativePath ?? "待手动指定"
        }）。${res.package.needsDependencyInstall ? "检测到需要安装依赖，请先点击「沙箱安装依赖」再挂载。" : "点击「挂载到 Profile」即可一键同步工具！"}`
      });
      // Pre-open mount helper if no dependency install is needed
      if (!res.package.needsDependencyInstall && res.package.entryRelativePath) {
        setMountingPkg(res.package);
        setMountForm({
          name: res.package.suggestedName,
          slug: res.package.suggestedSlug,
          command: res.package.suggestedCommand,
          argsText: res.package.suggestedArgs.join("\n"),
          domain: "dev",
          envText: ""
        });
      }
      onRefresh();
    } catch (err) {
      setNotice({
        type: "error",
        text: `上传失败：${err instanceof Error ? err.message : String(err)}`
      });
    } finally {
      setUploadingPkg(false);
      setUploadingLabel("");
    }
  };

  const handleInstallPackageDeps = async (pkg: PublicProfilePackage) => {
    setBusyId(`install:${pkg.id}`);
    setNotice(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        package: PublicProfilePackage;
        profile: UserProfileSummary;
      }>(`/api/profile/packages/${encodeURIComponent(pkg.id)}/install`, {
        method: "POST"
      });
      setProfile(res.profile);
      setNotice({
        type: "success",
        text: `已在用户 Profile 隔离环境中完成「${pkg.originalFileName}」依赖安装，现在可点击「挂载到 Profile」。`
      });
    } catch (err) {
      setNotice({
        type: "error",
        text: err instanceof Error ? err.message : String(err)
      });
      await loadCustomServers();
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmMountPackage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mountingPkg) return;
    setBusyId(`mount:${mountingPkg.id}`);
    setNotice(null);
    try {
      const envObj: Record<string, string> = {};
      for (const line of mountForm.envText.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.includes("=")) continue;
        const eqIdx = trimmed.indexOf("=");
        const k = trimmed.slice(0, eqIdx).trim();
        const v = trimmed.slice(eqIdx + 1).trim();
        if (k) envObj[k] = v;
      }

      const res = await apiFetch<{
        ok: boolean;
        server: PublicCustomMcpServer;
        syncOk: boolean;
        syncError: string | null;
        requiresProUpgrade?: boolean;
        quotaError?: string | null;
        profile: UserProfileSummary;
      }>(`/api/profile/packages/${encodeURIComponent(mountingPkg.id)}/mount`, {
        method: "POST",
        body: JSON.stringify({
          name: mountForm.name.trim() || mountingPkg.suggestedName,
          slug: mountForm.slug.trim() || mountingPkg.suggestedSlug,
          domain: mountForm.domain,
          command: mountForm.command.trim() || mountingPkg.suggestedCommand,
          args: parseArgsText(mountForm.argsText),
          env: Object.keys(envObj).length > 0 ? envObj : undefined,
          autoSync: true
        })
      });
      setProfile(res.profile);
      setMountingPkg(null);
      if (res.requiresProUpgrade) {
        setNotice({
          type: "error",
          text: res.quotaError || "工具数量超出基础版（50 工具）上限，请升级专业版（¥16.6/月）。",
          requiresProUpgrade: true
        });
      } else if (res.syncOk) {
        setNotice({
          type: "success",
          text: `已将「${res.server.name}」挂载到您的独立 Profile 并同步 ${res.server.toolCount} 个工具！`
        });
        setActiveSubTab("custom");
      } else {
        setNotice({
          type: "error",
          text: `已挂载「${res.server.name}」，但握手同步失败：${res.syncError ?? "请检查启动命令与依赖"}`
        });
        setActiveSubTab("custom");
      }
      await loadCustomServers();
      onRefresh();
    } catch (err) {
      setNotice({
        type: "error",
        text: `挂载失败：${err instanceof Error ? err.message : String(err)}`
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDeletePackage = async (pkg: PublicProfilePackage) => {
    const warn =
      pkg.mountedServerIds.length > 0
        ? `该包已关联 ${pkg.mountedServerIds.length} 个挂载服务，删除包将同时卸载关联服务并释放 Profile 空间。确定继续？`
        : `确定从您的 Profile 中永久删除「${pkg.originalFileName}」？`;
    if (!confirm(warn)) return;
    setBusyId(`delpkg:${pkg.id}`);
    try {
      const res = await apiFetch<{ ok: boolean; profile: UserProfileSummary }>(
        `/api/profile/packages/${encodeURIComponent(pkg.id)}`,
        { method: "DELETE" }
      );
      setProfile(res.profile);
      setNotice({ type: "info", text: `已从 Profile 中删除「${pkg.originalFileName}」。` });
      await loadCustomServers();
      onRefresh();
    } catch (err) {
      setNotice({ type: "error", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyId(null);
    }
  };

  useEffect(() => {
    void loadCustomServers();
  }, [loadCustomServers, refreshSignal]);

  // Listen for OAuth popup completion messages
  useEffect(() => {
    const handler = (evt: MessageEvent) => {
      const data = evt.data as { type?: string; ok?: boolean; message?: string } | null;
      if (!data || data.type !== "litemcp-oauth-callback") return;
      setNotice({
        type: data.ok ? "success" : "error",
        text: data.message || (data.ok ? "OAuth 授权成功" : "OAuth 授权失败")
      });
      void loadCustomServers();
      onRefresh();
    };
    window.addEventListener("message", handler);
    return () => window.removeEventListener("message", handler);
  }, [loadCustomServers, onRefresh]);

  const openCreateModal = (preset?: "stdio" | "http" | "echo_demo") => {
    setEditingServer(null);
    setFormError(null);
    setModalTab("form");
    setShowOAuthAdvanced(false);
    if (preset === "echo_demo") {
      setForm({
        ...createEmptyForm("stdio"),
        name: "我的私有 Echo 诊断服务",
        slug: "my_echo",
        description: "独立隔离的本地 stdio MCP 示例，可测试 Bearer 环境变量注入与按需懒唤醒",
        domain: "dev",
        transport: "stdio",
        command: "node",
        argsText: "dist/pool/downstreamEchoServer.js",
        idleTtlSec: "180",
        authType: "none",
        autoSync: true
      });
    } else {
      setForm(createEmptyForm(preset ?? "http"));
    }
    setModalOpen(true);
  };

  const openEditModal = (srv: PublicCustomMcpServer) => {
    setEditingServer(srv);
    setFormError(null);
    setModalTab("form");
    setForm(formFromExisting(srv));
    setShowOAuthAdvanced(
      srv.auth.type === "oauth" &&
        (srv.auth.oauth?.grantType === "client_credentials" ||
          Boolean(srv.auth.oauth?.authorizationUrl || srv.auth.oauth?.clientId))
    );
    setModalOpen(true);
  };

  const handleInspectLocalDir = async () => {
    const raw = localDirPath.trim();
    if (!raw) {
      setFormError("请粘贴本地 MCP 目录路径，例如 C:\\Users\\fishq\\Desktop\\REA-MCP");
      return;
    }
    setInspectingDir(true);
    setFormError(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        inspected: {
          name: string;
          slug: string;
          description: string;
          command: string;
          args: string[];
          cwd: string;
          env?: Record<string, string>;
          detectedFrom: string;
        };
      }>("/api/servers/stdio/inspect-dir", {
        method: "POST",
        body: JSON.stringify({ dirPath: raw })
      });
      const info = res.inspected;
      setForm((prev) => ({
        ...prev,
        name: prev.name.trim() || info.name,
        slug: prev.slug.trim() || info.slug,
        description: prev.description.trim() || info.description,
        transport: "stdio",
        command: info.command,
        argsText: info.args.join("\n"),
        cwd: info.cwd,
        envRows: info.env
          ? Object.entries(info.env).map(([key, value]) => ({ key, value }))
          : prev.envRows
      }));
      setNotice({
        type: "success",
        text: `已从 ${info.detectedFrom} 自动识别本地 MCP 启动命令与参数，点击「确认添加」即可完成托管与同步。`
      });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setInspectingDir(false);
    }
  };

  const handleParseJsonImport = () => {
    setFormError(null);
    try {
      const parsed = JSON.parse(jsonImportText) as Record<string, unknown>;
      let keyName = "custom_mcp";
      let cfg: Record<string, unknown> | null = null;

      if (parsed.mcpServers && typeof parsed.mcpServers === "object" && !Array.isArray(parsed.mcpServers)) {
        const entries = Object.entries(parsed.mcpServers as Record<string, Record<string, unknown>>).filter(
          ([, v]) => v && typeof v === "object" && !Array.isArray(v)
        );
        if (entries.length > 0) {
          [keyName, cfg] = entries[0];
        }
      } else if (typeof parsed.command === "string" || typeof parsed.url === "string") {
        // Direct single-server JSON object without outer `mcpServers` wrapper
        keyName = typeof parsed.name === "string" ? parsed.name : "custom_mcp";
        cfg = parsed;
      } else {
        const entries = Object.entries(parsed).filter(
          ([, v]) => v && typeof v === "object" && !Array.isArray(v)
        );
        if (entries.length > 0) {
          keyName = entries[0][0];
          cfg = entries[0][1] as Record<string, unknown>;
        }
      }

      if (!cfg) {
        throw new Error("未找到有效的 MCP Server 对象，请粘贴 mcpServers JSON 或包含 command/url 的对象");
      }

      const isHttp = typeof cfg.url === "string" && cfg.url.trim().length > 0;

      const next = createEmptyForm(isHttp ? "http" : "stdio");
      next.name = keyName;
      next.slug = keyName
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, "_")
        .replace(/^_+|_+$/g, "");
      if (isHttp) {
        next.url = stripQuotes(String(cfg.url));
        if (cfg.transport === "sse" || cfg.type === "sse") {
          next.httpProtocol = "sse";
        }
        const rawHeaders =
          cfg.headers && typeof cfg.headers === "object"
            ? (cfg.headers as Record<string, string>)
            : {};
        const remainingHeaders: KvRow[] = [];
        for (const [hk, hv] of Object.entries(rawHeaders)) {
          if (hk.toLowerCase() === "authorization" && /^bearer\s+/i.test(String(hv))) {
            next.authType = "bearer";
            next.bearerToken = String(hv).replace(/^bearer\s+/i, "").trim();
            next.bearerHeaderName = hk;
            next.bearerPrefix = "Bearer";
          } else {
            remainingHeaders.push({ key: hk, value: String(hv) });
          }
        }
        next.headerRows = remainingHeaders;
      } else {
        next.command = typeof cfg.command === "string" ? stripQuotes(cfg.command) : "npx";
        next.argsText = Array.isArray(cfg.args) ? cfg.args.map((a) => stripQuotes(String(a))).join("\n") : "";
        if (typeof cfg.cwd === "string") next.cwd = stripQuotes(cfg.cwd);
        const rawEnv =
          cfg.env && typeof cfg.env === "object" ? (cfg.env as Record<string, string>) : {};
        next.envRows = Object.entries(rawEnv).map(([k, v]) => ({ key: k, value: String(v) }));
      }

      setForm(next);
      setModalTab("form");
    } catch (err) {
      setFormError(`JSON 解析失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleDiscoverOAuth = async () => {
    if (!form.url.trim()) {
      setFormError("请先填写远程 HTTP MCP 端点 URL，再自动发现 OAuth 元数据");
      return;
    }
    setDiscovering(true);
    setFormError(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        metadata: {
          authorizationEndpoint?: string;
          tokenEndpoint?: string;
          scopesSupported?: string[];
        };
      }>("/api/servers/oauth/discover", {
        method: "POST",
        body: JSON.stringify({ url: form.url.trim() })
      });
      setForm((prev) => ({
        ...prev,
        oauthAuthorizationUrl: res.metadata.authorizationEndpoint || prev.oauthAuthorizationUrl,
        oauthTokenUrl: res.metadata.tokenEndpoint || prev.oauthTokenUrl,
        oauthScope:
          !prev.oauthScope && res.metadata.scopesSupported?.length
            ? res.metadata.scopesSupported.slice(0, 4).join(" ")
            : prev.oauthScope
      }));
      setNotice({
        type: "success",
        text: "已自动发现并填充 OAuth Authorization / Token 端点。"
      });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setDiscovering(false);
    }
  };

  const handleSaveServer = async (e: React.FormEvent, launchOAuthAfterEdit = false) => {
    e.preventDefault();
    setFormError(null);
    setSaving(true);

    const willLaunchInteractiveOAuth =
      form.authType === "oauth" &&
      form.oauthGrantType === "authorization_code" &&
      (!editingServer || launchOAuthAfterEdit);

    // Open popup synchronously inside click gesture so browsers NEVER block the OAuth redirect window
    const authPopup = willLaunchInteractiveOAuth ? openOAuthLoadingPopup() : null;

    try {
      const authPayload =
        form.authType === "none"
          ? { type: "none" as const }
          : form.authType === "bearer"
            ? {
                type: "bearer" as const,
                bearerToken: form.bearerToken.trim() || undefined,
                bearerHeaderName: form.bearerHeaderName.trim() || "Authorization",
                bearerPrefix: form.bearerPrefix.trim(),
                bearerEnvVar: form.bearerEnvVar.trim() || "MCP_BEARER_TOKEN"
              }
            : {
                type: "oauth" as const,
                oauth: {
                  grantType: form.oauthGrantType,
                  authorizationUrl: form.oauthAuthorizationUrl.trim() || undefined,
                  tokenUrl: form.oauthTokenUrl.trim() || undefined,
                  clientId: form.oauthClientId.trim() || undefined,
                  clientSecret: form.oauthClientSecret.trim() || undefined,
                  scope: form.oauthScope.trim() || undefined,
                  audience: form.oauthAudience.trim() || undefined,
                  redirectUri: form.oauthRedirectUri.trim() || undefined,
                  oauthEnvVar: form.oauthEnvVar.trim() || "MCP_OAUTH_ACCESS_TOKEN"
                }
              };

      const payload: Record<string, unknown> = {
        name: form.name.trim(),
        slug: form.slug.trim() || undefined,
        description: form.description.trim() || undefined,
        domain: form.domain,
        transport: form.transport,
        idleTtlMs: Math.max(10, Number(form.idleTtlSec) || 300) * 1000,
        auth: authPayload
      };

      if (form.transport === "stdio") {
        payload.command = stripQuotes(form.command);
        payload.args = parseArgsText(form.argsText);
        payload.cwd = form.cwd.trim() ? stripQuotes(form.cwd) : undefined;
        payload.env = rowsToRecord(form.envRows) ?? {};
      } else {
        payload.url = form.url.trim();
        payload.httpProtocol = form.httpProtocol;
        payload.headers = rowsToRecord(form.headerRows) ?? {};
      }

      if (editingServer) {
        const patchRes = await apiFetch<{ ok: boolean; server: PublicCustomMcpServer }>(
          `/api/servers/${encodeURIComponent(editingServer.id)}`,
          {
            method: "PATCH",
            body: JSON.stringify(payload)
          }
        );

        if (willLaunchInteractiveOAuth) {
          try {
            const startRes = await apiFetch<{
              ok: boolean;
              authorizeUrl?: string;
              dynamicallyRegistered?: boolean;
            }>(`/api/servers/${encodeURIComponent(editingServer.id)}/oauth/start`, {
              method: "POST"
            });
            if (startRes.authorizeUrl) {
              if (authPopup && !authPopup.closed) {
                authPopup.location.href = startRes.authorizeUrl;
              }
              setNotice({
                type: "info",
                text: `已为「${patchRes.server.name}」拉起 OAuth 认证页面${
                  startRes.dynamicallyRegistered ? "（已自动完成动态注册 DCR）" : ""
                }，在弹出窗口完成登录后将自动绑定并同步工具。`,
                actionUrl: startRes.authorizeUrl,
                actionLabel: "打开认证页"
              });
            }
          } catch (oauthErr) {
            authPopup?.close();
            setShowOAuthAdvanced(true);
            setFormError(oauthErr instanceof Error ? oauthErr.message : String(oauthErr));
            await loadCustomServers();
            return;
          }
        } else {
          setNotice({
            type: "success",
            text: `已更新托管服务「${form.name.trim()}」，点击「同步工具」可重新拉取最新工具列表。`
          });
        }
      } else {
        payload.autoSync = form.autoSync;
        payload.autoAuthorize = willLaunchInteractiveOAuth;
        const res = await apiFetch<{
          ok: boolean;
          server: PublicCustomMcpServer;
          syncOk: boolean;
          syncError: string | null;
          requiresProUpgrade?: boolean;
          quotaError?: string | null;
          oauthAuthorizeUrl?: string | null;
          oauthAutoRegistered?: boolean;
          oauthError?: string | null;
          oauthErrorCode?: string | null;
          oauthDetected?: boolean;
        }>("/api/servers", {
          method: "POST",
          body: JSON.stringify(payload)
        });

        if (res.oauthAuthorizeUrl) {
          if (authPopup && !authPopup.closed) {
            authPopup.location.href = res.oauthAuthorizeUrl;
          }
          setNotice({
            type: "info",
            text: `已自动发现 OAuth 端点${
              res.oauthAutoRegistered ? "并完成客户端动态注册" : ""
            }，正在拉起「${res.server.name}」认证窗口！完成登录后将自动同步工具。`,
            actionUrl: res.oauthAuthorizeUrl,
            actionLabel: "如果没有自动弹出，点此打开认证页"
          });
        } else if (res.oauthError) {
          authPopup?.close();
          // Keep modal open in edit mode with discovered URLs pre-populated so user can immediately fill Client ID
          setEditingServer(res.server);
          setForm(formFromExisting(res.server));
          setShowOAuthAdvanced(true);
          setFormError(res.oauthError);
          await loadCustomServers();
          onRefresh();
          return;
        } else if (res.requiresProUpgrade) {
          authPopup?.close();
          setNotice({
            type: "error",
            text: res.quotaError || "工具数量超出基础版 50 工具上限，请升级专业版（¥16.6/月）。",
            requiresProUpgrade: true
          });
        } else if (res.syncOk) {
          authPopup?.close();
          setNotice({
            type: "success",
            text: `已添加并同步「${res.server.name}」，发现 ${res.server.toolCount} 个私有工具并热写入语义路由索引！`
          });
        } else if (res.oauthDetected) {
          authPopup?.close();
          setNotice({
            type: "info",
            text: `服务「${res.server.name}」已保存，且探测到该 MCP 端点需要 OAuth 2.1 登录认证！`,
            upgradeOAuthServer: res.server
          });
        } else if (res.syncError) {
          authPopup?.close();
          setNotice({
            type: "error",
            text: `服务「${res.server.name}」已保存，但首次连接同步失败：${res.syncError}`
          });
        } else {
          authPopup?.close();
          setNotice({
            type: "info",
            text: `服务「${res.server.name}」已保存，点击「同步工具」即可拉取并索引工具。`
          });
        }
      }

      setModalOpen(false);
      await loadCustomServers();
      onRefresh();
    } catch (err) {
      authPopup?.close();
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleSyncCustomServer = async (srv: PublicCustomMcpServer) => {
    setBusyId(`sync:${srv.id}`);
    setNotice(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        discoveredToolsCount: number;
        wakeLatencyMs: number | null;
        requiresProUpgrade?: boolean;
        quotaError?: string | null;
      }>(`/api/servers/${encodeURIComponent(srv.id)}/sync`, { method: "POST" });
      if (res.requiresProUpgrade) {
        setNotice({
          type: "error",
          text: res.quotaError || "工具数超出基础版 50 工具上限，请升级专业版（¥16.6/月）后启用。",
          requiresProUpgrade: true
        });
      } else {
        setNotice({
          type: "success",
          text: `已同步「${srv.name}」：发现 ${res.discoveredToolsCount} 个工具${
            res.wakeLatencyMs ? `（握手 ${res.wakeLatencyMs}ms）` : ""
          }，已热更新至当前账户的私有语义索引。`
        });
      }
      await loadCustomServers();
      onRefresh();
    } catch (err) {
      setNotice({
        type: "error",
        text: `同步「${srv.name}」失败：${err instanceof Error ? err.message : String(err)}`
      });
      await loadCustomServers();
    } finally {
      setBusyId(null);
    }
  };

  const handleOAuthStart = async (srv: PublicCustomMcpServer) => {
    setBusyId(`oauth:${srv.id}`);
    setNotice(null);
    const isInteractive = srv.auth.oauth?.grantType !== "client_credentials";
    const authPopup = isInteractive ? openOAuthLoadingPopup() : null;
    try {
      const res = await apiFetch<{
        ok: boolean;
        mode: "client_credentials" | "authorization_code";
        authorizeUrl?: string;
        dynamicallyRegistered?: boolean;
      }>(`/api/servers/${encodeURIComponent(srv.id)}/oauth/start`, { method: "POST" });

      if (res.mode === "client_credentials") {
        authPopup?.close();
        setNotice({
          type: "success",
          text: `已通过 Client Credentials 获取「${srv.name}」的 OAuth 访问令牌，现在可以点击「同步工具」。`
        });
        await loadCustomServers();
      } else if (res.authorizeUrl) {
        if (authPopup && !authPopup.closed) {
          authPopup.location.href = res.authorizeUrl;
        }
        setNotice({
          type: "info",
          text: `已打开「${srv.name}」OAuth 认证窗口${
            res.dynamicallyRegistered ? "（已自动完成客户端注册）" : ""
          }，完成确认后将自动绑定令牌并同步工具。`,
          actionUrl: res.authorizeUrl,
          actionLabel: "打开认证页"
        });
        await loadCustomServers();
      }
    } catch (err) {
      authPopup?.close();
      const msg = err instanceof Error ? err.message : String(err);
      setNotice({
        type: "error",
        text: `OAuth 认证发起失败：${msg}`
      });
      await loadCustomServers();
      // If provider doesn't support DCR, open the edit modal directly on the OAuth advanced fields
      if (msg.includes("Client ID") || msg.includes("高级设置")) {
        openEditModal(srv);
        setShowOAuthAdvanced(true);
        setFormError(msg);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleOAuthRefresh = async (srv: PublicCustomMcpServer) => {
    setBusyId(`refresh:${srv.id}`);
    setNotice(null);
    try {
      await apiFetch(`/api/servers/${encodeURIComponent(srv.id)}/oauth/refresh`, { method: "POST" });
      setNotice({ type: "success", text: `已刷新「${srv.name}」的 OAuth 访问令牌。` });
      await loadCustomServers();
    } catch (err) {
      setNotice({
        type: "error",
        text: `刷新 OAuth 令牌失败：${err instanceof Error ? err.message : String(err)}`
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleOAuthDisconnect = async (srv: PublicCustomMcpServer) => {
    if (!confirm(`确定解绑并清除「${srv.name}」已保存的 OAuth 令牌？`)) return;
    setBusyId(`unlink:${srv.id}`);
    try {
      await apiFetch(`/api/servers/${encodeURIComponent(srv.id)}/oauth/disconnect`, {
        method: "POST"
      });
      setNotice({ type: "info", text: `已解绑「${srv.name}」的 OAuth 令牌。` });
      await loadCustomServers();
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleEnabled = async (srv: PublicCustomMcpServer) => {
    setBusyId(`toggle:${srv.id}`);
    try {
      await apiFetch(`/api/servers/${encodeURIComponent(srv.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled: !srv.enabled })
      });
      await loadCustomServers();
      onRefresh();
    } catch (err) {
      setNotice({
        type: "error",
        text: `切换状态失败：${err instanceof Error ? err.message : String(err)}`
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleReapCustomServer = async (srv: PublicCustomMcpServer) => {
    setBusyId(`reap:${srv.id}`);
    try {
      await apiFetch(`/api/servers/${encodeURIComponent(srv.id)}/reap`, { method: "POST" });
      setNotice({ type: "info", text: `已将「${srv.name}」连接/子进程回收至 Dormant 休眠态。` });
      await loadCustomServers();
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteCustomServer = async (srv: PublicCustomMcpServer) => {
    if (!confirm(`确定删除托管服务「${srv.name}」及其全部私有索引工具？此操作不可撤销。`)) return;
    setBusyId(`del:${srv.id}`);
    try {
      await apiFetch(`/api/servers/${encodeURIComponent(srv.id)}`, { method: "DELETE" });
      setNotice({ type: "info", text: `已删除托管服务「${srv.name}」。` });
      await loadCustomServers();
      onRefresh();
    } catch (err) {
      setNotice({
        type: "error",
        text: `删除失败：${err instanceof Error ? err.message : String(err)}`
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleRunCustomToolTest = async (toolId: string) => {
    setTestingBusy(true);
    setTestOutput(null);
    try {
      const parsedArgs = testArgsJson.trim() ? (JSON.parse(testArgsJson) as Record<string, unknown>) : {};
      const res = await apiFetch<{
        isError?: boolean;
        text: string;
        rawTokens: number;
        prunedTokens: number;
        latencyMs: number;
      }>("/api/tools/call", {
        method: "POST",
        body: JSON.stringify({ tool_id: toolId, args: parsedArgs })
      });
      let formatted = res.text;
      try {
        formatted = JSON.stringify(JSON.parse(res.text), null, 2);
      } catch {
        // plain text
      }
      setTestOutput(
        `// ${res.isError ? "ERROR" : "OK"} · ${res.latencyMs}ms · Tokens: ${res.rawTokens} → ${res.prunedTokens}\n${formatted}`
      );
      await loadCustomServers();
      onRefresh();
    } catch (err) {
      setTestOutput(`调用异常：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setTestingBusy(false);
    }
  };

  // Built-in catalog handlers
  const handleWakeBuiltin = async (serverId: string) => {
    setBusyId(`wake:${serverId}`);
    setNotice(null);
    try {
      const json = await apiFetch<{ server?: ServerStatusSnapshot }>(`/api/pool/wake/${serverId}`, {
        method: "POST"
      });
      if (json.server?.pid) {
        setNotice({
          type: "success",
          text: `真实子进程 ${serverId} 已按需懒唤醒！OS PID = ${json.server.pid}，冷启动耗时 ${json.server.wakeLatencyMs}ms。`
        });
      }
      onRefresh();
    } catch (err) {
      setNotice({
        type: "error",
        text: `唤醒失败：${err instanceof Error ? err.message : String(err)}`
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleInvalidAjvTest = async () => {
    setBusyId("ajv-test");
    setNotice(null);
    try {
      const json = await apiFetch<{ latencyMs: number; text: string }>("/api/tools/call", {
        method: "POST",
        body: JSON.stringify({
          tool_id: "echo__ping_service",
          args: { message: 12345, repeat: "not-an-integer" }
        })
      });
      setNotice({
        type: "info",
        text: `Ajv 本地免费拦截成功（${json.latencyMs}ms，¥0.00，未唤醒子进程）：${
          String(json.text).split("\n")[1] ?? json.text
        }`
      });
      onRefresh();
    } finally {
      setBusyId(null);
    }
  };

  const handleReapBuiltin = async (serverId: string) => {
    setBusyId(`reap-builtin:${serverId}`);
    setNotice(null);
    try {
      await apiFetch(`/api/pool/reap/${serverId}`, { method: "POST" });
      setNotice({
        type: "info",
        text: `已回收 ${serverId} 子进程，当前回归 Dormant 休眠态（0 MB 常驻内存）。`
      });
      onRefresh();
    } finally {
      setBusyId(null);
    }
  };

  const toggleExpandBuiltin = async (srv: ServerStatusSnapshot) => {
    if (expandedBuiltinServer === srv.id) {
      setExpandedBuiltinServer(null);
      return;
    }
    setExpandedBuiltinServer(srv.id);
    if (!builtinServerTools[srv.id]) {
      const json = await apiFetch<{ tools?: ToolPreviewItem[] }>(
        `/api/tools?serverId=${encodeURIComponent(srv.id)}`
      );
      setBuiltinServerTools((prev) => ({ ...prev, [srv.id]: json.tools ?? [] }));
    }
  };

  const filteredPacks = useMemo(() => {
    if (!packs) return [];
    const kw = builtinSearch.trim().toLowerCase();
    if (!kw) return packs.packs;
    return packs.packs
      .map((p) => {
        const packMatch =
          p.name.toLowerCase().includes(kw) ||
          p.track.toLowerCase().includes(kw) ||
          p.description.toLowerCase().includes(kw);
        const matchedServers = packMatch
          ? p.servers
          : p.servers.filter(
              (s) =>
                s.name.toLowerCase().includes(kw) ||
                s.id.toLowerCase().includes(kw) ||
                s.description.toLowerCase().includes(kw)
            );
        return { ...p, servers: matchedServers };
      })
      .filter((p) => p.servers.length > 0);
  }, [packs, builtinSearch]);

  const totalCustomTools = customServers
    .filter((s) => s.enabled)
    .reduce((acc, s) => acc + s.toolCount, 0);

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            我的 Profile 与 MCP 托管
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            每个账号拥有独立的 Linux 隔离 Profile 空间，支持上传自有 MCP 包（.zip / .tar.gz / .js / .py）一键托管，或接入远程 HTTP / OAuth 2.1 服务
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setActiveSubTab("packages")}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#C7D2FE] bg-[#EEF2FF] px-3.5 py-2.5 text-xs font-semibold text-[#4D6BFE] transition hover:bg-indigo-100"
          >
            <Upload className="h-4 w-4" />
            上传 MCP 包
          </button>
          <button
            onClick={() => openCreateModal("http")}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#4D6BFE] px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#3B57E8]"
          >
            <Plus className="h-4 w-4" />
            添加远程 / 自定义 MCP
          </button>
        </div>
      </div>

      {/* Per-User Isolated Profile Status Strip */}
      {profile && (
        <div className="ds-card rounded-2xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#EEF2FF] px-2.5 py-1 font-mono font-semibold text-[#4D6BFE]">
                <ShieldCheck className="h-3.5 w-3.5" />
                Profile: {profile.profileId}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700">
                {profile.isolationLevel === "linux_bwrap_namespace"
                  ? "Linux Namespace (bwrap) 强隔离"
                  : `Profile 沙箱隔离 (${profile.platform})`}
              </span>
              <span className="inline-flex items-center gap-1 font-mono text-slate-600">
                <Crown className="h-3.5 w-3.5 text-[#4D6BFE]" />
                工具配额：{profile.toolQuota.mountedToolsCount} /{" "}
                {profile.toolQuota.maxMountedTools ?? "不限"}
                {profile.toolQuota.planId === "starter" && (
                  <button
                    onClick={() => onNavigateBilling?.()}
                    className="ml-1 font-sans text-[11px] font-semibold text-[#4D6BFE] hover:underline"
                  >
                    升级专业版
                  </button>
                )}
              </span>
              <span className="inline-flex items-center gap-1 font-mono text-slate-600">
                <HardDrive className="h-3.5 w-3.5 text-slate-400" />
                空间：{(profile.storage.usedBytes / (1024 * 1024)).toFixed(1)} /{" "}
                {Math.round(profile.storage.quotaBytes / (1024 * 1024))} MB（{profile.storage.packageCount} 包）
              </span>
            </div>

            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={profile.settings.includeBuiltinTools}
                disabled={busyId === "profile-settings"}
                onChange={() => void handleToggleIncludeBuiltin()}
                className="accent-[#4D6BFE]"
              />
              <span>路由时混入内置演示工具</span>
            </label>
          </div>
        </div>
      )}

      {/* Sub-Navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs font-medium">
          <button
            onClick={() => setActiveSubTab("custom")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 transition ${
              activeSubTab === "custom"
                ? "bg-white text-[#4D6BFE] shadow-sm"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Lock className="h-3.5 w-3.5" />
            已挂载 MCP
            <span className="rounded-full bg-[#EEF2FF] px-1.5 py-0.2 font-mono text-[11px] text-[#4D6BFE]">
              {customServers.length}
            </span>
          </button>
          <button
            onClick={() => setActiveSubTab("packages")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 transition ${
              activeSubTab === "packages"
                ? "bg-white text-[#4D6BFE] shadow-sm"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <FolderArchive className="h-3.5 w-3.5" />
            上传 MCP 包到 Profile
            <span className="rounded-full bg-[#EEF2FF] px-1.5 py-0.2 font-mono text-[11px] text-[#4D6BFE]">
              {profile?.packages.length ?? 0}
            </span>
          </button>
          <button
            onClick={() => setActiveSubTab("builtin")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 transition ${
              activeSubTab === "builtin"
                ? "bg-white text-[#4D6BFE] shadow-sm"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Server className="h-3.5 w-3.5" />
            内置演示库
            <span className="rounded-full bg-slate-200/80 px-1.5 py-0.2 font-mono text-[11px] text-slate-600">
              {packs?.totalTools ?? 0}
            </span>
          </button>
        </div>

        {(activeSubTab === "custom" || activeSubTab === "packages") && (
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span>
              已启用私有工具：<strong className="font-mono text-[#4D6BFE]">{totalCustomTools}</strong> 个
            </span>
            <button
              onClick={() => void loadCustomServers()}
              disabled={loadingCustom}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-50"
            >
              <RefreshCw className={`h-3 w-3 ${loadingCustom ? "animate-spin" : ""}`} />
              刷新
            </button>
          </div>
        )}
      </div>

      {notice && (
        <div
          className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
            notice.type === "error"
              ? "border-rose-200 bg-rose-50 text-rose-700"
              : notice.type === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-[#C7D2FE] bg-[#EEF2FF] text-slate-800"
          }`}
        >
          <div className="flex items-start gap-2">
            {notice.type === "error" ? (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            ) : notice.type === "success" ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#4D6BFE]" />
            )}
            <div className="flex flex-wrap items-center gap-2.5 leading-relaxed">
              <span>{notice.text}</span>
              {notice.actionUrl && (
                <a
                  href={notice.actionUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg bg-[#4D6BFE] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#3B57E8]"
                >
                  <ExternalLink className="h-3 w-3" />
                  {notice.actionLabel || "前往 OAuth 认证"}
                </a>
              )}
              {notice.upgradeOAuthServer && (
                <button
                  onClick={() => void handleOAuthStart(notice.upgradeOAuthServer!)}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#4D6BFE] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#3B57E8]"
                >
                  <ExternalLink className="h-3 w-3" />
                  立即拉起 OAuth 登录认证
                </button>
              )}
              {notice.requiresProUpgrade && onNavigateBilling && (
                <button
                  onClick={onNavigateBilling}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#4D6BFE] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#3B57E8]"
                >
                  <Crown className="h-3 w-3" />
                  去升级专业版（¥16.6/月）
                </button>
              )}
            </div>
          </div>
          <button onClick={() => setNotice(null)} className="shrink-0 opacity-60 hover:opacity-100">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 1: User-Isolated Custom MCP Server Hosting                    */}
      {/* ================================================================= */}
      {activeSubTab === "custom" && (
        <div className="space-y-4">
          {/* Security & Tenant Isolation Banner */}
          <div className="flex items-start gap-3 rounded-2xl border border-[#C7D2FE] bg-[#EEF2FF]/60 px-4 py-3 text-xs text-slate-700">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#4D6BFE]" />
            <div className="leading-relaxed">
              <strong className="text-slate-900">严格多租户隔离托管：</strong>
              您在此添加的 <code className="rounded bg-white px-1 py-0.5 font-mono">stdio</code> 子进程与远程{" "}
              <code className="rounded bg-white px-1 py-0.5 font-mono">HTTP / SSE</code> MCP 服务均仅归属当前账号，
              Bearer 密钥与 OAuth 令牌采用 AES-256-GCM 加密保存。同步后的工具会自动热写入您的专属语义路由索引，
              通过 <code className="rounded bg-white px-1 py-0.5 font-mono">/mcp</code> 携带您的 API Key 即可搜索并调用，其他成员完全不可见。
            </div>
          </div>

          {customServers.length === 0 ? (
            <div className="ds-card rounded-2xl p-10 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EEF2FF] text-[#4D6BFE]">
                <Plus className="h-6 w-6" />
              </div>
              <h3 className="mt-4 text-base font-semibold text-slate-900">尚未托管任何自定义 MCP 服务</h3>
              <p className="mx-auto mt-1.5 max-w-lg text-xs leading-relaxed text-slate-500">
                支持本地命令行 <code className="font-mono text-slate-700">stdio</code>（Node / npx / Python / uvx）与远程{" "}
                <code className="font-mono text-slate-700">Streamable HTTP / SSE</code> 端点，原生支持{" "}
                <strong>Bearer Token</strong> 与 <strong>OAuth 2.0 (PKCE / Client Credentials)</strong> 鉴权。
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  onClick={() => openCreateModal("http")}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#4D6BFE] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3B57E8]"
                >
                  <Globe className="h-3.5 w-3.5" />
                  托管远程 HTTP MCP
                </button>
                <button
                  onClick={() => openCreateModal("stdio")}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Terminal className="h-3.5 w-3.5 text-[#4D6BFE]" />
                  托管本地 stdio MCP
                </button>
                <button
                  onClick={() => openCreateModal("echo_demo")}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#C7D2FE] bg-[#EEF2FF] px-4 py-2 text-xs font-medium text-[#4D6BFE] hover:bg-indigo-100"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  快速体验本地 Echo 示例
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3.5">
              {customServers.map((srv) => {
                const isExpanded = expandedCustomServer === srv.id;
                const isReady = srv.runtimeState === "ready";
                const oaStatus = srv.auth.oauth?.status;

                return (
                  <div
                    key={srv.id}
                    className={`ds-card rounded-2xl p-5 transition ${
                      !srv.enabled ? "opacity-70" : ""
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#EEF2FF] text-[#4D6BFE]">
                            {srv.transport === "stdio" ? (
                              <Terminal className="h-4 w-4" />
                            ) : (
                              <Globe className="h-4 w-4" />
                            )}
                          </span>
                          <h3 className="text-sm font-semibold text-slate-900">{srv.name}</h3>
                          <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-600">
                            {srv.slug}__*
                          </span>
                          {srv.packageId && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-violet-50 px-2 py-0.5 font-mono text-[10px] font-medium text-violet-700">
                              <Package className="h-2.5 w-2.5" />
                              Profile 包托管
                            </span>
                          )}
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-slate-700">
                            {srv.transport === "stdio"
                              ? "STDIO"
                              : srv.httpProtocol === "sse"
                                ? "HTTP · SSE"
                                : "HTTP · Streamable"}
                          </span>

                          {/* Auth Badge */}
                          {srv.auth.type === "none" && (
                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-500">
                              无需鉴权
                            </span>
                          )}
                          {srv.auth.type === "bearer" && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-medium text-[#4D6BFE]">
                              <KeyRound className="h-3 w-3" />
                              Bearer {srv.auth.bearerTokenMasked ? `(${srv.auth.bearerTokenMasked})` : ""}
                            </span>
                          )}
                          {srv.auth.type === "oauth" && (
                            <span
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                                oaStatus === "connected"
                                  ? "bg-emerald-50 text-emerald-700"
                                  : oaStatus === "expired"
                                    ? "bg-amber-50 text-amber-700"
                                    : "bg-indigo-50 text-[#4D6BFE]"
                              }`}
                            >
                              <Lock className="h-3 w-3" />
                              OAuth{" "}
                              {srv.auth.oauth?.grantType === "client_credentials" ? "M2M" : "PKCE"} ·{" "}
                              {oaStatus === "connected"
                                ? "已授权"
                                : oaStatus === "expired"
                                  ? "令牌已过期"
                                  : oaStatus === "needs_auth"
                                    ? "待授权"
                                    : "待完善配置"}
                            </span>
                          )}

                          {/* Runtime State Badge */}
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                              isReady
                                ? "bg-emerald-50 text-emerald-700"
                                : srv.runtimeState === "error"
                                  ? "bg-rose-50 text-rose-700"
                                  : "bg-slate-100 text-slate-500"
                            }`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                isReady
                                  ? "bg-emerald-500 animate-pulse"
                                  : srv.runtimeState === "error"
                                    ? "bg-rose-500"
                                    : "bg-slate-400"
                              }`}
                            />
                            {isReady
                              ? srv.pid
                                ? `READY (PID ${srv.pid})`
                                : "CONNECTED"
                              : srv.runtimeState === "error"
                                ? "ERROR"
                                : "DORMANT (0MB)"}
                          </span>

                          {!srv.enabled && (
                            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-700">
                              已停用
                            </span>
                          )}
                        </div>

                        <p className="mt-1.5 text-xs text-slate-500">{srv.description}</p>

                        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-slate-500">
                          <span className="max-w-md truncate text-slate-700">
                            {srv.transport === "stdio"
                              ? `$ ${srv.command} ${(srv.args ?? []).join(" ")}`
                              : srv.url}
                          </span>
                          <span>已索引工具：{srv.toolCount}</span>
                          <span>累计调用：{srv.callCount} 次</span>
                          {srv.lastSyncAt && (
                            <span>上次同步：{new Date(srv.lastSyncAt).toLocaleString()}</span>
                          )}
                        </div>

                        {srv.lastError && (
                          <div className="mt-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-[11px] text-rose-700">
                            最近错误：{srv.lastError}
                          </div>
                        )}
                      </div>

                      {/* Card Actions */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        {srv.auth.type === "oauth" && (
                          <>
                            <button
                              onClick={() => void handleOAuthStart(srv)}
                              disabled={busyId !== null}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#4D6BFE] px-2.5 py-1.5 text-xs font-medium text-white hover:bg-[#3B57E8] disabled:opacity-50"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                              {srv.auth.oauth?.grantType === "client_credentials"
                                ? "获取 OAuth 令牌"
                                : oaStatus === "connected"
                                  ? "重新授权"
                                  : "OAuth 授权"}
                            </button>
                            {(srv.auth.oauth?.hasRefreshToken ||
                              srv.auth.oauth?.grantType === "client_credentials") &&
                              oaStatus !== "unconfigured" && (
                                <button
                                  onClick={() => void handleOAuthRefresh(srv)}
                                  disabled={busyId !== null}
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                                >
                                  <RefreshCw className="h-3.5 w-3.5" />
                                  刷新令牌
                                </button>
                              )}
                            {(oaStatus === "connected" || oaStatus === "expired") && (
                              <button
                                onClick={() => void handleOAuthDisconnect(srv)}
                                disabled={busyId !== null}
                                title="清除已保存的 OAuth 令牌"
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-500 hover:text-rose-600"
                              >
                                <Unlink className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </>
                        )}

                        <button
                          onClick={() => void handleSyncCustomServer(srv)}
                          disabled={busyId !== null}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#C7D2FE] bg-[#EEF2FF] px-2.5 py-1.5 text-xs font-medium text-[#4D6BFE] hover:bg-indigo-100 disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${busyId === `sync:${srv.id}` ? "animate-spin" : ""}`}
                          />
                          同步工具
                        </button>

                        {isReady && (
                          <button
                            onClick={() => void handleReapCustomServer(srv)}
                            disabled={busyId !== null}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-50"
                          >
                            <PowerOff className="h-3.5 w-3.5" />
                            休眠
                          </button>
                        )}

                        <button
                          onClick={() => void handleToggleEnabled(srv)}
                          disabled={busyId !== null}
                          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-600 hover:bg-slate-50"
                        >
                          {srv.enabled ? "停用" : "启用"}
                        </button>

                        <button
                          onClick={() => openEditModal(srv)}
                          title="编辑配置"
                          className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:bg-slate-50 hover:text-slate-900"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>

                        <button
                          onClick={() => void handleDeleteCustomServer(srv)}
                          disabled={busyId !== null}
                          title="删除服务"
                          className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>

                        <button
                          onClick={() =>
                            setExpandedCustomServer((prev) => (prev === srv.id ? null : srv.id))
                          }
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs text-slate-500 hover:bg-slate-100"
                        >
                          工具 ({srv.toolCount})
                          {isExpanded ? (
                            <ChevronUp className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Expanded Discovered Tools + Inline Test Runner */}
                    {isExpanded && (
                      <div className="mt-4 border-t border-slate-100 pt-4">
                        {srv.tools.length === 0 ? (
                          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-4 text-center text-xs text-slate-500">
                            尚未发现工具，请先确认鉴权状态后点击「同步工具」。
                          </div>
                        ) : (
                          <div className="space-y-2.5">
                            {srv.tools.length > 10 && (
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="relative max-w-xs flex-1">
                                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                                  <input
                                    type="text"
                                    value={customToolSearch}
                                    onChange={(e) => setCustomToolSearch(e.target.value)}
                                    placeholder={`在 ${srv.tools.length} 个工具中搜索…`}
                                    className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-2.5 text-xs text-slate-800 focus:border-[#4D6BFE] focus:outline-none"
                                  />
                                </div>
                                <span className="text-[11px] text-slate-400">
                                  共 {srv.tools.length} 个工具，默认展示前 40 条匹配项
                                </span>
                              </div>
                            )}
                            <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
                              {srv.tools
                                .filter((tool) => {
                                  const kw = customToolSearch.trim().toLowerCase();
                                  if (!kw) return true;
                                  return (
                                    tool.toolId.toLowerCase().includes(kw) ||
                                    tool.description.toLowerCase().includes(kw)
                                  );
                                })
                                .slice(0, 40)
                                .map((tool) => {
                                  const isTestingThis = testingToolId === tool.toolId;
                                  return (
                                    <div
                                      key={tool.toolId}
                                      className="rounded-xl border border-slate-200/90 bg-slate-50/70 p-3 text-xs"
                                    >
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="min-w-0 flex-1">
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="font-mono font-semibold text-[#4D6BFE]">
                                              {tool.toolId}
                                            </span>
                                            {tool.requiredParams && tool.requiredParams.length > 0 && (
                                              <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-500 ring-1 ring-slate-200">
                                                req: {tool.requiredParams.join(", ")}
                                              </span>
                                            )}
                                          </div>
                                          <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-600">
                                            {tool.description}
                                          </p>
                                        </div>
                                        <button
                                          onClick={() => {
                                            if (isTestingThis) {
                                              setTestingToolId(null);
                                              setTestOutput(null);
                                            } else {
                                              setTestingToolId(tool.toolId);
                                              setTestArgsJson("{}");
                                              setTestOutput(null);
                                            }
                                          }}
                                          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:border-[#4D6BFE] hover:text-[#4D6BFE]"
                                        >
                                          <Play className="h-3 w-3" />
                                          {isTestingThis ? "收起试调" : "在线试调"}
                                        </button>
                                      </div>

                                      {isTestingThis && (
                                        <div className="mt-3 space-y-2 border-t border-slate-200 pt-3">
                                          <div className="flex flex-col gap-2 sm:flex-row">
                                            <textarea
                                              rows={2}
                                              value={testArgsJson}
                                              onChange={(e) => setTestArgsJson(e.target.value)}
                                              placeholder='输入工具 JSON 参数，例如 {"message": "hello"}'
                                              className="flex-1 rounded-lg border border-slate-200 bg-white p-2 font-mono text-[11px] text-slate-800 focus:border-[#4D6BFE] focus:outline-none"
                                            />
                                            <button
                                              onClick={() => void handleRunCustomToolTest(tool.toolId)}
                                              disabled={testingBusy}
                                              className="self-start rounded-lg bg-[#4D6BFE] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3B57E8] disabled:opacity-50"
                                            >
                                              {testingBusy ? "执行中…" : "发送调用"}
                                            </button>
                                          </div>
                                          {testOutput && (
                                            <pre className="max-h-48 overflow-auto rounded-lg border border-slate-200 bg-slate-900 p-2.5 font-mono text-[11px] text-emerald-300">
                                              {testOutput}
                                            </pre>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 1B: Upload MCP Package into Isolated User Profile (Linux)     */}
      {/* ================================================================= */}
      {activeSubTab === "packages" && (
        <div className="space-y-4">
          {/* Drag-and-Drop Package Uploader */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const f = e.dataTransfer.files?.[0];
              if (f) void handleUploadPackageFile(f);
            }}
            className={`ds-card rounded-2xl border-2 border-dashed p-8 text-center transition ${
              dragOver
                ? "border-[#4D6BFE] bg-[#EEF2FF]/60"
                : "border-slate-300 bg-white hover:border-[#4D6BFE]/60"
            }`}
          >
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EEF2FF] text-[#4D6BFE]">
              <Upload className="h-6 w-6" />
            </div>
            <h3 className="mt-3 text-base font-semibold text-slate-900">
              上传您的 MCP 服务包到独立 Profile 沙箱
            </h3>
            <p className="mx-auto mt-1.5 max-w-xl text-xs leading-relaxed text-slate-500">
              支持 <code className="rounded bg-slate-100 px-1 font-mono">.zip</code>、
              <code className="rounded bg-slate-100 px-1 font-mono">.tar.gz / .tgz</code> 压缩包（含 Node.js / Python MCP 项目）或单文件{" "}
              <code className="rounded bg-slate-100 px-1 font-mono">.js / .mjs / .py</code> 脚本（流式直写磁盘，单包最大 <strong>300 MB</strong>，自动跳过 <code className="font-mono">.git</code>）。
              建议打包前剔除 <code className="font-mono">node_modules / .venv</code>，上传后支持一键「沙箱安装依赖」。
            </p>
            <div className="mt-4 flex justify-center">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-[#4D6BFE] px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#3B57E8]">
                <Upload className="h-4 w-4" />
                {uploadingPkg ? `正在流式上传并安全解压 ${uploadingLabel}…` : "选择文件上传（或拖拽到此处）"}
                <input
                  type="file"
                  disabled={uploadingPkg}
                  accept=".zip,.tgz,.tar.gz,.tar,.js,.mjs,.cjs,.py"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleUploadPackageFile(f);
                    e.target.value = "";
                  }}
                />
              </label>
            </div>
          </div>

          {/* Inline Mount Configuration Drawer for Selected Package */}
          {mountingPkg && (
            <form
              onSubmit={(e) => void handleConfirmMountPackage(e)}
              className="ds-card space-y-4 rounded-2xl border-2 border-[#4D6BFE] bg-[#EEF2FF]/25 p-5"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    挂载 Profile 包：{mountingPkg.originalFileName}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    包 ID：<span className="font-mono">{mountingPkg.id}</span> · 沙箱根目录自动绑定，无需填写宿主机绝对路径
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setMountingPkg(null)}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">服务名称 *</label>
                  <input
                    type="text"
                    required
                    value={mountForm.name}
                    onChange={(e) => setMountForm({ ...mountForm, name: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs focus:border-[#4D6BFE] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">工具前缀 slug</label>
                  <input
                    type="text"
                    value={mountForm.slug}
                    onChange={(e) => setMountForm({ ...mountForm, slug: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs focus:border-[#4D6BFE] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">归属分类</label>
                  <select
                    value={mountForm.domain}
                    onChange={(e) => setMountForm({ ...mountForm, domain: e.target.value })}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs focus:border-[#4D6BFE] focus:outline-none"
                  >
                    {DOMAIN_OPTIONS.map((d) => (
                      <option key={d.value} value={d.value}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">启动命令 command *</label>
                  <input
                    type="text"
                    required
                    value={mountForm.command}
                    onChange={(e) => setMountForm({ ...mountForm, command: e.target.value })}
                    placeholder="node / python3"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs focus:border-[#4D6BFE] focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    入口参数 args（相对包根目录，每行一个）
                  </label>
                  <textarea
                    rows={2}
                    value={mountForm.argsText}
                    onChange={(e) => setMountForm({ ...mountForm, argsText: e.target.value })}
                    placeholder="dist/index.js"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs focus:border-[#4D6BFE] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">
                  可选环境变量（每行 KEY=VALUE，敏感键自动 AES-256-GCM 加密）
                </label>
                <textarea
                  rows={2}
                  value={mountForm.envText}
                  onChange={(e) => setMountForm({ ...mountForm, envText: e.target.value })}
                  placeholder={"API_TOKEN=xxx\nLOG_LEVEL=info"}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs focus:border-[#4D6BFE] focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setMountingPkg(null)}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs text-slate-600 hover:bg-slate-50"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={busyId !== null}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#4D6BFE] px-5 py-2 text-xs font-semibold text-white hover:bg-[#3B57E8] disabled:opacity-50"
                >
                  <Play className="h-3.5 w-3.5" />
                  {busyId === `mount:${mountingPkg.id}` ? "挂载并同步工具中…" : "确认挂载并同步工具"}
                </button>
              </div>
            </form>
          )}

          {/* Uploaded Packages List inside Current User's Profile */}
          <div className="ds-card rounded-2xl p-5">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                我的 Profile 已上传 MCP 包（仅当前账号隔离可见）
              </h3>
              <span className="font-mono text-xs text-slate-400">
                共 {profile?.packages.length ?? 0} 个包
              </span>
            </div>

            {!profile || profile.packages.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 py-10 text-center text-xs text-slate-400">
                暂无已上传的 MCP 包，请通过上方上传区拖入您的 .zip / .tar.gz / .js / .py MCP 项目。
              </div>
            ) : (
              <div className="space-y-3">
                {profile.packages.map((pkg) => (
                  <div
                    key={pkg.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 text-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Package className="h-4 w-4 text-[#4D6BFE]" />
                          <span className="font-semibold text-slate-900">{pkg.originalFileName}</span>
                          <span className="rounded bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-500 ring-1 ring-slate-200">
                            {pkg.id}
                          </span>
                          <span className="rounded-full bg-[#EEF2FF] px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-[#4D6BFE]">
                            {pkg.runtime}
                          </span>
                          {pkg.needsDependencyInstall ? (
                            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-700">
                              需安装依赖
                            </span>
                          ) : (
                            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
                              {pkg.installStatus === "installed" ? "依赖已安装" : "开箱即用"}
                            </span>
                          )}
                          {pkg.mountedServerIds.length > 0 && (
                            <span className="rounded-full bg-violet-50 px-2 py-0.5 text-[10px] font-medium text-violet-700">
                              已挂载 {pkg.mountedServerIds.length} 个服务
                            </span>
                          )}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-slate-500">
                          <span>
                            入口：{pkg.suggestedCommand} {pkg.suggestedArgs.join(" ") || "(待配置)"}
                          </span>
                          <span>体积：{(pkg.sizeBytes / 1024).toFixed(1)} KB</span>
                          <span>文件数：{pkg.fileCount}</span>
                          <span>上传：{new Date(pkg.createdAt).toLocaleString()}</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {(pkg.hasPackageJson || pkg.hasRequirementsTxt) && (
                          <button
                            onClick={() => void handleInstallPackageDeps(pkg)}
                            disabled={busyId !== null}
                            className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                          >
                            <Wrench className="h-3.5 w-3.5" />
                            {busyId === `install:${pkg.id}` ? "安装中…" : "沙箱安装依赖"}
                          </button>
                        )}
                        <button
                          onClick={() => {
                            setMountingPkg(pkg);
                            setMountForm({
                              name: pkg.suggestedName,
                              slug: pkg.suggestedSlug,
                              command: pkg.suggestedCommand,
                              argsText: pkg.suggestedArgs.join("\n"),
                              domain: "dev",
                              envText: ""
                            });
                          }}
                          disabled={busyId !== null}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#4D6BFE] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#3B57E8] disabled:opacity-50"
                        >
                          <Play className="h-3.5 w-3.5" />
                          挂载到 Profile
                        </button>
                        <button
                          onClick={() => void handleDeletePackage(pkg)}
                          disabled={busyId !== null}
                          title="删除包"
                          className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: Built-in Tool Registry (Neutral, De-emphasized OPC)        */}
      {/* ================================================================= */}
      {activeSubTab === "builtin" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative min-w-[240px] flex-1 max-w-md">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={builtinSearch}
                onChange={(e) => setBuiltinSearch(e.target.value)}
                placeholder="搜索内置工具套件或 MCP 服务名称…"
                className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs text-slate-800 focus:border-[#4D6BFE] focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => void handleInvalidAjvTest()}
                disabled={busyId !== null}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50"
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                测试 Ajv 免费拦截
              </button>
              <button
                onClick={() => void handleWakeBuiltin("local-echo-mcp")}
                disabled={busyId !== null}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#4D6BFE] px-3 py-2 text-xs font-semibold text-white hover:bg-[#3B57E8] disabled:opacity-50"
              >
                <Power className="h-3.5 w-3.5" />
                唤醒本地示例进程
              </button>
              <button
                onClick={() => void handleReapBuiltin("local-echo-mcp")}
                disabled={busyId !== null}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <PowerOff className="h-3.5 w-3.5" />
                回收休眠
              </button>
            </div>
          </div>

          {!packs ? (
            <div className="ds-card rounded-2xl p-8 text-center text-sm text-slate-400">
              正在加载内置工具库与进程状态…
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {filteredPacks.map((pack) => (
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
                      <div className="font-mono text-lg font-bold text-[#4D6BFE]">
                        {pack.toolCount}
                      </div>
                      <div className="text-[10px] text-slate-500">已索引工具</div>
                    </div>
                  </div>

                  <div className="mt-4 space-y-2">
                    {pack.servers.map((srv) => {
                      const isReal = srv.source === "real";
                      const isReady = srv.state === "ready";
                      const isExpanded = expandedBuiltinServer === srv.id;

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
                            onClick={() => void toggleExpandBuiltin(srv)}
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
                                {isReady
                                  ? srv.pid
                                    ? `READY (PID ${srv.pid})`
                                    : "ACTIVE"
                                  : "DORMANT (0MB)"}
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
                                {(builtinServerTools[srv.id] ?? []).map((t) => (
                                  <div
                                    key={t.toolId}
                                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-[11px]"
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-mono font-semibold text-[#4D6BFE]">
                                        {t.toolId}
                                      </span>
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
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* ADD / EDIT CUSTOM MCP SERVER MODAL (stdio & http, Bearer & OAuth) */}
      {/* ================================================================= */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm">
          <div className="ds-card relative flex max-h-[90vh] w-full max-w-2xl flex-col rounded-2xl shadow-2xl">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {editingServer ? `编辑托管服务：${editingServer.name}` : "添加自定义 MCP 服务"}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  仅对当前登录账户可见，支持 stdio 子进程与 HTTP/SSE 端点及 Bearer / OAuth 2.0 鉴权
                </p>
              </div>
              <button
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto px-6 py-4">
              {!editingServer && (
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex rounded-xl bg-slate-100 p-1 text-xs font-medium">
                    <button
                      type="button"
                      onClick={() => setModalTab("form")}
                      className={`rounded-lg px-3 py-1.5 transition ${
                        modalTab === "form"
                          ? "bg-white text-[#4D6BFE] shadow-sm"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      表单配置
                    </button>
                    <button
                      type="button"
                      onClick={() => setModalTab("json")}
                      className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 transition ${
                        modalTab === "json"
                          ? "bg-white text-[#4D6BFE] shadow-sm"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      <Code2 className="h-3.5 w-3.5" />
                      从 MCP JSON 导入
                    </button>
                  </div>

                  {modalTab === "form" && (
                    <div className="flex flex-wrap gap-1.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() =>
                          setForm({
                            ...createEmptyForm("stdio"),
                            name: "本地 Echo 诊断 MCP",
                            slug: "my_echo",
                            description: "本地 stdio 子进程示例",
                            command: "node",
                            argsText: "dist/pool/downstreamEchoServer.js"
                          })
                        }
                        className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-slate-600 hover:border-[#4D6BFE] hover:text-[#4D6BFE]"
                      >
                        填充 stdio 示例
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setForm({
                            ...createEmptyForm("http"),
                            name: "远程 Bearer HTTP MCP",
                            slug: "remote_api",
                            url: "https://example.com/mcp",
                            authType: "bearer"
                          })
                        }
                        className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-slate-600 hover:border-[#4D6BFE] hover:text-[#4D6BFE]"
                      >
                        HTTP + Bearer 模板
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setForm({
                            ...createEmptyForm("http"),
                            name: "OAuth 2.0 远程 MCP",
                            slug: "oauth_mcp",
                            url: "https://mcp.example.com/mcp",
                            authType: "oauth",
                            oauthGrantType: "authorization_code"
                          })
                        }
                        className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-slate-600 hover:border-[#4D6BFE] hover:text-[#4D6BFE]"
                      >
                        HTTP + OAuth 模板
                      </button>
                    </div>
                  )}
                </div>
              )}

              {modalTab === "json" ? (
                <div className="space-y-3">
                  <p className="text-xs text-slate-600">
                    粘贴来自 Cursor / Claude Desktop / Cherry Studio 的标准{" "}
                    <code className="rounded bg-slate-100 px-1 py-0.5 font-mono">mcpServers</code> JSON，自动识别{" "}
                    <code className="font-mono">stdio</code> / <code className="font-mono">http</code> 与{" "}
                    <code className="font-mono">Authorization: Bearer</code> 请求头：
                  </p>
                  <textarea
                    rows={10}
                    value={jsonImportText}
                    onChange={(e) => setJsonImportText(e.target.value)}
                    placeholder={`{\n  "mcpServers": {\n    "my-github": {\n      "url": "https://api.githubcopilot.com/mcp/",\n      "headers": {\n        "Authorization": "Bearer ghp_xxxxx"\n      }\n    }\n  }\n}`}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-800 focus:border-[#4D6BFE] focus:bg-white focus:outline-none"
                  />
                  {formError && (
                    <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                      {formError}
                    </div>
                  )}
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setModalTab("form")}
                      className="rounded-xl border border-slate-200 px-4 py-2 text-xs text-slate-600 hover:bg-slate-50"
                    >
                      返回表单
                    </button>
                    <button
                      type="button"
                      onClick={handleParseJsonImport}
                      className="rounded-xl bg-[#4D6BFE] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3B57E8]"
                    >
                      解析并填入表单
                    </button>
                  </div>
                </div>
              ) : (
                <form id="custom-mcp-form" onSubmit={(e) => void handleSaveServer(e)} className="space-y-5">
                  {/* Basic Info */}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        服务名称 <span className="text-rose-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={64}
                        value={form.name}
                        onChange={(e) => setForm({ ...form, name: e.target.value })}
                        placeholder="例如：我的 GitHub MCP"
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#4D6BFE] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">
                        工具前缀 slug（留空自动生成）
                      </label>
                      <input
                        type="text"
                        disabled={Boolean(editingServer)}
                        value={form.slug}
                        onChange={(e) => setForm({ ...form, slug: e.target.value })}
                        placeholder="例如：my_github（工具将命名为 my_github__xxx）"
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs text-slate-900 focus:border-[#4D6BFE] focus:outline-none disabled:bg-slate-100 disabled:text-slate-500"
                      />
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">归属分类</label>
                      <select
                        value={form.domain}
                        onChange={(e) => setForm({ ...form, domain: e.target.value })}
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 focus:border-[#4D6BFE] focus:outline-none"
                      >
                        {DOMAIN_OPTIONS.map((d) => (
                          <option key={d.value} value={d.value}>
                            {d.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700">简介（辅助语义路由）</label>
                      <input
                        type="text"
                        value={form.description}
                        onChange={(e) => setForm({ ...form, description: e.target.value })}
                        placeholder="简述该 MCP 提供的核心能力"
                        className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-[#4D6BFE] focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Transport Selector */}
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-700">托管传输模式</label>
                    <div className="grid grid-cols-2 gap-2.5">
                      {(
                        [
                          {
                            id: "http",
                            title: "HTTP 远程托管",
                            desc: "Streamable HTTP / Legacy SSE",
                            icon: <Globe className="h-4 w-4" />
                          },
                          {
                            id: "stdio",
                            title: "stdio 子进程托管",
                            desc: "按需懒唤醒 · 闲置自动回收",
                            icon: <Terminal className="h-4 w-4" />
                          }
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={Boolean(editingServer)}
                          onClick={() => setForm({ ...form, transport: opt.id })}
                          className={`flex items-center gap-3 rounded-xl border p-3 text-left transition ${
                            form.transport === opt.id
                              ? "border-[#4D6BFE] bg-[#EEF2FF]/70 text-[#4D6BFE]"
                              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                          } disabled:cursor-not-allowed disabled:opacity-70`}
                        >
                          {opt.icon}
                          <div>
                            <div className="text-xs font-semibold">{opt.title}</div>
                            <div className="text-[11px] opacity-75">{opt.desc}</div>
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Transport Specific Fields */}
                  {form.transport === "stdio" ? (
                    <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                      {/* Quick Local Directory Auto-Detect (Admin only; standard users upload packages to Profile) */}
                      {!editingServer && user.role === "admin" ? (
                        <div className="rounded-lg border border-[#C7D2FE] bg-[#EEF2FF]/60 p-3">
                          <label className="mb-1.5 block text-[11px] font-medium text-slate-700">
                            管理员本地 MCP 文件夹快速识别（自动读取 mcp.json / start-*-mcp.cmd / package.json）
                          </label>
                          <div className="flex gap-2">
                            <input
                              type="text"
                              value={localDirPath}
                              onChange={(e) => setLocalDirPath(e.target.value)}
                              placeholder='直接粘贴目录路径，例如 "C:\Users\fishq\Desktop\REA-MCP"'
                              className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs focus:border-[#4D6BFE] focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => void handleInspectLocalDir()}
                              disabled={inspectingDir}
                              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#4D6BFE] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#3B57E8] disabled:opacity-50"
                            >
                              <Sparkles className="h-3.5 w-3.5" />
                              {inspectingDir ? "识别中…" : "自动识别"}
                            </button>
                          </div>
                        </div>
                      ) : !editingServer ? (
                        <div className="flex items-center justify-between gap-2 rounded-lg border border-[#C7D2FE] bg-[#EEF2FF]/60 px-3 py-2.5 text-[11px] text-slate-700">
                          <span>
                            在 Linux 云端托管自有 stdio MCP，请先上传压缩包或脚本到您的独立 Profile 沙箱，再一键挂载。
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setModalOpen(false);
                              setActiveSubTab("packages");
                            }}
                            className="shrink-0 rounded-lg bg-[#4D6BFE] px-2.5 py-1 font-semibold text-white hover:bg-[#3B57E8]"
                          >
                            去上传包
                          </button>
                        </div>
                      ) : null}

                      <div className="grid gap-3 sm:grid-cols-3">
                        <div className="sm:col-span-1">
                          <label className="mb-1 block text-xs font-medium text-slate-700">
                            启动命令 command <span className="text-rose-500">*</span>
                          </label>
                          <input
                            type="text"
                            required
                            value={form.command}
                            onChange={(e) => setForm({ ...form, command: e.target.value })}
                            placeholder="node / npx / python / uvx"
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs focus:border-[#4D6BFE] focus:outline-none"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="mb-1 block text-xs font-medium text-slate-700">
                            启动参数 args（每行一个参数，或空格/JSON数组）
                          </label>
                          <textarea
                            rows={2}
                            value={form.argsText}
                            onChange={(e) => setForm({ ...form, argsText: e.target.value })}
                            placeholder={"-y\n@modelcontextprotocol/server-filesystem\n/data/workspace"}
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs focus:border-[#4D6BFE] focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-700">
                            工作目录 cwd（可选）
                          </label>
                          <input
                            type="text"
                            value={form.cwd}
                            onChange={(e) => setForm({ ...form, cwd: e.target.value })}
                            placeholder="默认使用网关项目根目录"
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs focus:border-[#4D6BFE] focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-700">
                            闲置休眠回收 TTL（秒）
                          </label>
                          <input
                            type="number"
                            min={10}
                            max={1800}
                            value={form.idleTtlSec}
                            onChange={(e) => setForm({ ...form, idleTtlSec: e.target.value })}
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs focus:border-[#4D6BFE] focus:outline-none"
                          />
                        </div>
                      </div>

                      {/* Env KV Editor */}
                      <div>
                        <div className="mb-1.5 flex items-center justify-between">
                          <span className="text-xs font-medium text-slate-700">
                            环境变量 env（敏感键自动加密保存）
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setForm({ ...form, envRows: [...form.envRows, { key: "", value: "" }] })
                            }
                            className="text-xs font-medium text-[#4D6BFE] hover:underline"
                          >
                            + 添加环境变量
                          </button>
                        </div>
                        <div className="space-y-1.5">
                          {form.envRows.map((row, idx) => (
                            <div key={idx} className="flex gap-2">
                              <input
                                type="text"
                                value={row.key}
                                onChange={(e) => {
                                  const next = [...form.envRows];
                                  next[idx] = { ...row, key: e.target.value };
                                  setForm({ ...form, envRows: next });
                                }}
                                placeholder="ENV_KEY"
                                className="w-2/5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs focus:border-[#4D6BFE] focus:outline-none"
                              />
                              <input
                                type="text"
                                value={row.value}
                                onChange={(e) => {
                                  const next = [...form.envRows];
                                  next[idx] = { ...row, value: e.target.value };
                                  setForm({ ...form, envRows: next });
                                }}
                                placeholder="值"
                                className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs focus:border-[#4D6BFE] focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setForm({
                                    ...form,
                                    envRows: form.envRows.filter((_, i) => i !== idx)
                                  })
                                }
                                className="rounded-lg px-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                      <div className="grid gap-3 sm:grid-cols-3">
                        <div className="sm:col-span-2">
                          <label className="mb-1 block text-xs font-medium text-slate-700">
                            MCP 端点 URL <span className="text-rose-500">*</span>
                          </label>
                          <input
                            type="url"
                            required
                            value={form.url}
                            onChange={(e) => setForm({ ...form, url: e.target.value })}
                            placeholder="https://mcp.example.com/mcp"
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs focus:border-[#4D6BFE] focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-700">HTTP 协议</label>
                          <select
                            value={form.httpProtocol}
                            onChange={(e) =>
                              setForm({ ...form, httpProtocol: e.target.value as CustomHttpProtocol })
                            }
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs focus:border-[#4D6BFE] focus:outline-none"
                          >
                            <option value="streamable-http">Streamable HTTP (推荐)</option>
                            <option value="sse">Legacy SSE</option>
                          </select>
                        </div>
                      </div>

                      {/* Custom Headers Editor */}
                      <div>
                        <div className="mb-1.5 flex items-center justify-between">
                          <span className="text-xs font-medium text-slate-700">
                            额外请求头 Headers（可选，Bearer/OAuth 头由下方鉴权区自动注入）
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setForm({
                                ...form,
                                headerRows: [...form.headerRows, { key: "", value: "" }]
                              })
                            }
                            className="text-xs font-medium text-[#4D6BFE] hover:underline"
                          >
                            + 添加 Header
                          </button>
                        </div>
                        <div className="space-y-1.5">
                          {form.headerRows.map((row, idx) => (
                            <div key={idx} className="flex gap-2">
                              <input
                                type="text"
                                value={row.key}
                                onChange={(e) => {
                                  const next = [...form.headerRows];
                                  next[idx] = { ...row, key: e.target.value };
                                  setForm({ ...form, headerRows: next });
                                }}
                                placeholder="X-Custom-Header"
                                className="w-2/5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs focus:border-[#4D6BFE] focus:outline-none"
                              />
                              <input
                                type="text"
                                value={row.value}
                                onChange={(e) => {
                                  const next = [...form.headerRows];
                                  next[idx] = { ...row, value: e.target.value };
                                  setForm({ ...form, headerRows: next });
                                }}
                                placeholder="值"
                                className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs focus:border-[#4D6BFE] focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setForm({
                                    ...form,
                                    headerRows: form.headerRows.filter((_, i) => i !== idx)
                                  })
                                }
                                className="rounded-lg px-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Authentication Mode Section */}
                  <div className="space-y-3">
                    <label className="block text-xs font-medium text-slate-700">
                      下游服务鉴权方式（支持 Bearer Token 与 OAuth 2.0 / 2.1）
                    </label>
                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          { id: "none", label: "无需鉴权" },
                          { id: "bearer", label: "Bearer Token" },
                          { id: "oauth", label: "OAuth 2.0 / 2.1" }
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setForm({ ...form, authType: opt.id })}
                          className={`rounded-xl border px-3 py-2 text-xs font-medium transition ${
                            form.authType === opt.id
                              ? "border-[#4D6BFE] bg-[#EEF2FF] text-[#4D6BFE]"
                              : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    {/* Bearer Auth Fields */}
                    {form.authType === "bearer" && (
                      <div className="space-y-3 rounded-xl border border-[#C7D2FE] bg-[#EEF2FF]/40 p-4">
                        <div>
                          <label className="mb-1 block text-xs font-medium text-slate-700">
                            Bearer Token {!editingServer && <span className="text-rose-500">*</span>}
                          </label>
                          <input
                            type="password"
                            required={!editingServer || !editingServer.auth.hasBearerToken}
                            value={form.bearerToken}
                            onChange={(e) => setForm({ ...form, bearerToken: e.target.value })}
                            placeholder={
                              editingServer?.auth.hasBearerToken
                                ? `已加密保存 (${editingServer.auth.bearerTokenMasked ?? "••••"})，留空则保持不变`
                                : "输入下游 MCP 的 Bearer Token / API Key"
                            }
                            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs focus:border-[#4D6BFE] focus:outline-none"
                          />
                        </div>
                        <div className="grid gap-2.5 sm:grid-cols-3">
                          <div>
                            <label className="mb-1 block text-[11px] text-slate-600">HTTP Header 名称</label>
                            <input
                              type="text"
                              value={form.bearerHeaderName}
                              onChange={(e) => setForm({ ...form, bearerHeaderName: e.target.value })}
                              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-[11px] text-slate-600">Token 前缀</label>
                            <input
                              type="text"
                              value={form.bearerPrefix}
                              onChange={(e) => setForm({ ...form, bearerPrefix: e.target.value })}
                              placeholder="Bearer"
                              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-[11px] text-slate-600">
                              stdio 注入环境变量名
                            </label>
                            <input
                              type="text"
                              value={form.bearerEnvVar}
                              onChange={(e) => setForm({ ...form, bearerEnvVar: e.target.value })}
                              className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs"
                            />
                          </div>
                        </div>
                      </div>
                    )}

                    {/* OAuth 2.0 / 2.1 Fields (Zero-Config Auto-Discovery + RFC 7591 DCR by default) */}
                    {form.authType === "oauth" && (
                      <div className="space-y-3 rounded-xl border border-[#C7D2FE] bg-[#EEF2FF]/45 p-4">
                        <div className="flex items-start gap-2.5 text-xs text-slate-700">
                          <ExternalLink className="mt-0.5 h-4 w-4 shrink-0 text-[#4D6BFE]" />
                          <div className="leading-relaxed">
                            <div className="font-semibold text-slate-900">
                              一键 OAuth 2.1 认证（输入上方链接即可直接拉起认证页面）
                            </div>
                            <p className="mt-0.5 text-[11px] text-slate-600">
                              无需手动填写 Client ID 或认证地址。点击下方{" "}
                              <strong className="text-[#4D6BFE]">「保存并拉起 OAuth 认证」</strong>{" "}
                              后，网关会自动探测服务端的 <code className="rounded bg-white px-1 font-mono">.well-known</code>{" "}
                              配置、完成动态注册（RFC 7591 DCR）并<strong>立即弹出登录授权窗口</strong>，授权成功后自动同步工具。
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#C7D2FE]/70 pt-2.5">
                          <button
                            type="button"
                            onClick={() => setShowOAuthAdvanced((v) => !v)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#4D6BFE] hover:underline"
                          >
                            {showOAuthAdvanced ? (
                              <ChevronUp className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" />
                            )}
                            {showOAuthAdvanced
                              ? "收起高级 OAuth 参数"
                              : "高级设置（服务商不支持自动注册 / 或需 Client Credentials 时展开）"}
                          </button>

                          {form.transport === "http" && showOAuthAdvanced && (
                            <button
                              type="button"
                              onClick={() => void handleDiscoverOAuth()}
                              disabled={discovering}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#C7D2FE] bg-white px-2.5 py-1 text-[11px] font-medium text-[#4D6BFE] hover:bg-[#EEF2FF] disabled:opacity-50"
                            >
                              <Sparkles className="h-3 w-3" />
                              {discovering ? "探测中…" : "探测 .well-known"}
                            </button>
                          )}
                        </div>

                        {showOAuthAdvanced && (
                          <div className="space-y-3 pt-1">
                            <div className="inline-flex rounded-lg bg-white p-0.5 text-xs ring-1 ring-slate-200">
                              <button
                                type="button"
                                onClick={() => setForm({ ...form, oauthGrantType: "authorization_code" })}
                                className={`rounded-md px-2.5 py-1 font-medium ${
                                  form.oauthGrantType === "authorization_code"
                                    ? "bg-[#4D6BFE] text-white"
                                    : "text-slate-600"
                                }`}
                              >
                                Authorization Code + PKCE (默认)
                              </button>
                              <button
                                type="button"
                                onClick={() => setForm({ ...form, oauthGrantType: "client_credentials" })}
                                className={`rounded-md px-2.5 py-1 font-medium ${
                                  form.oauthGrantType === "client_credentials"
                                    ? "bg-[#4D6BFE] text-white"
                                    : "text-slate-600"
                                }`}
                              >
                                Client Credentials (M2M)
                              </button>
                            </div>

                            {form.oauthGrantType === "authorization_code" && (
                              <div>
                                <label className="mb-1 block text-xs font-medium text-slate-700">
                                  Authorization URL（留空则自动发现）
                                </label>
                                <input
                                  type="url"
                                  value={form.oauthAuthorizationUrl}
                                  onChange={(e) =>
                                    setForm({ ...form, oauthAuthorizationUrl: e.target.value })
                                  }
                                  placeholder="留空自动从 MCP 端点探测"
                                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs focus:border-[#4D6BFE] focus:outline-none"
                                />
                              </div>
                            )}

                            <div>
                              <label className="mb-1 block text-xs font-medium text-slate-700">
                                Token URL{" "}
                                {form.oauthGrantType === "client_credentials" ? (
                                  <span className="text-rose-500">*</span>
                                ) : (
                                  "（留空则自动发现）"
                                )}
                              </label>
                              <input
                                type="url"
                                required={form.oauthGrantType === "client_credentials"}
                                value={form.oauthTokenUrl}
                                onChange={(e) => setForm({ ...form, oauthTokenUrl: e.target.value })}
                                placeholder={
                                  form.oauthGrantType === "client_credentials"
                                    ? "https://auth.example.com/oauth/token"
                                    : "留空自动从 MCP 端点探测"
                                }
                                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs focus:border-[#4D6BFE] focus:outline-none"
                              />
                            </div>

                            <div className="grid gap-2.5 sm:grid-cols-2">
                              <div>
                                <label className="mb-1 block text-xs font-medium text-slate-700">
                                  Client ID{" "}
                                  {form.oauthGrantType === "client_credentials" ? (
                                    <span className="text-rose-500">*</span>
                                  ) : (
                                    "（留空则自动 DCR 注册）"
                                  )}
                                </label>
                                <input
                                  type="text"
                                  required={form.oauthGrantType === "client_credentials"}
                                  value={form.oauthClientId}
                                  onChange={(e) => setForm({ ...form, oauthClientId: e.target.value })}
                                  placeholder="留空自动动态注册，或手填预申请的 Client ID"
                                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs focus:border-[#4D6BFE] focus:outline-none"
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-xs font-medium text-slate-700">
                                  Client Secret{" "}
                                  {form.oauthGrantType === "client_credentials" &&
                                    !editingServer?.auth.oauth?.hasClientSecret && (
                                      <span className="text-rose-500">*</span>
                                    )}
                                </label>
                                <input
                                  type="password"
                                  required={
                                    form.oauthGrantType === "client_credentials" &&
                                    !editingServer?.auth.oauth?.hasClientSecret
                                  }
                                  value={form.oauthClientSecret}
                                  onChange={(e) => setForm({ ...form, oauthClientSecret: e.target.value })}
                                  placeholder={
                                    editingServer?.auth.oauth?.hasClientSecret
                                      ? "已加密保存，留空保持不变"
                                      : "PKCE 公共客户端可留空"
                                  }
                                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs focus:border-[#4D6BFE] focus:outline-none"
                                />
                              </div>
                            </div>

                            <div className="grid gap-2.5 sm:grid-cols-2">
                              <div>
                                <label className="mb-1 block text-[11px] text-slate-600">
                                  Scope（可选，留空自动选用）
                                </label>
                                <input
                                  type="text"
                                  value={form.oauthScope}
                                  onChange={(e) => setForm({ ...form, oauthScope: e.target.value })}
                                  placeholder="mcp:tools read write"
                                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs"
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-[11px] text-slate-600">
                                  {form.transport === "stdio" ? "stdio 注入环境变量名" : "Audience（可选）"}
                                </label>
                                {form.transport === "stdio" ? (
                                  <input
                                    type="text"
                                    value={form.oauthEnvVar}
                                    onChange={(e) => setForm({ ...form, oauthEnvVar: e.target.value })}
                                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs"
                                  />
                                ) : (
                                  <input
                                    type="text"
                                    value={form.oauthAudience}
                                    onChange={(e) => setForm({ ...form, oauthAudience: e.target.value })}
                                    placeholder="可选目标资源标识"
                                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs"
                                  />
                                )}
                              </div>
                            </div>

                            {form.oauthGrantType === "authorization_code" && (
                              <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-600">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-medium text-slate-700">
                                    回调地址 Redirect URI（手动注册 OAuth App 时需填入白名单）：
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      void navigator.clipboard.writeText(callbackUrl);
                                      setCopiedCallback(true);
                                      setTimeout(() => setCopiedCallback(false), 1600);
                                    }}
                                    className="inline-flex items-center gap-1 font-medium text-[#4D6BFE] hover:underline"
                                  >
                                    {copiedCallback ? (
                                      <Check className="h-3 w-3" />
                                    ) : (
                                      <Copy className="h-3 w-3" />
                                    )}
                                    {copiedCallback ? "已复制" : "复制"}
                                  </button>
                                </div>
                                <div className="mt-1 break-all font-mono text-[#4D6BFE]">{callbackUrl}</div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {!editingServer &&
                    (form.authType !== "oauth" || form.oauthGrantType === "client_credentials") && (
                      <label className="flex items-center gap-2 text-xs text-slate-700">
                        <input
                          type="checkbox"
                          checked={form.autoSync}
                          onChange={(e) => setForm({ ...form, autoSync: e.target.checked })}
                          className="rounded border-slate-300 accent-[#4D6BFE]"
                        />
                        保存后立即握手连接并同步工具列表到我的私有语义索引
                      </label>
                    )}

                  {formError && (
                    <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
                      {formError}
                    </div>
                  )}
                </form>
              )}
            </div>

            {/* Modal Footer */}
            {modalTab === "form" && (
              <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-100 px-6 py-3.5">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  取消
                </button>
                {editingServer &&
                  form.authType === "oauth" &&
                  form.oauthGrantType === "authorization_code" && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={(ev) => void handleSaveServer(ev, true)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#4D6BFE] px-5 py-2 text-xs font-semibold text-white hover:bg-[#3B57E8] disabled:opacity-50"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      {saving ? "连接中…" : "保存并拉起 OAuth 认证"}
                    </button>
                  )}
                <button
                  type="submit"
                  form="custom-mcp-form"
                  disabled={saving}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-5 py-2 text-xs font-semibold disabled:opacity-50 ${
                    editingServer &&
                    form.authType === "oauth" &&
                    form.oauthGrantType === "authorization_code"
                      ? "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                      : "bg-[#4D6BFE] text-white hover:bg-[#3B57E8]"
                  }`}
                >
                  {!editingServer &&
                    form.authType === "oauth" &&
                    form.oauthGrantType === "authorization_code" && (
                      <ExternalLink className="h-3.5 w-3.5" />
                    )}
                  {saving
                    ? "处理中…"
                    : editingServer
                      ? "仅保存更改"
                      : form.authType === "oauth" && form.oauthGrantType === "authorization_code"
                        ? "保存并拉起 OAuth 认证"
                        : "确认添加"}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
