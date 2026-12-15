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
  PowerOff,
  RefreshCw,
  Search,
  Server,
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

interface ParsedJsonMcpCandidate {
  key: string;
  name: string;
  slug: string;
  slugConflict: boolean;
  reservedSlugAdjusted: boolean;
  duplicateWarning: string | null;
  kind: "http" | "stdio" | "invalid";
  skipReason?: string;
  disabledInJson?: boolean;
  form?: ServerFormState;
  selected: boolean;
  importState: "idle" | "importing" | "success" | "warn" | "error";
  importMessage?: string;
}

const RESERVED_BUILTIN_SLUGS = new Set([
  "shop",
  "live",
  "feishu",
  "finance",
  "github",
  "pg",
  "cloud",
  "sentry",
  "mes",
  "iot",
  "vision",
  "farm",
  "agri",
  "culture",
  "ticket",
  "xhs",
  "video",
  "copyright",
  "echo"
]);

function normalizeSlugCandidate(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32);
}

function normalizeUrlForCompare(raw: string): string {
  return raw.trim().replace(/\/+$/, "").toLowerCase();
}

function stripMarkdownCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json|jsonc)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

function extractRawMcpEntries(parsed: unknown): Array<[string, Record<string, unknown>]> {
  if (Array.isArray(parsed)) {
    const out: Array<[string, Record<string, unknown>]> = [];
    parsed.forEach((item, idx) => {
      if (item && typeof item === "object" && !Array.isArray(item)) {
        const obj = item as Record<string, unknown>;
        const name =
          typeof obj.name === "string" && obj.name.trim()
            ? obj.name.trim()
            : typeof obj.id === "string" && obj.id.trim()
              ? obj.id.trim()
              : `mcp_${idx + 1}`;
        out.push([name, obj]);
      }
    });
    return out;
  }

  if (!parsed || typeof parsed !== "object") {
    return [];
  }

  const root = parsed as Record<string, unknown>;

  // Standard mcpServers (Cursor / Claude / Cherry Studio / Antigravity) or VS Code `servers`
  const container =
    root.mcpServers && typeof root.mcpServers === "object" && !Array.isArray(root.mcpServers)
      ? (root.mcpServers as Record<string, unknown>)
      : root.servers && typeof root.servers === "object" && !Array.isArray(root.servers)
        ? (root.servers as Record<string, unknown>)
        : null;

  if (container) {
    return Object.entries(container)
      .filter(([, v]) => v && typeof v === "object" && !Array.isArray(v))
      .map(([k, v]) => [k, v as Record<string, unknown>]);
  }

  // Direct single-server JSON object without outer wrapper
  const directKeys = ["url", "serverUrl", "httpUrl", "endpoint", "baseUrl", "command"];
  if (directKeys.some((k) => typeof root[k] === "string" && String(root[k]).trim().length > 0)) {
    const name =
      typeof root.name === "string" && root.name.trim() ? root.name.trim() : "custom_mcp";
    return [[name, root]];
  }

  // Bare map of { "service-a": { ... }, "service-b": { ... } }
  return Object.entries(root)
    .filter(([, v]) => v && typeof v === "object" && !Array.isArray(v))
    .map(([k, v]) => [k, v as Record<string, unknown>]);
}

function parseMcpJsonCandidates(
  rawText: string,
  existingServers: PublicCustomMcpServer[]
): ParsedJsonMcpCandidate[] {
  const cleaned = stripMarkdownCodeFence(rawText);
  if (!cleaned) {
    throw new Error("请先粘贴 MCP JSON 配置内容");
  }
  const parsed = JSON.parse(cleaned) as unknown;
  const rawEntries = extractRawMcpEntries(parsed);
  if (rawEntries.length === 0) {
    throw new Error(
      "未识别到任何 MCP 服务对象，请粘贴包含 mcpServers（或 servers / url 字段）的标准 JSON"
    );
  }

  const existingBySlug = new Map(existingServers.map((s) => [s.slug.toLowerCase(), s]));
  const existingByUrl = new Map(
    existingServers
      .filter((s) => s.transport === "http" && s.url)
      .map((s) => [normalizeUrlForCompare(s.url!), s])
  );
  const seenSlugsInBatch = new Set<string>();

  return rawEntries.map(([rawKeyName, cfg], index) => {
    const displayName =
      (typeof cfg.name === "string" && cfg.name.trim()) || rawKeyName.trim() || `custom_mcp_${index + 1}`;
    const rawUrlCandidate = [cfg.url, cfg.serverUrl, cfg.httpUrl, cfg.endpoint, cfg.baseUrl].find(
      (v) => typeof v === "string" && v.trim().length > 0
    );

    if (!rawUrlCandidate || typeof rawUrlCandidate !== "string") {
      const isStdio = typeof cfg.command === "string" || Array.isArray(cfg.args);
      return {
        key: `cand_${index}_${rawKeyName}`,
        name: displayName,
        slug: normalizeSlugCandidate(rawKeyName || displayName),
        slugConflict: false,
        reservedSlugAdjusted: false,
        duplicateWarning: null,
        kind: isStdio ? "stdio" : "invalid",
        skipReason: isStdio
          ? "本地 stdio 命令配置（此处仅支持远程 HTTP / SSE；stdio 包请走 Profile 上传托管）"
          : "缺少有效的 url 字段（未检测到远程 HTTP / SSE 端点）",
        selected: false,
        importState: "idle"
      };
    }

    const cleanUrl = stripQuotes(rawUrlCandidate);
    try {
      const parsedUrl = new URL(cleanUrl);
      if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
        throw new Error("仅支持 http:// 或 https:// 协议");
      }
    } catch {
      return {
        key: `cand_${index}_${rawKeyName}`,
        name: displayName,
        slug: normalizeSlugCandidate(rawKeyName || displayName),
        slugConflict: false,
        reservedSlugAdjusted: false,
        duplicateWarning: null,
        kind: "invalid",
        skipReason: `端点 URL 格式无效：${cleanUrl}`,
        selected: false,
        importState: "idle"
      };
    }

    let slug = normalizeSlugCandidate(rawKeyName || displayName);
    let reservedSlugAdjusted = false;
    if (slug && RESERVED_BUILTIN_SLUGS.has(slug)) {
      slug = `my_${slug}`.slice(0, 32);
      reservedSlugAdjusted = true;
    }
    if (slug) {
      let dedup = slug;
      let suffix = 2;
      while (seenSlugsInBatch.has(dedup)) {
        dedup = `${slug.slice(0, 28)}_${suffix}`;
        suffix += 1;
      }
      slug = dedup;
      seenSlugsInBatch.add(slug);
    }

    const next = createEmptyForm("http");
    next.name = displayName.slice(0, 64);
    next.slug = slug;
    next.url = cleanUrl;
    if (typeof cfg.description === "string" && cfg.description.trim()) {
      next.description = cfg.description.trim();
    }
    const rawTransport = String(cfg.transport ?? cfg.type ?? "").toLowerCase();
    if (rawTransport === "sse") {
      next.httpProtocol = "sse";
    }

    const headersSource =
      cfg.headers && typeof cfg.headers === "object" && !Array.isArray(cfg.headers)
        ? (cfg.headers as Record<string, unknown>)
        : cfg.requestInit &&
            typeof cfg.requestInit === "object" &&
            !Array.isArray(cfg.requestInit) &&
            (cfg.requestInit as Record<string, unknown>).headers &&
            typeof (cfg.requestInit as Record<string, unknown>).headers === "object"
          ? ((cfg.requestInit as Record<string, unknown>).headers as Record<string, unknown>)
          : {};

    const remainingHeaders: KvRow[] = [];
    for (const [hk, hv] of Object.entries(headersSource)) {
      const strVal = String(hv ?? "");
      if (hk.toLowerCase() === "authorization" && /^bearer\s+/i.test(strVal)) {
        next.authType = "bearer";
        next.bearerToken = strVal.replace(/^bearer\s+/i, "").trim();
        next.bearerHeaderName = hk;
        next.bearerPrefix = "Bearer";
      } else if (hk.trim()) {
        remainingHeaders.push({ key: hk, value: strVal });
      }
    }
    next.headerRows = remainingHeaders;

    const disabledInJson = cfg.disabled === true || cfg.enabled === false;
    const sameUrlServer = existingByUrl.get(normalizeUrlForCompare(cleanUrl));
    const sameSlugServer = slug ? existingBySlug.get(slug.toLowerCase()) : undefined;
    const duplicateWarning = sameUrlServer
      ? `已挂载同地址服务「${sameUrlServer.name}」`
      : sameSlugServer
        ? `已存在同前缀「${sameSlugServer.slug}」（批量导入将自动生成唯一前缀）`
        : null;

    return {
      key: `cand_${index}_${rawKeyName}`,
      name: next.name,
      slug,
      slugConflict: Boolean(sameSlugServer),
      reservedSlugAdjusted,
      duplicateWarning,
      kind: "http",
      disabledInJson,
      form: next,
      selected: !disabledInJson && !sameUrlServer,
      importState: "idle"
    };
  });
}

function openOAuthLoadingPopup(): Window | null {
  if (typeof window === "undefined") return null;
  const popup = window.open("about:blank", "litemcp_oauth_popup", "width=580,height=720");
  if (popup) {
    try {
      popup.document.write(
        `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>正在连接 OAuth 认证…</title></head>
<body style="font-family:system-ui,sans-serif;background:#151517;color:#f9fafb;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0">
<div style="text-align:center;padding:24px">
<div style="width:36px;height:36px;border:3px solid #353638;border-top-color:#3b82f6;border-radius:50%;margin:0 auto 14px;animation:spin .8s linear infinite"></div>
<div style="font-size:15px;font-weight:600">正在拉起 OAuth 认证页面…</div>
<div style="font-size:12px;color:#adb2b8;margin-top:6px">正在探测 MCP 服务端 OAuth 元数据并完成客户端握手</div>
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

const DEMO_UPLOAD_LOCKED = true;

export const ToolsHubPanel: React.FC<ToolsHubPanelProps> = ({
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
  const [parsedJsonCandidates, setParsedJsonCandidates] = useState<ParsedJsonMcpCandidate[]>([]);
  const [jsonParseDirty, setJsonParseDirty] = useState(false);
  const [jsonBatchAutoSync, setJsonBatchAutoSync] = useState(true);
  const [batchImporting, setBatchImporting] = useState(false);
  const [batchSummary, setBatchSummary] = useState<{
    tone: "success" | "warn" | "error";
    text: string;
  } | null>(null);
  const [formImportHint, setFormImportHint] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [discovering, setDiscovering] = useState(false);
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

  const openCreateModal = () => {
    setEditingServer(null);
    setFormError(null);
    setFormImportHint(null);
    setJsonImportText("");
    setParsedJsonCandidates([]);
    setJsonParseDirty(false);
    setBatchSummary(null);
    setBatchImporting(false);
    setJsonBatchAutoSync(true);
    setModalTab("form");
    setShowOAuthAdvanced(false);
    setForm(createEmptyForm("http"));
    setModalOpen(true);
  };

  const openEditModal = (srv: PublicCustomMcpServer) => {
    setEditingServer(srv);
    setFormError(null);
    setFormImportHint(null);
    setParsedJsonCandidates([]);
    setBatchSummary(null);
    setModalTab("form");
    setForm(formFromExisting(srv));
    setShowOAuthAdvanced(
      srv.auth.type === "oauth" &&
        (srv.auth.oauth?.grantType === "client_credentials" ||
          Boolean(srv.auth.oauth?.authorizationUrl || srv.auth.oauth?.clientId))
    );
    setModalOpen(true);
  };

  const handleFillCandidateToForm = (candidate: ParsedJsonMcpCandidate, totalCount: number) => {
    if (!candidate.form) return;
    setFormError(null);
    setForm({ ...candidate.form });
    setFormImportHint(
      totalCount > 1
        ? `已将「${candidate.name}」填入表单（共检测到 ${totalCount} 个服务；可切换回「从 MCP JSON 导入」继续选择或批量导入其余服务）。`
        : `已从 MCP JSON 解析服务「${candidate.name}」，核对配置后点击下方「确认添加」即可。`
    );
    setModalTab("form");
  };

  const handleParseJsonImport = () => {
    setFormError(null);
    setBatchSummary(null);
    try {
      const candidates = parseMcpJsonCandidates(jsonImportText, customServers);
      setJsonParseDirty(false);

      const validHttp = candidates.filter((c) => c.kind === "http");
      if (candidates.length === 1 && validHttp.length === 1) {
        setParsedJsonCandidates(candidates);
        handleFillCandidateToForm(validHttp[0], 1);
        return;
      }

      if (candidates.length === 1 && validHttp.length === 0) {
        setParsedJsonCandidates([]);
        throw new Error(candidates[0].skipReason || "未找到有效的远程 HTTP MCP 对象");
      }

      // Multiple services detected (or mixed HTTP + skipped stdio/invalid): show interactive review & batch import list
      setParsedJsonCandidates(candidates);
      if (validHttp.length === 0) {
        setFormError(
          `共解析到 ${candidates.length} 个配置项，但均不是可导入的远程 HTTP / SSE MCP，请查看下方逐项原因。`
        );
      }
    } catch (err) {
      setParsedJsonCandidates([]);
      setFormError(`JSON 解析失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleToggleCandidate = (key: string) => {
    setParsedJsonCandidates((prev) =>
      prev.map((c) => (c.key === key && c.kind === "http" ? { ...c, selected: !c.selected } : c))
    );
  };

  const handleToggleAllCandidates = (selectAll: boolean) => {
    setParsedJsonCandidates((prev) =>
      prev.map((c) =>
        c.kind === "http" && c.importState !== "success" ? { ...c, selected: selectAll } : c
      )
    );
  };

  const handleBatchImportSelected = async () => {
    const targets = parsedJsonCandidates.filter(
      (c) => c.kind === "http" && c.selected && c.form && c.importState !== "success"
    );
    if (targets.length === 0) {
      setFormError("请至少勾选 1 个待导入的远程 HTTP MCP 服务");
      return;
    }

    setFormError(null);
    setBatchSummary(null);
    setBatchImporting(true);

    let okCount = 0;
    let warnCount = 0;
    let errCount = 0;
    let totalToolsSynced = 0;
    const importedNames: string[] = [];

    for (const item of targets) {
      const f = item.form!;
      setParsedJsonCandidates((prev) =>
        prev.map((c) =>
          c.key === item.key ? { ...c, importState: "importing", importMessage: "正在创建并连接…" } : c
        )
      );

      try {
        const authPayload =
          f.authType === "bearer"
            ? {
                type: "bearer" as const,
                bearerToken: f.bearerToken.trim() || undefined,
                bearerHeaderName: f.bearerHeaderName.trim() || "Authorization",
                bearerPrefix: f.bearerPrefix.trim(),
                bearerEnvVar: f.bearerEnvVar.trim() || "MCP_BEARER_TOKEN"
              }
            : { type: "none" as const };

        const payload: Record<string, unknown> = {
          name: f.name.trim(),
          // Let backend auto-suffix when slug collides with an existing server
          slug: item.slugConflict ? undefined : f.slug.trim() || undefined,
          description: f.description.trim() || undefined,
          domain: f.domain,
          transport: "http",
          idleTtlMs: 300_000,
          url: f.url.trim(),
          httpProtocol: f.httpProtocol,
          headers: rowsToRecord(f.headerRows) ?? {},
          auth: authPayload,
          autoSync: jsonBatchAutoSync,
          autoAuthorize: false
        };

        const res = await apiFetch<{
          ok: boolean;
          server: PublicCustomMcpServer;
          syncOk: boolean;
          syncError: string | null;
          requiresProUpgrade?: boolean;
          quotaError?: string | null;
          oauthDetected?: boolean;
        }>("/api/servers", {
          method: "POST",
          body: JSON.stringify(payload)
        });

        importedNames.push(res.server.name);

        if (res.requiresProUpgrade) {
          warnCount += 1;
          setParsedJsonCandidates((prev) =>
            prev.map((c) =>
              c.key === item.key
                ? {
                    ...c,
                    selected: false,
                    importState: "warn",
                    importMessage: res.quotaError || "已创建，但超出基础版 50 工具上限，请升级专业版"
                  }
                : c
            )
          );
        } else if (res.oauthDetected) {
          warnCount += 1;
          setParsedJsonCandidates((prev) =>
            prev.map((c) =>
              c.key === item.key
                ? {
                    ...c,
                    selected: false,
                    importState: "warn",
                    importMessage: "已创建，服务端要求 OAuth 2.1 认证（请到列表点编辑发起授权）"
                  }
                : c
            )
          );
        } else if (jsonBatchAutoSync && !res.syncOk) {
          warnCount += 1;
          setParsedJsonCandidates((prev) =>
            prev.map((c) =>
              c.key === item.key
                ? {
                    ...c,
                    selected: false,
                    importState: "warn",
                    importMessage: `已创建，但连接同步失败：${res.syncError || "无法连通该端点"}`
                  }
                : c
            )
          );
        } else {
          okCount += 1;
          totalToolsSynced += res.server.toolCount || 0;
          setParsedJsonCandidates((prev) =>
            prev.map((c) =>
              c.key === item.key
                ? {
                    ...c,
                    selected: false,
                    importState: "success",
                    importMessage: jsonBatchAutoSync
                      ? `已导入并同步 ${res.server.toolCount} 个工具`
                      : "已导入（待手动同步工具）"
                  }
                : c
            )
          );
        }
      } catch (err) {
        errCount += 1;
        const msg = err instanceof Error ? err.message : String(err);
        setParsedJsonCandidates((prev) =>
          prev.map((c) =>
            c.key === item.key
              ? { ...c, importState: "error", importMessage: `导入失败：${msg}` }
              : c
          )
        );
      }
    }

    setBatchImporting(false);
    await loadCustomServers();
    onRefresh();

    if (errCount === 0 && warnCount === 0 && okCount > 0) {
      setNotice({
        type: "success",
        text: `已批量导入 ${okCount} 个 HTTP MCP 服务（${importedNames.join("、")}）${
          jsonBatchAutoSync ? `，共同步 ${totalToolsSynced} 个工具！` : "。"
        }`
      });
      setActiveSubTab("custom");
      setModalOpen(false);
    } else if (okCount > 0 || warnCount > 0) {
      setBatchSummary({
        tone: errCount > 0 ? "warn" : "warn",
        text: `批量处理完成：完全成功 ${okCount} 个${
          warnCount > 0 ? `，已创建但需关注 ${warnCount} 个` : ""
        }${errCount > 0 ? `，失败 ${errCount} 个` : ""}。请查看下方逐项状态。`
      });
      setActiveSubTab("custom");
    } else {
      setBatchSummary({
        tone: "error",
        text: `本次批量导入全部失败（${errCount} 个），请根据下方错误原因修正配置或点击「填入表单」逐个调整。`
      });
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
      {/* Page Header — DeepSeek H1 + Only Two Creation Buttons: Upload Package & Add HTTP MCP */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="mb-2 text-[24px] font-semibold leading-[32px] tracking-tight text-[#f9fafb]">
            我的 Profile 与 MCP 托管
          </h1>
          <p className="text-[14px] leading-[22px] text-[#adb2b8]">
            每个账号拥有独立的隔离 Profile 空间，支持上传自有 MCP 包（.zip / .tar.gz / .js / .py）一键托管，或接入远程 HTTP / OAuth 2.1 服务。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={() => setActiveSubTab("packages")}
            className="ds-btn-outlined"
          >
            <Upload className="h-4 w-4" />
            <span>上传 MCP 包</span>
            {DEMO_UPLOAD_LOCKED && (
              <span className="rounded-[5px] bg-[#27241f] px-1.5 py-[1px] text-[11px] font-medium text-[#f7ad31]">
                仅演示
              </span>
            )}
          </button>
          <button onClick={() => openCreateModal()} className="ds-btn-primary">
            <Globe className="h-4 w-4" />
            添加 HTTP MCP
          </button>
        </div>
      </div>

      {/* Per-User Isolated Profile Status Strip */}
      {profile && (
        <div className="ds-card px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="ds-tag-info inline-flex items-center gap-1.5 rounded-[6px] px-2.5 py-1 font-medium">
                <ShieldCheck className="h-3.5 w-3.5" />
                Profile: {profile.profileId}
              </span>
              <span className="ds-tag-success inline-flex items-center gap-1 rounded-[6px] px-2.5 py-1 text-[11px] font-medium">
                {profile.isolationLevel === "linux_bwrap_namespace"
                  ? "Linux Namespace (bwrap) 强隔离"
                  : "Profile 沙箱隔离"}
              </span>
              <span className="inline-flex items-center gap-1.5 text-[#cfd3d6]">
                <Crown className="h-3.5 w-3.5 text-[#f59e0b]" />
                工具数：{profile.toolQuota.mountedToolsCount} /{" "}
                {profile.toolQuota.maxMountedTools ?? "不限"}
                {profile.toolQuota.planId === "starter" && (
                  <button
                    onClick={() => onNavigateBilling?.()}
                    className="ml-1 font-sans text-[11px] font-medium text-[#679efe] underline underline-offset-2 hover:opacity-85"
                  >
                    升级专业版
                  </button>
                )}
              </span>
              <span className="inline-flex items-center gap-1.5 text-[#adb2b8]">
                <HardDrive className="h-3.5 w-3.5 text-[#81858c]" />
                空间：{(profile.storage.usedBytes / (1024 * 1024)).toFixed(1)} /{" "}
                {Math.round(profile.storage.quotaBytes / (1024 * 1024))} MB（
                {profile.storage.packageCount} 包）
              </span>
            </div>

            <label className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-[#232324] px-3.5 py-1.5 text-xs text-[#cfd3d6]">
              <input
                type="checkbox"
                checked={profile.settings.includeBuiltinTools}
                disabled={busyId === "profile-settings"}
                onChange={() => void handleToggleIncludeBuiltin()}
                className="accent-[#3b82f6]"
              />
              <span>路由时混入内置演示工具</span>
            </label>
          </div>
        </div>
      )}

      {/* Sub-Navigation Tabs — enlarged segmented tabs with highlighted Built-in Demo Library */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap items-center gap-1.5 rounded-[14px] bg-[#232324] p-1.5 ring-1 ring-white/[0.06]">
          <button
            onClick={() => setActiveSubTab("custom")}
            className={`inline-flex items-center gap-2 rounded-[10px] px-4 py-2.5 text-[14px] font-medium transition-all ${
              activeSubTab === "custom"
                ? "bg-[#353638] text-[#f9fafb] shadow-sm"
                : "text-[#adb2b8] hover:bg-white/[0.06] hover:text-[#f9fafb]"
            }`}
          >
            <Lock className="h-4 w-4" />
            <span>已挂载 MCP</span>
            <span className="rounded-full bg-white/[0.1] px-2 py-0.5 text-[12px] tabular-nums text-[#cfd3d6]">
              {customServers.length}
            </span>
          </button>
          <button
            onClick={() => setActiveSubTab("packages")}
            className={`inline-flex items-center gap-2 rounded-[10px] px-4 py-2.5 text-[14px] font-medium transition-all ${
              activeSubTab === "packages"
                ? "bg-[#353638] text-[#f9fafb] shadow-sm"
                : "text-[#adb2b8] hover:bg-white/[0.06] hover:text-[#f9fafb]"
            }`}
          >
            <FolderArchive className="h-4 w-4" />
            <span>上传 MCP 包到 Profile</span>
            {DEMO_UPLOAD_LOCKED ? (
              <span className="rounded-[5px] bg-[#27241f] px-1.5 py-[1px] text-[11px] font-medium text-[#f7ad31]">
                仅演示
              </span>
            ) : (
              <span className="rounded-full bg-white/[0.1] px-2 py-0.5 text-[12px] tabular-nums text-[#cfd3d6]">
                {profile?.packages.length ?? 0}
              </span>
            )}
          </button>
          <button
            onClick={() => setActiveSubTab("builtin")}
            className={`inline-flex items-center gap-2 rounded-[10px] px-4 py-2.5 text-[14px] font-medium transition-all ${
              activeSubTab === "builtin"
                ? "bg-[#1d4ed8] text-[#ffffff] shadow-sm ring-1 ring-[#60b3fe]/60"
                : "bg-[#34415b]/55 text-[#93c5fd] ring-1 ring-[#679efe]/35 hover:bg-[#34415b]/85 hover:text-[#dbeafe]"
            }`}
          >
            <Sparkles className="h-4 w-4 shrink-0 text-[#60b3fe]" />
            <span>内置演示库</span>
            <span
              className={`rounded-full px-2 py-0.5 text-[12px] font-semibold tabular-nums ${
                activeSubTab === "builtin"
                  ? "bg-white/20 text-white"
                  : "bg-[#0c70f3]/30 text-[#bfdbfe]"
              }`}
            >
              {packs?.totalTools ?? 0}
            </span>
            <span
              className={`rounded-[5px] px-1.5 py-[1px] text-[11px] font-semibold ${
                activeSubTab === "builtin"
                  ? "bg-white/20 text-white"
                  : "bg-[#f59e0b]/20 text-[#f7ad31]"
              }`}
            >
              免配置
            </span>
          </button>
        </div>

        {(activeSubTab === "custom" || activeSubTab === "packages") && (
          <div className="flex items-center gap-3 text-xs text-[#adb2b8]">
            <span>
              已启用私有工具：
              <strong className="text-[#f9fafb]">{totalCustomTools}</strong> 个
            </span>
            <button
              onClick={() => void loadCustomServers()}
              disabled={loadingCustom}
              className="ds-btn-outlined !h-8 !px-3 !text-xs"
            >
              <RefreshCw className={`h-3 w-3 ${loadingCustom ? "animate-spin" : ""}`} />
              刷新
            </button>
          </div>
        )}
      </div>

      {notice && (
        <div
          className={`flex items-start justify-between gap-3 rounded-xl px-4 py-3 text-xs ${
            notice.type === "error"
              ? "ds-tag-error"
              : notice.type === "success"
                ? "ds-tag-success"
                : "ds-tag-info"
          }`}
        >
          <div className="flex items-start gap-2">
            {notice.type === "error" ? (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            ) : notice.type === "success" ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <div className="flex flex-wrap items-center gap-2.5 leading-relaxed">
              <span>{notice.text}</span>
              {notice.actionUrl && (
                <a
                  href={notice.actionUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ds-btn-primary !h-7 !px-3 !text-[11px]"
                >
                  <ExternalLink className="h-3 w-3" />
                  {notice.actionLabel || "前往 OAuth 认证"}
                </a>
              )}
              {notice.upgradeOAuthServer && (
                <button
                  onClick={() => void handleOAuthStart(notice.upgradeOAuthServer!)}
                  className="ds-btn-primary !h-7 !px-3 !text-[11px]"
                >
                  <ExternalLink className="h-3 w-3" />
                  立即拉起 OAuth 登录认证
                </button>
              )}
              {notice.requiresProUpgrade && onNavigateBilling && (
                <button
                  onClick={onNavigateBilling}
                  className="ds-btn-primary !h-7 !px-3 !text-[11px]"
                >
                  <Crown className="h-3 w-3" />
                  去升级专业版（¥16.6/月）
                </button>
              )}
            </div>
          </div>
          <button onClick={() => setNotice(null)} className="shrink-0 opacity-70 hover:opacity-100">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 1: User-Isolated Custom MCP Server Hosting                    */}
      {/* ================================================================= */}
      {activeSubTab === "custom" && (
        <div className="space-y-4">
          {/* Subtle Dark Security & Tenant Isolation Notice */}
          <div className="flex items-start gap-3 rounded-2xl bg-[#232324] px-4 py-3.5 text-xs text-[#adb2b8] ring-1 ring-white/[0.06]">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#679efe]" />
            <div className="leading-relaxed">
              <strong className="text-[#f9fafb]">严格多租户隔离托管：</strong>
              您上传到独立 Profile 沙箱的 MCP 包与接入的远程{" "}
              <code className="ds-inline-code">HTTP / SSE</code> MCP 服务均仅归属当前账号，
              Bearer 密钥与 OAuth 令牌采用 AES-256-GCM 加密保存。同步后的工具会自动热写入您的专属语义路由索引，
              通过 <code className="ds-inline-code">/mcp</code> 携带您的 API Key 即可搜索并调用，其他成员完全不可见。
            </div>
          </div>

          {customServers.length === 0 ? (
            <div className="ds-card p-10 text-center">
              <div className="ds-tag-info mx-auto flex h-12 w-12 items-center justify-center rounded-2xl">
                <Plus className="h-6 w-6" />
              </div>
              <h3 className="mt-4 text-base font-semibold text-[#f9fafb]">
                尚未托管任何私有 MCP 服务
              </h3>
              <p className="mx-auto mt-1.5 max-w-lg text-xs leading-relaxed text-[#adb2b8]">
                可上传自有 MCP 压缩包或脚本到您的独立 Profile 沙箱一键托管，或直接接入远程{" "}
                <code className="ds-inline-code">Streamable HTTP / SSE</code> 端点（原生支持{" "}
                <strong className="text-[#f9fafb]">Bearer Token</strong> 与{" "}
                <strong className="text-[#f9fafb]">OAuth 2.0 / 2.1</strong> 鉴权）。
              </p>
              <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  onClick={() => setActiveSubTab("packages")}
                  className="ds-btn-outlined"
                >
                  <Upload className="h-3.5 w-3.5" />
                  上传 MCP 包
                </button>
                <button onClick={() => openCreateModal()} className="ds-btn-primary">
                  <Globe className="h-3.5 w-3.5" />
                  添加 HTTP MCP
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {customServers.map((srv) => {
                const isExpanded = expandedCustomServer === srv.id;
                const isReady = srv.runtimeState === "ready";
                const oaStatus = srv.auth.oauth?.status;

                return (
                  <div
                    key={srv.id}
                    className={`ds-card p-5 transition ${!srv.enabled ? "opacity-65" : ""}`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="ds-tag-info flex h-7 w-7 shrink-0 items-center justify-center rounded-lg">
                            {srv.transport === "stdio" ? (
                              <Terminal className="h-4 w-4" />
                            ) : (
                              <Globe className="h-4 w-4" />
                            )}
                          </span>
                          <h3 className="text-[15px] font-semibold text-[#f9fafb]">{srv.name}</h3>
                          <span className="rounded-md bg-[#232324] px-2 py-0.5 text-[11px] text-[#cfd3d6]">
                            {srv.slug}__*
                          </span>
                          {srv.packageId && (
                            <span className="ds-tag-info inline-flex items-center gap-1 rounded-[4px] px-2 py-0.5 text-[10px] font-medium">
                              <Package className="h-2.5 w-2.5" />
                              Profile 包托管
                            </span>
                          )}
                          <span className="ds-tag-neutral rounded-[4px] px-2 py-0.5 text-[10px] font-medium uppercase">
                            {srv.transport === "stdio"
                              ? "STDIO"
                              : srv.httpProtocol === "sse"
                                ? "HTTP · SSE"
                                : "HTTP · Streamable"}
                          </span>

                          {/* Auth Badge */}
                          {srv.auth.type === "none" && (
                            <span className="ds-tag-neutral rounded-[4px] px-2 py-0.5 text-[10px]">
                              无需鉴权
                            </span>
                          )}
                          {srv.auth.type === "bearer" && (
                            <span className="ds-tag-info inline-flex items-center gap-1 rounded-[4px] px-2 py-0.5 text-[10px] font-medium">
                              <KeyRound className="h-3 w-3" />
                              Bearer {srv.auth.bearerTokenMasked ? `(${srv.auth.bearerTokenMasked})` : ""}
                            </span>
                          )}
                          {srv.auth.type === "oauth" && (
                            <span
                              className={`inline-flex items-center gap-1 rounded-[4px] px-2 py-0.5 text-[10px] font-medium ${
                                oaStatus === "connected"
                                  ? "ds-tag-success"
                                  : oaStatus === "expired"
                                    ? "ds-tag-warn"
                                    : "ds-tag-info"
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
                            className={`inline-flex items-center gap-1.5 rounded-[4px] px-2 py-0.5 text-[10px] font-medium ${
                              isReady
                                ? "ds-tag-success"
                                : srv.runtimeState === "error"
                                  ? "ds-tag-error"
                                  : "ds-tag-neutral"
                            }`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                isReady
                                  ? "animate-pulse bg-[#22c55e]"
                                  : srv.runtimeState === "error"
                                    ? "bg-[#f25a5a]"
                                    : "bg-[#81858c]"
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
                            <span className="ds-tag-warn rounded-[4px] px-2 py-0.5 text-[10px] font-medium">
                              已停用
                            </span>
                          )}
                        </div>

                        <p className="mt-1.5 text-xs text-[#adb2b8]">{srv.description}</p>

                        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#81858c]">
                          <span className="max-w-md truncate text-[#cfd3d6]">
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
                          <div className="ds-tag-error mt-2.5 rounded-lg px-3 py-1.5 text-[11px]">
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
                              className="ds-btn-primary !h-8 !px-3 !text-xs"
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
                                  className="ds-btn-ghost"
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
                                className="ds-btn-ghost !px-2 text-[#adb2b8] hover:!text-[#f25a5a]"
                              >
                                <Unlink className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </>
                        )}

                        <button
                          onClick={() => void handleSyncCustomServer(srv)}
                          disabled={busyId !== null}
                          className="ds-btn-ghost text-[#679efe]"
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
                            className="ds-btn-ghost"
                          >
                            <PowerOff className="h-3.5 w-3.5" />
                            休眠
                          </button>
                        )}

                        <button
                          onClick={() => void handleToggleEnabled(srv)}
                          disabled={busyId !== null}
                          className="ds-btn-ghost"
                        >
                          {srv.enabled ? "停用" : "启用"}
                        </button>

                        <button
                          onClick={() => openEditModal(srv)}
                          title="编辑配置"
                          className="ds-btn-ghost !px-2 text-[#cfd3d6]"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>

                        <button
                          onClick={() => void handleDeleteCustomServer(srv)}
                          disabled={busyId !== null}
                          title="删除服务"
                          className="ds-btn-ghost !px-2 text-[#cfd3d6] hover:!border-[#f25a5a]/40 hover:!bg-[#f25a5a]/15 hover:!text-[#f25a5a]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>

                        <button
                          onClick={() =>
                            setExpandedCustomServer((prev) => (prev === srv.id ? null : srv.id))
                          }
                          className="inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs text-[#cfd3d6] transition-colors hover:bg-white/[0.08] hover:text-[#f9fafb]"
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
                      <div className="mt-4 border-t border-white/[0.08] pt-4">
                        {srv.tools.length === 0 ? (
                          <div className="rounded-xl border border-dashed border-white/[0.12] bg-[#232324] p-4 text-center text-xs text-[#81858c]">
                            尚未发现工具，请先确认鉴权状态后点击「同步工具」。
                          </div>
                        ) : (
                          <div className="space-y-2.5">
                            {srv.tools.length > 10 && (
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="relative max-w-xs flex-1">
                                  <Search className="pointer-events-none absolute left-3 top-2 h-3.5 w-3.5 text-[#81858c]" />
                                  <input
                                    type="text"
                                    value={customToolSearch}
                                    onChange={(e) => setCustomToolSearch(e.target.value)}
                                    placeholder={`在 ${srv.tools.length} 个工具中搜索…`}
                                    className="ds-input py-1.5 pl-8 pr-3 text-xs"
                                  />
                                </div>
                                <span className="text-[11px] text-[#81858c]">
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
                                      className="rounded-xl bg-[#232324] p-3 text-xs ring-1 ring-white/[0.06]"
                                    >
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="min-w-0 flex-1">
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="font-semibold text-[#679efe]">
                                              {tool.toolId}
                                            </span>
                                            {tool.requiredParams && tool.requiredParams.length > 0 && (
                                              <span className="rounded bg-[#2c2c2e] px-1.5 py-0.5 text-[10px] text-[#adb2b8]">
                                                req: {tool.requiredParams.join(", ")}
                                              </span>
                                            )}
                                          </div>
                                          <p className="mt-0.5 line-clamp-2 text-[11px] text-[#adb2b8]">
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
                                          className="ds-btn-ghost !h-7 shrink-0 !px-2.5 !text-[11px]"
                                        >
                                          <Play className="h-3 w-3" />
                                          {isTestingThis ? "收起试调" : "在线试调"}
                                        </button>
                                      </div>

                                      {isTestingThis && (
                                        <div className="mt-3 space-y-2 border-t border-white/[0.08] pt-3">
                                          <div className="flex flex-col gap-2 sm:flex-row">
                                            <textarea
                                              rows={2}
                                              value={testArgsJson}
                                              onChange={(e) => setTestArgsJson(e.target.value)}
                                              placeholder='输入工具 JSON 参数，例如 {"message": "hello"}'
                                              className="ds-input flex-1 !bg-[#1b1b1c] p-2 text-[11px]"
                                            />
                                            <button
                                              onClick={() => void handleRunCustomToolTest(tool.toolId)}
                                              disabled={testingBusy}
                                              className="ds-btn-primary !h-9 self-start !px-4 !text-xs"
                                            >
                                              {testingBusy ? "执行中…" : "发送调用"}
                                            </button>
                                          </div>
                                          {testOutput && (
                                            <pre className="ds-code-block max-h-48 overflow-auto p-3 text-[12.5px] leading-relaxed text-[#4ed17e]">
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
      {/* TAB 1B: Upload MCP Package into Isolated User Profile (Demo Lock) */}
      {/* ================================================================= */}
      {activeSubTab === "packages" && (
        <div className="space-y-4">
          {DEMO_UPLOAD_LOCKED && (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-[#27241f] px-5 py-4 ring-1 ring-[#f7ad31]/30">
              <div className="flex items-start gap-3">
                <Lock className="mt-0.5 h-5 w-5 shrink-0 text-[#f7ad31]" />
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[14px] font-semibold text-[#f9fafb]">
                      本地 MCP 包上传入口已封禁（仅作演示）
                    </span>
                    <span className="ds-tag-warn rounded-[5px] px-2 py-0.5 text-[11px] font-medium">
                      公网演示保护
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-[#cfd3d6]">
                    当前处于项目演示与评审阶段，为保障演示主机环境安全，暂不开放任意本地代码包上传与子进程运行；下方界面仅展示个人独立
                    Profile 沙箱托管能力。如需立即体验真实托管、OAuth 2.1 认证与语义路由，请直接使用{" "}
                    <strong className="text-[#f9fafb]">HTTP MCP 托管</strong>（完全正常可用）。
                  </p>
                </div>
              </div>
              <button
                onClick={() => openCreateModal()}
                className="ds-btn-primary shrink-0"
              >
                <Globe className="h-4 w-4" />
                改用添加 HTTP MCP
              </button>
            </div>
          )}

          {/* Drag-and-Drop Package Uploader */}
          <div
            onDragOver={(e) => {
              if (DEMO_UPLOAD_LOCKED) return;
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => {
              if (DEMO_UPLOAD_LOCKED) return;
              setDragOver(false);
            }}
            onDrop={(e) => {
              if (DEMO_UPLOAD_LOCKED) return;
              e.preventDefault();
              setDragOver(false);
              const f = e.dataTransfer.files?.[0];
              if (f) void handleUploadPackageFile(f);
            }}
            className={`rounded-2xl border-2 border-dashed p-8 text-center transition ${
              DEMO_UPLOAD_LOCKED
                ? "cursor-not-allowed border-white/[0.1] bg-[#232324]/70 opacity-75"
                : dragOver
                  ? "border-[#679efe] bg-[#34415b]/40"
                  : "border-white/[0.14] bg-[#232324] hover:border-white/[0.28]"
            }`}
          >
            <div
              className={`mx-auto flex h-12 w-12 items-center justify-center rounded-2xl ${
                DEMO_UPLOAD_LOCKED ? "ds-tag-warn" : "ds-tag-info"
              }`}
            >
              {DEMO_UPLOAD_LOCKED ? <Lock className="h-6 w-6" /> : <Upload className="h-6 w-6" />}
            </div>
            <h3 className="mt-3 text-base font-semibold text-[#f9fafb]">
              {DEMO_UPLOAD_LOCKED
                ? "上传 MCP 服务包到独立 Profile 沙箱（仅作演示）"
                : "上传您的 MCP 服务包到独立 Profile 沙箱"}
            </h3>
            <p className="mx-auto mt-1.5 max-w-xl text-xs leading-relaxed text-[#adb2b8]">
              正式版支持 <code className="ds-inline-code">.zip</code>、
              <code className="ds-inline-code">.tar.gz / .tgz</code> 压缩包（含 Node.js / Python MCP 项目）或单文件{" "}
              <code className="ds-inline-code">.js / .mjs / .py</code> 脚本（流式直写磁盘，单包最大{" "}
              <strong className="text-[#f9fafb]">300 MB</strong>），并自动隔离目录与环境变量。
            </p>
            <div className="mt-5 flex justify-center">
              {DEMO_UPLOAD_LOCKED ? (
                <button
                  type="button"
                  disabled
                  className="inline-flex h-[38px] cursor-not-allowed items-center gap-2 rounded-full bg-[#353638] px-5 text-[13.5px] font-medium text-[#81858c]"
                >
                  <Lock className="h-4 w-4" />
                  演示阶段已锁定上传 · 仅作展示
                </button>
              ) : (
                <label className="ds-btn-primary cursor-pointer !px-5">
                  <Upload className="h-4 w-4" />
                  {uploadingPkg
                    ? `正在流式上传并安全解压 ${uploadingLabel}…`
                    : "选择文件上传（或拖拽到此处）"}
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
              )}
            </div>
          </div>

          {/* Inline Mount Configuration Drawer for Selected Package */}
          {mountingPkg && (
            <form
              onSubmit={(e) => void handleConfirmMountPackage(e)}
              className="ds-modal space-y-4 p-6"
            >
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-[#f9fafb]">
                    挂载 Profile 包：{mountingPkg.originalFileName}
                  </h3>
                  <p className="mt-0.5 text-[11px] text-[#adb2b8]">
                    包 ID：<span className="text-[#cfd3d6]">{mountingPkg.id}</span> ·
                    沙箱根目录自动绑定，无需填写宿主机绝对路径
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setMountingPkg(null)}
                  className="rounded-lg p-1.5 text-[#adb2b8] hover:bg-white/[0.08] hover:text-[#f9fafb]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#cfd3d6]">服务名称 *</label>
                  <input
                    type="text"
                    required
                    value={mountForm.name}
                    onChange={(e) => setMountForm({ ...mountForm, name: e.target.value })}
                    className="ds-input px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#cfd3d6]">
                    工具前缀 slug
                  </label>
                  <input
                    type="text"
                    value={mountForm.slug}
                    onChange={(e) => setMountForm({ ...mountForm, slug: e.target.value })}
                    className="ds-input px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#cfd3d6]">归属分类</label>
                  <select
                    value={mountForm.domain}
                    onChange={(e) => setMountForm({ ...mountForm, domain: e.target.value })}
                    className="ds-input px-3 py-2 text-xs"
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
                  <label className="mb-1 block text-xs font-medium text-[#cfd3d6]">
                    启动命令 command *
                  </label>
                  <input
                    type="text"
                    required
                    value={mountForm.command}
                    onChange={(e) => setMountForm({ ...mountForm, command: e.target.value })}
                    placeholder="node / python3"
                    className="ds-input px-3 py-2 text-xs"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-[#cfd3d6]">
                    入口参数 args（相对包根目录，每行一个）
                  </label>
                  <textarea
                    rows={2}
                    value={mountForm.argsText}
                    onChange={(e) => setMountForm({ ...mountForm, argsText: e.target.value })}
                    placeholder="dist/index.js"
                    className="ds-input px-3 py-1.5 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-[#cfd3d6]">
                  可选环境变量（每行 KEY=VALUE，敏感键自动 AES-256-GCM 加密）
                </label>
                <textarea
                  rows={2}
                  value={mountForm.envText}
                  onChange={(e) => setMountForm({ ...mountForm, envText: e.target.value })}
                  placeholder={"API_TOKEN=xxx\nLOG_LEVEL=info"}
                  className="ds-input px-3 py-1.5 text-xs"
                />
              </div>

              <div className="flex justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => setMountingPkg(null)}
                  className="ds-btn-outlined"
                >
                  取消
                </button>
                <button type="submit" disabled={busyId !== null} className="ds-btn-primary">
                  <Play className="h-3.5 w-3.5" />
                  {busyId === `mount:${mountingPkg.id}` ? "挂载并同步工具中…" : "确认挂载并同步工具"}
                </button>
              </div>
            </form>
          )}

          {/* Uploaded Packages List inside Current User's Profile */}
          <div className="ds-card p-5">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-[15px] font-semibold text-[#f9fafb]">
                我的 Profile 已上传 MCP 包（仅当前账号隔离可见）
              </h3>
              <span className="text-xs text-[#81858c]">
                共 {profile?.packages.length ?? 0} 个包
              </span>
            </div>

            {!profile || profile.packages.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/[0.12] bg-[#232324] py-10 text-center text-xs text-[#81858c]">
                暂无已上传的 MCP 包，请通过上方上传区拖入您的 .zip / .tar.gz / .js / .py MCP 项目。
              </div>
            ) : (
              <div className="space-y-3">
                {profile.packages.map((pkg) => (
                  <div
                    key={pkg.id}
                    className="rounded-xl bg-[#232324] p-4 text-xs ring-1 ring-white/[0.06]"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Package className="h-4 w-4 text-[#679efe]" />
                          <span className="font-semibold text-[#f9fafb]">
                            {pkg.originalFileName}
                          </span>
                          <span className="rounded bg-[#2c2c2e] px-1.5 py-0.5 text-[10px] text-[#adb2b8]">
                            {pkg.id}
                          </span>
                          <span className="ds-tag-info rounded-[4px] px-2 py-0.5 text-[10px] font-medium uppercase">
                            {pkg.runtime}
                          </span>
                          {pkg.needsDependencyInstall ? (
                            <span className="ds-tag-warn rounded-[4px] px-2 py-0.5 text-[10px] font-medium">
                              需安装依赖
                            </span>
                          ) : (
                            <span className="ds-tag-success rounded-[4px] px-2 py-0.5 text-[10px] font-medium">
                              {pkg.installStatus === "installed" ? "依赖已安装" : "开箱即用"}
                            </span>
                          )}
                          {pkg.mountedServerIds.length > 0 && (
                            <span className="ds-tag-info rounded-[4px] px-2 py-0.5 text-[10px] font-medium">
                              已挂载 {pkg.mountedServerIds.length} 个服务
                            </span>
                          )}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#81858c]">
                          <span className="text-[#cfd3d6]">
                            入口：{pkg.suggestedCommand} {pkg.suggestedArgs.join(" ") || "(待配置)"}
                          </span>
                          <span>体积：{(pkg.sizeBytes / 1024).toFixed(1)} KB</span>
                          <span>文件数：{pkg.fileCount}</span>
                          <span>上传：{new Date(pkg.createdAt).toLocaleString()}</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {DEMO_UPLOAD_LOCKED ? (
                          <span className="ds-tag-warn inline-flex items-center gap-1 rounded-[6px] px-2.5 py-1 text-[11px] font-medium">
                            <Lock className="h-3 w-3" />
                            演示只读
                          </span>
                        ) : (
                          <>
                            {(pkg.hasPackageJson || pkg.hasRequirementsTxt) && (
                              <button
                                onClick={() => void handleInstallPackageDeps(pkg)}
                                disabled={busyId !== null}
                                className="ds-btn-ghost text-[#f7ad31]"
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
                              className="ds-btn-primary !h-8 !px-3.5 !text-xs"
                            >
                              <Play className="h-3.5 w-3.5" />
                              挂载到 Profile
                            </button>
                            <button
                              onClick={() => void handleDeletePackage(pkg)}
                              disabled={busyId !== null}
                              title="删除包"
                              className="ds-btn-ghost !px-2 text-[#cfd3d6] hover:!border-[#f25a5a]/40 hover:!bg-[#f25a5a]/15 hover:!text-[#f25a5a]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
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
      {/* TAB 2: Built-in Tool Registry                                     */}
      {/* ================================================================= */}
      {activeSubTab === "builtin" && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-[#60b3fe]/25 bg-[#1b2433]/65 px-4 py-3 text-xs leading-relaxed text-[#cfd3d6]">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#60b3fe]" />
              <div>
                <span className="font-semibold text-[#f9fafb]">内置演示工具说明：</span>
                以下演示工具仅用于语义路由检索与 Token 压缩效果体验，
                <strong className="font-medium text-[#f9fafb]">不具备真实外部业务功能</strong>
                。向 AI 提出对应需求后，若路由检索到测试用的演示工具，调用并返回其中预先写好的测试内容，即代表检索与调用链路测试成功（如需真实业务功能，请在「已挂载 MCP」中接入远程 HTTP MCP 服务）。
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative min-w-[260px] max-w-md flex-1">
              <Search className="pointer-events-none absolute left-3.5 top-2.5 h-4 w-4 text-[#81858c]" />
              <input
                type="text"
                value={builtinSearch}
                onChange={(e) => setBuiltinSearch(e.target.value)}
                placeholder="搜索内置工具套件或 MCP 服务名称…"
                className="ds-input !rounded-full py-2 pl-10 pr-4 text-xs"
              />
            </div>
          </div>

          {!packs ? (
            <div className="ds-card p-8 text-center text-sm text-[#81858c]">
              正在加载内置工具库与进程状态…
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {filteredPacks.map((pack) => (
                <div key={pack.id} className="ds-card p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <span className="ds-tag-info inline-block rounded-[4px] px-2 py-0.5 text-[11px] font-medium">
                        {pack.track}
                      </span>
                      <h3 className="mt-1.5 text-[15px] font-semibold text-[#f9fafb]">
                        {pack.name}
                      </h3>
                      <p className="mt-1 text-xs text-[#adb2b8]">{pack.description}</p>
                    </div>
                    <div className="shrink-0 rounded-xl bg-[#232324] px-3 py-1.5 text-right">
                      <div className="text-lg font-semibold text-[#679efe]">
                        {pack.toolCount}
                      </div>
                      <div className="text-[10px] text-[#81858c]">已索引工具</div>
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
                          className={`rounded-xl bg-[#232324] transition ${
                            isReal ? "ring-1 ring-[#679efe]/35" : "ring-1 ring-white/[0.06]"
                          }`}
                        >
                          <button
                            onClick={() => void toggleExpandBuiltin(srv)}
                            className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              {isReal ? (
                                <Cpu className="h-4 w-4 shrink-0 text-[#679efe]" />
                              ) : (
                                <Server className="h-4 w-4 shrink-0 text-[#81858c]" />
                              )}
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className="truncate text-xs font-semibold text-[#f9fafb]">
                                    {srv.name}
                                  </span>
                                  {isReal && (
                                    <span className="ds-tag-info rounded px-1.5 py-0.5 text-[10px] font-medium">
                                      REAL STDIO
                                    </span>
                                  )}
                                </div>
                                <div className="truncate text-[11px] text-[#81858c]">
                                  {srv.id} · {srv.toolCount} tools · 调用 {srv.callCount} 次
                                  {srv.pid ? ` · PID ${srv.pid}` : ""}
                                  {srv.wakeLatencyMs !== null ? ` · 唤醒 ${srv.wakeLatencyMs}ms` : ""}
                                </div>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-2">
                              <span
                                className={`inline-flex items-center gap-1.5 rounded-[10px] px-2 py-0.5 text-[11px] font-medium ${
                                  isReady ? "ds-tag-success" : "ds-tag-neutral"
                                }`}
                              >
                                <span
                                  className={`h-1.5 w-1.5 rounded-full ${
                                    isReady ? "animate-pulse bg-[#22c55e]" : "bg-[#81858c]"
                                  }`}
                                />
                                {isReady
                                  ? srv.pid
                                    ? `READY (PID ${srv.pid})`
                                    : "ACTIVE"
                                  : "DORMANT (0MB)"}
                              </span>
                              {isExpanded ? (
                                <ChevronUp className="h-4 w-4 text-[#81858c]" />
                              ) : (
                                <ChevronDown className="h-4 w-4 text-[#81858c]" />
                              )}
                            </div>
                          </button>

                          {isExpanded && (
                            <div className="border-t border-white/[0.08] px-3.5 py-2.5">
                              <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                                {(builtinServerTools[srv.id] ?? []).map((t) => (
                                  <div
                                    key={t.toolId}
                                    className="rounded-lg bg-[#1b1b1c] px-3 py-2 text-[11px]"
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-semibold text-[#679efe]">
                                        {t.toolId}
                                      </span>
                                      <span className="shrink-0 text-[10px] font-medium text-[#4ed17e]">
                                        {t.rawSchemaTokens} → {t.distilledTokens} tok
                                      </span>
                                    </div>
                                    <div className="mt-0.5 text-[#cfd3d6]">
                                      {t.summaryZh}
                                      {!isReal && (
                                        <span className="ml-1 text-[#81858c]">
                                          （测试工具：调用后正常运作返回预置内容并说明本次测试性质）
                                        </span>
                                      )}
                                    </div>
                                    <div className="mt-1 truncate text-[12px] text-[#adb2b8]">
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
      {/* ADD / EDIT CUSTOM MCP SERVER MODAL (HTTP-only create; dark modal) */}
      {/* ================================================================= */}
      {modalOpen && (
        <div className="fixed inset-0 z-[60] !mt-0 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]">
          <div className="ds-modal relative flex max-h-[90vh] w-full max-w-2xl flex-col">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-white/[0.08] px-6 py-4">
              <div>
                <h2 className="text-[16px] font-semibold text-[#f9fafb]">
                  {editingServer
                    ? editingServer.transport === "stdio"
                      ? `编辑 Profile 托管服务：${editingServer.name}`
                      : `编辑 HTTP MCP 服务：${editingServer.name}`
                    : "添加 HTTP MCP 服务"}
                </h2>
                <p className="mt-0.5 text-xs text-[#adb2b8]">
                  {editingServer?.transport === "stdio"
                    ? "调整该 Profile 沙箱包的启动命令、入口参数、环境变量或闲置回收配置"
                    : "仅对当前登录账户可见，支持远程 Streamable HTTP / Legacy SSE 端点及 Bearer / OAuth 2.1 鉴权"}
                </p>
              </div>
              <button
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1.5 text-[#adb2b8] hover:bg-white/[0.08] hover:text-[#f9fafb]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto px-6 py-4">
              {!editingServer && (
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <div className="ds-segmented">
                    <button
                      type="button"
                      onClick={() => setModalTab("form")}
                      className={`ds-segmented-btn ${
                        modalTab === "form" ? "ds-segmented-btn--active" : ""
                      }`}
                    >
                      表单配置
                    </button>
                    <button
                      type="button"
                      onClick={() => setModalTab("json")}
                      className={`ds-segmented-btn ${
                        modalTab === "json" ? "ds-segmented-btn--active" : ""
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
                            ...createEmptyForm("http"),
                            name: "远程 Bearer HTTP MCP",
                            slug: "remote_api",
                            url: "https://example.com/mcp",
                            authType: "bearer"
                          })
                        }
                        className="ds-btn-ghost !h-7 !px-2.5 !text-[11px]"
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
                        className="ds-btn-ghost !h-7 !px-2.5 !text-[11px]"
                      >
                        HTTP + OAuth 模板
                      </button>
                    </div>
                  )}
                </div>
              )}

              {modalTab === "json" ? (
                <div className="space-y-4">
                  <p className="text-xs leading-relaxed text-[#adb2b8]">
                    粘贴标准 <code className="ds-inline-code">mcpServers</code> JSON（同时兼容{" "}
                    <code className="ds-inline-code">servers</code>、服务数组或单个对象）。
                    <strong className="font-medium text-[#cfd3d6]">
                      支持单个或多个远程 HTTP / SSE 服务
                    </strong>
                    ：单个服务将直接填入表单，多个服务会列出清单供逐个填入表单或勾选后一键批量导入。
                  </p>
                  <textarea
                    rows={parsedJsonCandidates.length > 0 ? 7 : 10}
                    disabled={batchImporting}
                    value={jsonImportText}
                    onChange={(e) => {
                      setJsonImportText(e.target.value);
                      if (parsedJsonCandidates.length > 0) {
                        setJsonParseDirty(true);
                      }
                    }}
                    placeholder={`{\n  "mcpServers": {\n    "deepwiki": {\n      "url": "https://mcp.deepwiki.com/mcp"\n    },\n    "my-github": {\n      "url": "https://api.githubcopilot.com/mcp/",\n      "headers": {\n        "Authorization": "Bearer ghp_xxxxx"\n      }\n    }\n  }\n}`}
                    className="ds-input !bg-[#1b1b1c] p-3 text-xs"
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[11px] text-[#81858c]">
                      {jsonParseDirty
                        ? "JSON 内容已变更，请点击右侧「解析 MCP JSON」刷新服务清单"
                        : "自动识别 Streamable HTTP / SSE 协议、Bearer 鉴权头与自定义请求头"}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={batchImporting}
                        onClick={() => setModalTab("form")}
                        className="ds-btn-outlined"
                      >
                        返回表单
                      </button>
                      <button
                        type="button"
                        disabled={batchImporting}
                        onClick={handleParseJsonImport}
                        className="ds-btn-primary"
                      >
                        <Code2 className="h-3.5 w-3.5" />
                        {parsedJsonCandidates.length > 0 ? "重新解析 JSON" : "解析 MCP JSON"}
                      </button>
                    </div>
                  </div>

                  {formError && (
                    <div className="ds-tag-error rounded-xl px-3.5 py-2.5 text-xs">{formError}</div>
                  )}

                  {batchSummary && (
                    <div
                      className={`rounded-xl px-3.5 py-2.5 text-xs ${
                        batchSummary.tone === "error"
                          ? "ds-tag-error"
                          : batchSummary.tone === "warn"
                            ? "ds-tag-warn"
                            : "ds-tag-success"
                      }`}
                    >
                      {batchSummary.text}
                    </div>
                  )}

                  {parsedJsonCandidates.length > 0 && (() => {
                    const httpCandidates = parsedJsonCandidates.filter((c) => c.kind === "http");
                    const skippedCount = parsedJsonCandidates.length - httpCandidates.length;
                    const selectableCandidates = httpCandidates.filter(
                      (c) => c.importState !== "success"
                    );
                    const selectedCount = selectableCandidates.filter((c) => c.selected).length;
                    const allSelected =
                      selectableCandidates.length > 0 &&
                      selectedCount === selectableCandidates.length;
                    const wouldExceedQuota = customServers.length + selectedCount > 20;

                    return (
                      <div className="space-y-3 rounded-2xl bg-[#232324] p-4 ring-1 ring-white/[0.08]">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-semibold text-[#f9fafb]">
                              已识别 {parsedJsonCandidates.length} 个 MCP 服务
                            </span>
                            <span className="ds-tag-info rounded-md px-2 py-0.5 text-[11px] font-medium tabular-nums">
                              {httpCandidates.length} 个可导入 HTTP
                            </span>
                            {skippedCount > 0 && (
                              <span className="ds-tag-warn rounded-md px-2 py-0.5 text-[11px] font-medium tabular-nums">
                                {skippedCount} 个已跳过
                              </span>
                            )}
                          </div>

                          {selectableCandidates.length > 0 && (
                            <div className="flex items-center gap-2 text-[11px]">
                              <button
                                type="button"
                                disabled={batchImporting}
                                onClick={() => handleToggleAllCandidates(!allSelected)}
                                className="font-medium text-[#679efe] hover:underline disabled:opacity-50"
                              >
                                {allSelected ? "取消全选" : "全选可导入"}
                              </button>
                              <span className="text-[#81858c] tabular-nums">
                                已选 {selectedCount} / {selectableCandidates.length}
                              </span>
                            </div>
                          )}
                        </div>

                        {wouldExceedQuota && (
                          <div className="ds-tag-warn rounded-xl px-3 py-2 text-[11px]">
                            当前已托管 {customServers.length} 个服务，再导入 {selectedCount} 个将超过单账户 20 个服务上限，请先取消勾选部分服务。
                          </div>
                        )}

                        <div className="max-h-[290px] space-y-2 overflow-y-auto pr-1">
                          {parsedJsonCandidates.map((cand) => {
                            const isHttp = cand.kind === "http" && cand.form;
                            const isDone = cand.importState === "success";
                            return (
                              <div
                                key={cand.key}
                                className={`rounded-xl border px-3.5 py-2.5 transition-colors ${
                                  !isHttp
                                    ? "border-white/[0.05] bg-[#1b1b1c]/60 opacity-75"
                                    : cand.importState === "success"
                                      ? "border-[#4ed17e]/35 bg-[#1b1b1c]"
                                      : cand.importState === "error"
                                        ? "border-[#f25a5a]/40 bg-[#1b1b1c]"
                                        : cand.importState === "warn"
                                          ? "border-[#f7ad31]/40 bg-[#1b1b1c]"
                                          : cand.selected
                                            ? "border-[#60b3fe]/45 bg-[#1b1b1c]"
                                            : "border-white/[0.08] bg-[#1b1b1c]"
                                }`}
                              >
                                <div className="flex items-start justify-between gap-3">
                                  <div className="flex min-w-0 flex-1 items-start gap-2.5">
                                    <input
                                      type="checkbox"
                                      disabled={!isHttp || isDone || batchImporting}
                                      checked={isHttp ? cand.selected : false}
                                      onChange={() => handleToggleCandidate(cand.key)}
                                      className="mt-1 h-3.5 w-3.5 shrink-0 accent-[#3b82f6] disabled:opacity-40"
                                    />
                                    <div className="min-w-0 flex-1">
                                      <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="text-[13px] font-semibold text-[#f9fafb]">
                                          {cand.name}
                                        </span>
                                        {isHttp ? (
                                          <>
                                            <span className="rounded bg-[#2b2c30] px-1.5 py-0.5 text-[10px] text-[#cfd3d6]">
                                              {cand.form!.httpProtocol === "sse" ? "SSE" : "Streamable HTTP"}
                                            </span>
                                            <span
                                              className={`rounded px-1.5 py-0.5 text-[10px] ${
                                                cand.form!.authType === "bearer"
                                                  ? "ds-tag-info"
                                                  : "bg-[#2b2c30] text-[#adb2b8]"
                                              }`}
                                            >
                                              {cand.form!.authType === "bearer" ? "Bearer" : "无需鉴权"}
                                            </span>
                                            {cand.form!.headerRows.length > 0 && (
                                              <span className="rounded bg-[#2b2c30] px-1.5 py-0.5 text-[10px] text-[#adb2b8]">
                                                +{cand.form!.headerRows.length} 请求头
                                              </span>
                                            )}
                                            {cand.disabledInJson && (
                                              <span className="ds-tag-warn rounded px-1.5 py-0.5 text-[10px]">
                                                原配置已禁用
                                              </span>
                                            )}
                                            {cand.reservedSlugAdjusted && (
                                              <span className="rounded bg-[#2b2c30] px-1.5 py-0.5 text-[10px] text-[#adb2b8]">
                                                前缀已调整为 {cand.slug}
                                              </span>
                                            )}
                                          </>
                                        ) : (
                                          <span
                                            className={`rounded px-1.5 py-0.5 text-[10px] ${
                                              cand.kind === "stdio" ? "ds-tag-warn" : "ds-tag-error"
                                            }`}
                                          >
                                            {cand.kind === "stdio" ? "stdio 已跳过" : "配置无效"}
                                          </span>
                                        )}
                                      </div>

                                      {isHttp ? (
                                        <div
                                          className="mt-1 truncate text-[11px] text-[#81858c]"
                                          title={cand.form!.url}
                                        >
                                          {cand.form!.url}
                                        </div>
                                      ) : (
                                        <div className="mt-1 text-[11px] text-[#adb2b8]">
                                          {cand.skipReason}
                                        </div>
                                      )}

                                      {cand.duplicateWarning && cand.importState === "idle" && (
                                        <div className="mt-1 text-[11px] text-[#f7ad31]">
                                          提示：{cand.duplicateWarning}
                                        </div>
                                      )}

                                      {cand.importMessage && (
                                        <div
                                          className={`mt-1.5 flex items-center gap-1.5 text-[11px] font-medium ${
                                            cand.importState === "success"
                                              ? "text-[#4ed17e]"
                                              : cand.importState === "error"
                                                ? "text-[#f25a5a]"
                                                : cand.importState === "warn"
                                                  ? "text-[#f7ad31]"
                                                  : "text-[#679efe]"
                                          }`}
                                        >
                                          {cand.importState === "importing" && (
                                            <RefreshCw className="h-3 w-3 shrink-0 animate-spin" />
                                          )}
                                          {cand.importState === "success" && (
                                            <CheckCircle2 className="h-3 w-3 shrink-0" />
                                          )}
                                          {(cand.importState === "error" ||
                                            cand.importState === "warn") && (
                                            <AlertCircle className="h-3 w-3 shrink-0" />
                                          )}
                                          <span className="break-all">{cand.importMessage}</span>
                                        </div>
                                      )}
                                    </div>
                                  </div>

                                  {isHttp && (
                                    <button
                                      type="button"
                                      disabled={batchImporting}
                                      onClick={() =>
                                        handleFillCandidateToForm(
                                          cand,
                                          parsedJsonCandidates.length
                                        )
                                      }
                                      className="ds-btn-ghost shrink-0 !h-7 !px-2.5 !text-[11px]"
                                    >
                                      填入表单
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {httpCandidates.length > 0 && (
                          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] pt-3">
                            <label className="flex items-center gap-2 text-xs text-[#cfd3d6]">
                              <input
                                type="checkbox"
                                disabled={batchImporting}
                                checked={jsonBatchAutoSync}
                                onChange={(e) => setJsonBatchAutoSync(e.target.checked)}
                                className="accent-[#3b82f6]"
                              />
                              导入后自动握手并同步工具列表
                            </label>

                            <div className="flex items-center gap-2">
                              {batchSummary && (
                                <button
                                  type="button"
                                  disabled={batchImporting}
                                  onClick={() => setModalOpen(false)}
                                  className="ds-btn-outlined"
                                >
                                  完成并关闭
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={batchImporting || selectedCount === 0 || wouldExceedQuota}
                                onClick={() => void handleBatchImportSelected()}
                                className="ds-btn-primary"
                              >
                                {batchImporting ? (
                                  <>
                                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                                    正在批量导入…
                                  </>
                                ) : (
                                  <>
                                    <Plus className="h-3.5 w-3.5" />
                                    一键批量导入所选 ({selectedCount} 个)
                                  </>
                                )}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              ) : (
                <form
                  id="custom-mcp-form"
                  onSubmit={(e) => void handleSaveServer(e)}
                  className="space-y-5"
                >
                  {formImportHint && (
                    <div className="ds-tag-success flex items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-xs">
                      <span className="flex items-center gap-2">
                        <CheckCircle2 className="h-4 w-4 shrink-0" />
                        {formImportHint}
                      </span>
                      <button
                        type="button"
                        onClick={() => setFormImportHint(null)}
                        className="shrink-0 opacity-70 hover:opacity-100"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                  {/* Basic Info */}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[#cfd3d6]">
                        服务名称 <span className="text-[#f25a5a]">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={64}
                        value={form.name}
                        onChange={(e) => setForm({ ...form, name: e.target.value })}
                        placeholder="例如：我的 GitHub MCP"
                        className="ds-input px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[#cfd3d6]">
                        工具前缀 slug（留空自动生成）
                      </label>
                      <input
                        type="text"
                        disabled={Boolean(editingServer)}
                        value={form.slug}
                        onChange={(e) => setForm({ ...form, slug: e.target.value })}
                        placeholder="例如：my_github（工具将命名为 my_github__xxx）"
                        className="ds-input px-3 py-2 text-xs"
                      />
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[#cfd3d6]">
                        归属分类
                      </label>
                      <select
                        value={form.domain}
                        onChange={(e) => setForm({ ...form, domain: e.target.value })}
                        className="ds-input px-3 py-2 text-xs"
                      >
                        {DOMAIN_OPTIONS.map((d) => (
                          <option key={d.value} value={d.value}>
                            {d.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-[#cfd3d6]">
                        简介（辅助语义路由）
                      </label>
                      <input
                        type="text"
                        value={form.description}
                        onChange={(e) => setForm({ ...form, description: e.target.value })}
                        placeholder="简述该 MCP 提供的核心能力"
                        className="ds-input px-3 py-2 text-xs"
                      />
                    </div>
                  </div>

                  {/* Transport Specific Fields */}
                  {editingServer && form.transport === "stdio" ? (
                    <div className="space-y-3 rounded-2xl bg-[#232324] p-4 ring-1 ring-white/[0.06]">
                      {editingServer.packageId && (
                        <div className="ds-tag-info flex items-center gap-2 rounded-lg px-3 py-2 text-[11px]">
                          <Package className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            已绑定 Profile 沙箱包{" "}
                            <code className="font-semibold">
                              {editingServer.packageId}
                            </code>
                            （工作目录已自动锁定至该包沙箱根目录）
                          </span>
                        </div>
                      )}

                      <div className="grid gap-3 sm:grid-cols-3">
                        <div className="sm:col-span-1">
                          <label className="mb-1 block text-xs font-medium text-[#cfd3d6]">
                            启动命令 command <span className="text-[#f25a5a]">*</span>
                          </label>
                          <input
                            type="text"
                            required
                            value={form.command}
                            onChange={(e) => setForm({ ...form, command: e.target.value })}
                            placeholder="node / python3"
                            className="ds-input !bg-[#1b1b1c] px-3 py-2 text-xs"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="mb-1 block text-xs font-medium text-[#cfd3d6]">
                            入口参数 args（每行一个参数）
                          </label>
                          <textarea
                            rows={2}
                            value={form.argsText}
                            onChange={(e) => setForm({ ...form, argsText: e.target.value })}
                            placeholder={"dist/index.js"}
                            className="ds-input !bg-[#1b1b1c] px-3 py-1.5 text-xs"
                          />
                        </div>
                      </div>

                      <div
                        className={`grid gap-3 ${
                          editingServer.packageId ? "sm:grid-cols-1" : "sm:grid-cols-2"
                        }`}
                      >
                        {!editingServer.packageId && (
                          <div>
                            <label className="mb-1 block text-xs font-medium text-[#cfd3d6]">
                              工作目录 cwd（可选）
                            </label>
                            <input
                              type="text"
                              value={form.cwd}
                              onChange={(e) => setForm({ ...form, cwd: e.target.value })}
                              placeholder="默认使用沙箱工作目录"
                              className="ds-input !bg-[#1b1b1c] px-3 py-1.5 text-xs"
                            />
                          </div>
                        )}
                        <div>
                          <label className="mb-1 block text-xs font-medium text-[#cfd3d6]">
                            闲置休眠回收 TTL（秒）
                          </label>
                          <input
                            type="number"
                            min={10}
                            max={1800}
                            value={form.idleTtlSec}
                            onChange={(e) => setForm({ ...form, idleTtlSec: e.target.value })}
                            className="ds-input !bg-[#1b1b1c] px-3 py-1.5 text-xs"
                          />
                        </div>
                      </div>

                      {/* Env KV Editor */}
                      <div>
                        <div className="mb-1.5 flex items-center justify-between">
                          <span className="text-xs font-medium text-[#cfd3d6]">
                            环境变量 env（敏感键自动加密保存）
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setForm({
                                ...form,
                                envRows: [...form.envRows, { key: "", value: "" }]
                              })
                            }
                            className="text-xs font-medium text-[#679efe] hover:underline"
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
                                className="ds-input w-2/5 !bg-[#1b1b1c] px-2.5 py-1.5 text-xs"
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
                                className="ds-input flex-1 !bg-[#1b1b1c] px-2.5 py-1.5 text-xs"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setForm({
                                    ...form,
                                    envRows: form.envRows.filter((_, i) => i !== idx)
                                  })
                                }
                                className="rounded-lg px-2 text-[#81858c] hover:bg-[#f25a5a]/15 hover:text-[#f25a5a]"
                              >
                                <X className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3 rounded-2xl bg-[#232324] p-4 ring-1 ring-white/[0.06]">
                      <div className="grid gap-3 sm:grid-cols-3">
                        <div className="sm:col-span-2">
                          <label className="mb-1 block text-xs font-medium text-[#cfd3d6]">
                            MCP 端点 URL <span className="text-[#f25a5a]">*</span>
                          </label>
                          <input
                            type="url"
                            required
                            value={form.url}
                            onChange={(e) => setForm({ ...form, url: e.target.value })}
                            placeholder="https://mcp.example.com/mcp"
                            className="ds-input !bg-[#1b1b1c] px-3 py-2 text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-xs font-medium text-[#cfd3d6]">
                            HTTP 协议
                          </label>
                          <select
                            value={form.httpProtocol}
                            onChange={(e) =>
                              setForm({
                                ...form,
                                httpProtocol: e.target.value as CustomHttpProtocol
                              })
                            }
                            className="ds-input !bg-[#1b1b1c] px-3 py-2 text-xs"
                          >
                            <option value="streamable-http">Streamable HTTP (推荐)</option>
                            <option value="sse">Legacy SSE</option>
                          </select>
                        </div>
                      </div>

                      {/* Custom Headers Editor */}
                      <div>
                        <div className="mb-1.5 flex items-center justify-between">
                          <span className="text-xs font-medium text-[#cfd3d6]">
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
                            className="text-xs font-medium text-[#679efe] hover:underline"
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
                                className="ds-input w-2/5 !bg-[#1b1b1c] px-2.5 py-1.5 text-xs"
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
                                className="ds-input flex-1 !bg-[#1b1b1c] px-2.5 py-1.5 text-xs"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setForm({
                                    ...form,
                                    headerRows: form.headerRows.filter((_, i) => i !== idx)
                                  })
                                }
                                className="rounded-lg px-2 text-[#81858c] hover:bg-[#f25a5a]/15 hover:text-[#f25a5a]"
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
                    <label className="block text-xs font-medium text-[#cfd3d6]">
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
                          className={`rounded-xl px-3 py-2 text-xs font-medium transition ${
                            form.authType === opt.id
                              ? "bg-[#f9fafb] text-[#0f1115]"
                              : "border border-white/[0.12] bg-[#232324] text-[#cfd3d6] hover:bg-[#353638]"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    {/* Bearer Auth Fields */}
                    {form.authType === "bearer" && (
                      <div className="space-y-3 rounded-2xl bg-[#232324] p-4 ring-1 ring-[#679efe]/30">
                        <div>
                          <label className="mb-1 block text-xs font-medium text-[#cfd3d6]">
                            Bearer Token {!editingServer && <span className="text-[#f25a5a]">*</span>}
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
                            className="ds-input !bg-[#1b1b1c] px-3 py-2 text-xs"
                          />
                        </div>
                        <div
                          className={`grid gap-2.5 ${
                            editingServer && form.transport === "stdio"
                              ? "sm:grid-cols-3"
                              : "sm:grid-cols-2"
                          }`}
                        >
                          <div>
                            <label className="mb-1 block text-[11px] text-[#adb2b8]">
                              HTTP Header 名称
                            </label>
                            <input
                              type="text"
                              value={form.bearerHeaderName}
                              onChange={(e) =>
                                setForm({ ...form, bearerHeaderName: e.target.value })
                              }
                              className="ds-input !bg-[#1b1b1c] px-2.5 py-1.5 text-xs"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-[11px] text-[#adb2b8]">
                              Token 前缀
                            </label>
                            <input
                              type="text"
                              value={form.bearerPrefix}
                              onChange={(e) => setForm({ ...form, bearerPrefix: e.target.value })}
                              placeholder="Bearer"
                              className="ds-input !bg-[#1b1b1c] px-2.5 py-1.5 text-xs"
                            />
                          </div>
                          {editingServer && form.transport === "stdio" && (
                            <div>
                              <label className="mb-1 block text-[11px] text-[#adb2b8]">
                                注入环境变量名
                              </label>
                              <input
                                type="text"
                                value={form.bearerEnvVar}
                                onChange={(e) =>
                                  setForm({ ...form, bearerEnvVar: e.target.value })
                                }
                                className="ds-input !bg-[#1b1b1c] px-2.5 py-1.5 text-xs"
                              />
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* OAuth 2.0 / 2.1 Fields */}
                    {form.authType === "oauth" && (
                      <div className="space-y-3 rounded-2xl bg-[#232324] p-4 ring-1 ring-[#679efe]/30">
                        <div className="flex items-start gap-2.5 text-xs text-[#cfd3d6]">
                          <ExternalLink className="mt-0.5 h-4 w-4 shrink-0 text-[#679efe]" />
                          <div className="leading-relaxed">
                            <div className="font-semibold text-[#f9fafb]">
                              一键 OAuth 2.1 认证（输入上方链接即可直接拉起认证页面）
                            </div>
                            <p className="mt-0.5 text-[11px] text-[#adb2b8]">
                              无需手动填写 Client ID 或认证地址。点击下方{" "}
                              <strong className="text-[#679efe]">「保存并拉起 OAuth 认证」</strong>{" "}
                              后，网关会自动探测服务端的 <code className="ds-inline-code">.well-known</code>{" "}
                              配置、完成动态注册（RFC 7591 DCR）并
                              <strong className="text-[#f9fafb]">立即弹出登录授权窗口</strong>
                              ，授权成功后自动同步工具。
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] pt-2.5">
                          <button
                            type="button"
                            onClick={() => setShowOAuthAdvanced((v) => !v)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#679efe] hover:underline"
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
                              className="ds-btn-ghost !h-7 !px-2.5 !text-[11px] text-[#679efe]"
                            >
                              <Sparkles className="h-3 w-3" />
                              {discovering ? "探测中…" : "探测 .well-known"}
                            </button>
                          )}
                        </div>

                        {showOAuthAdvanced && (
                          <div className="space-y-3 pt-1">
                            <div className="ds-segmented">
                              <button
                                type="button"
                                onClick={() =>
                                  setForm({ ...form, oauthGrantType: "authorization_code" })
                                }
                                className={`ds-segmented-btn ${
                                  form.oauthGrantType === "authorization_code"
                                    ? "ds-segmented-btn--active"
                                    : ""
                                }`}
                              >
                                Authorization Code + PKCE (默认)
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setForm({ ...form, oauthGrantType: "client_credentials" })
                                }
                                className={`ds-segmented-btn ${
                                  form.oauthGrantType === "client_credentials"
                                    ? "ds-segmented-btn--active"
                                    : ""
                                }`}
                              >
                                Client Credentials (M2M)
                              </button>
                            </div>

                            {form.oauthGrantType === "authorization_code" && (
                              <div>
                                <label className="mb-1 block text-xs font-medium text-[#cfd3d6]">
                                  Authorization URL（留空则自动发现）
                                </label>
                                <input
                                  type="url"
                                  value={form.oauthAuthorizationUrl}
                                  onChange={(e) =>
                                    setForm({ ...form, oauthAuthorizationUrl: e.target.value })
                                  }
                                  placeholder="留空自动从 MCP 端点探测"
                                  className="ds-input !bg-[#1b1b1c] px-3 py-1.5 text-xs"
                                />
                              </div>
                            )}

                            <div>
                              <label className="mb-1 block text-xs font-medium text-[#cfd3d6]">
                                Token URL{" "}
                                {form.oauthGrantType === "client_credentials" ? (
                                  <span className="text-[#f25a5a]">*</span>
                                ) : (
                                  "（留空则自动发现）"
                                )}
                              </label>
                              <input
                                type="url"
                                required={form.oauthGrantType === "client_credentials"}
                                value={form.oauthTokenUrl}
                                onChange={(e) =>
                                  setForm({ ...form, oauthTokenUrl: e.target.value })
                                }
                                placeholder={
                                  form.oauthGrantType === "client_credentials"
                                    ? "https://auth.example.com/oauth/token"
                                    : "留空自动从 MCP 端点探测"
                                }
                                className="ds-input !bg-[#1b1b1c] px-3 py-1.5 text-xs"
                              />
                            </div>

                            <div className="grid gap-2.5 sm:grid-cols-2">
                              <div>
                                <label className="mb-1 block text-xs font-medium text-[#cfd3d6]">
                                  Client ID{" "}
                                  {form.oauthGrantType === "client_credentials" ? (
                                    <span className="text-[#f25a5a]">*</span>
                                  ) : (
                                    "（留空则自动 DCR 注册）"
                                  )}
                                </label>
                                <input
                                  type="text"
                                  required={form.oauthGrantType === "client_credentials"}
                                  value={form.oauthClientId}
                                  onChange={(e) =>
                                    setForm({ ...form, oauthClientId: e.target.value })
                                  }
                                  placeholder="留空自动动态注册，或手填预申请的 Client ID"
                                  className="ds-input !bg-[#1b1b1c] px-3 py-1.5 text-xs"
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-xs font-medium text-[#cfd3d6]">
                                  Client Secret{" "}
                                  {form.oauthGrantType === "client_credentials" &&
                                    !editingServer?.auth.oauth?.hasClientSecret && (
                                      <span className="text-[#f25a5a]">*</span>
                                    )}
                                </label>
                                <input
                                  type="password"
                                  required={
                                    form.oauthGrantType === "client_credentials" &&
                                    !editingServer?.auth.oauth?.hasClientSecret
                                  }
                                  value={form.oauthClientSecret}
                                  onChange={(e) =>
                                    setForm({ ...form, oauthClientSecret: e.target.value })
                                  }
                                  placeholder={
                                    editingServer?.auth.oauth?.hasClientSecret
                                      ? "已加密保存，留空保持不变"
                                      : "PKCE 公共客户端可留空"
                                  }
                                  className="ds-input !bg-[#1b1b1c] px-3 py-1.5 text-xs"
                                />
                              </div>
                            </div>

                            <div className="grid gap-2.5 sm:grid-cols-2">
                              <div>
                                <label className="mb-1 block text-[11px] text-[#adb2b8]">
                                  Scope（可选，留空自动选用）
                                </label>
                                <input
                                  type="text"
                                  value={form.oauthScope}
                                  onChange={(e) => setForm({ ...form, oauthScope: e.target.value })}
                                  placeholder="mcp:tools read write"
                                  className="ds-input !bg-[#1b1b1c] px-2.5 py-1.5 text-xs"
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-[11px] text-[#adb2b8]">
                                  {form.transport === "stdio"
                                    ? "stdio 注入环境变量名"
                                    : "Audience（可选）"}
                                </label>
                                {form.transport === "stdio" ? (
                                  <input
                                    type="text"
                                    value={form.oauthEnvVar}
                                    onChange={(e) =>
                                      setForm({ ...form, oauthEnvVar: e.target.value })
                                    }
                                    className="ds-input !bg-[#1b1b1c] px-2.5 py-1.5 text-xs"
                                  />
                                ) : (
                                  <input
                                    type="text"
                                    value={form.oauthAudience}
                                    onChange={(e) =>
                                      setForm({ ...form, oauthAudience: e.target.value })
                                    }
                                    placeholder="可选目标资源标识"
                                    className="ds-input !bg-[#1b1b1c] px-2.5 py-1.5 text-xs"
                                  />
                                )}
                              </div>
                            </div>

                            {form.oauthGrantType === "authorization_code" && (
                              <div className="ds-code-block px-3 py-2 text-[11px] text-[#adb2b8]">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-medium text-[#cfd3d6]">
                                    回调地址 Redirect URI（手动注册 OAuth App 时需填入白名单）：
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      void navigator.clipboard.writeText(callbackUrl);
                                      setCopiedCallback(true);
                                      setTimeout(() => setCopiedCallback(false), 1600);
                                    }}
                                    className="inline-flex items-center gap-1 font-medium text-[#679efe] hover:underline"
                                  >
                                    {copiedCallback ? (
                                      <Check className="h-3 w-3" />
                                    ) : (
                                      <Copy className="h-3 w-3" />
                                    )}
                                    {copiedCallback ? "已复制" : "复制"}
                                  </button>
                                </div>
                                <div className="mt-1 break-all text-[#679efe]">
                                  {callbackUrl}
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {!editingServer &&
                    (form.authType !== "oauth" || form.oauthGrantType === "client_credentials") && (
                      <label className="flex items-center gap-2 text-xs text-[#cfd3d6]">
                        <input
                          type="checkbox"
                          checked={form.autoSync}
                          onChange={(e) => setForm({ ...form, autoSync: e.target.checked })}
                          className="accent-[#3b82f6]"
                        />
                        保存后立即握手连接并同步工具列表到我的私有语义索引
                      </label>
                    )}

                  {formError && (
                    <div className="ds-tag-error rounded-xl px-3.5 py-2.5 text-xs">{formError}</div>
                  )}
                </form>
              )}
            </div>

            {/* Modal Footer */}
            {modalTab === "form" && (
              <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-white/[0.08] px-6 py-4">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="ds-btn-outlined"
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
                      className="ds-btn-primary"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      {saving ? "连接中…" : "保存并拉起 OAuth 认证"}
                    </button>
                  )}
                <button
                  type="submit"
                  form="custom-mcp-form"
                  disabled={saving}
                  className={
                    editingServer &&
                    form.authType === "oauth" &&
                    form.oauthGrantType === "authorization_code"
                      ? "ds-btn-outlined"
                      : "ds-btn-primary"
                  }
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
