import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getProjectRoot } from "../config/loadConfig.js";
import { inspectLocalStdioDirectory, stripOuterQuotes } from "../pool/stdioResolver.js";
import type {
  ConfiguredCachedTool,
  CustomMcpServerRecord,
  CustomServerAuthConfig,
  CustomServerOAuthConfig,
  CustomServerTransport,
  OAuthConnectionStatus,
  OpcDomain,
  ProfileSettings,
  PublicCustomMcpServer,
  SubscriptionPlanId,
  SubscriptionStatus,
  UserSubscription
} from "../types.js";
import { logger } from "../utils/logger.js";
import {
  calculateUsageCost,
  computeSubscriptionCharge,
  DEFAULT_PRICING_SCHEDULE,
  getPlanSpec,
  isSubscriptionCurrentlyActive,
  SUBSCRIPTION_PLANS,
  type CostCalculationInput,
  type GatewayPricingSchedule
} from "./pricing.js";

export type UserRole = "admin" | "user";
export type UserStatus = "active" | "suspended";
export type ApiKeyStatus = "active" | "revoked";

export interface UserRecord {
  id: string;
  username: string;
  email: string;
  displayName: string;
  role: UserRole;
  passwordHash: string;
  status: UserStatus;
  balanceYuan: number;
  grantedBalanceYuan: number;
  topupBalanceYuan: number;
  totalSpentYuan: number;
  totalRequests: number;
  totalBilledTokens: number;
  totalSavedTokens: number;
  totalSavedYuan: number;
  createdAt: string;
  lastLoginAt: string | null;
  lastActiveAt: string | null;
  subscription: UserSubscription;
  profileSettings: ProfileSettings;
}

export type PublicUser = Omit<UserRecord, "passwordHash">;

export interface ApiKeyRecord {
  id: string;
  userId: string;
  name: string;
  keyPrefix: string;
  keyHash: string;
  status: ApiKeyStatus;
  totalRequests: number;
  totalTokens: number;
  totalCostYuan: number;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export type PublicApiKey = Omit<ApiKeyRecord, "keyHash">;

export interface UsageRecord {
  id: string;
  timestamp: string;
  dateKey: string; // YYYY-MM-DD (Asia/Shanghai)
  monthKey: string; // YYYY-MM (Asia/Shanghai)
  userId: string;
  username: string;
  apiKeyId: string | null;
  apiKeyName: string;
  channel: "mcp_http" | "playground" | "api_tool_call";
  action: "search_tools" | "call_tool" | "playground";
  toolId: string;
  serverId: string;
  inputTokens: number;
  cacheHitTokens: number;
  outputTokens: number;
  rawBaselineTokens: number;
  savedTokens: number;
  baseCallFeeYuan: number;
  tokenFeeYuan: number;
  costYuan: number;
  savedYuan: number;
  latencyMs: number;
  status: "ok" | "validation_blocked" | "error";
  note?: string;
}

export interface BalanceTransaction {
  id: string;
  userId: string;
  type:
    | "signup_bonus"
    | "admin_topup"
    | "admin_deduct"
    | "subscription_charge"
    | "plan_upgrade"
    | "admin_plan_grant";
  amountYuan: number;
  balanceAfterYuan: number;
  operator: string;
  memo: string;
  createdAt: string;
}

interface PersistedDatabase {
  version: number;
  jwtSecret: string;
  users: UserRecord[];
  apiKeys: ApiKeyRecord[];
  usageLogs: UsageRecord[];
  transactions: BalanceTransaction[];
  customServers: CustomMcpServerRecord[];
}

export interface DailyUsageBucket {
  date: string; // YYYY-MM-DD
  dayLabel: string; // MM-DD
  costYuan: number;
  savedYuan: number;
  inputTokens: number;
  cacheHitTokens: number;
  outputTokens: number;
  totalTokens: number;
  rawBaselineTokens: number;
  savedTokens: number;
  requests: number;
  searchRequests: number;
  callRequests: number;
}

export interface UsageSummaryReport {
  month: string;
  apiKeyId: string;
  totals: {
    costYuan: number;
    savedYuan: number;
    requests: number;
    searchRequests: number;
    callRequests: number;
    inputTokens: number;
    cacheHitTokens: number;
    outputTokens: number;
    totalTokens: number;
    rawBaselineTokens: number;
    savedTokens: number;
    compressionRatePct: number;
    cacheHitRatePct: number;
  };
  dailySeries: DailyUsageBucket[];
  byApiKey: Array<{
    apiKeyId: string;
    apiKeyName: string;
    requests: number;
    totalTokens: number;
    savedTokens: number;
    costYuan: number;
    savedYuan: number;
  }>;
  byTool: Array<{
    toolId: string;
    serverId: string;
    requests: number;
    totalTokens: number;
    savedTokens: number;
    costYuan: number;
    avgLatencyMs: number;
  }>;
  recentLogs: UsageRecord[];
}

export type UsageListener = (record: UsageRecord) => void;

function round6(v: number): number {
  return Number(v.toFixed(6));
}

function round4(v: number): number {
  return Number(v.toFixed(4));
}

/**
 * Formats a Date into Asia/Shanghai YYYY-MM-DD and YYYY-MM keys cleanly without external deps.
 */
function toShanghaiDateParts(date: Date): { dateKey: string; monthKey: string } {
  const shanghaiMs = date.getTime() + 8 * 60 * 60 * 1000;
  const d = new Date(shanghaiMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return { dateKey: `${y}-${m}-${day}`, monthKey: `${y}-${m}` };
}

function getDaysInMonth(monthKey: string): string[] {
  const [yStr, mStr] = monthKey.split("-");
  const year = Number(yStr);
  const month = Number(mStr);
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) {
    return [];
  }
  const daysCount = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const list: string[] = [];
  for (let d = 1; d <= daysCount; d++) {
    list.push(`${yStr}-${mStr}-${String(d).padStart(2, "0")}`);
  }
  return list;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(":");
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, "hex");
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function hashApiKey(rawKey: string): string {
  return crypto.createHash("sha256").update(rawKey, "utf8").digest("hex");
}

function maskApiKey(rawKey: string): string {
  if (rawKey.length <= 16) return `${rawKey.slice(0, 6)}...`;
  return `${rawKey.slice(0, 12)}...${rawKey.slice(-4)}`;
}

const SENSITIVE_KEY_RE = /authorization|token|secret|key|pass|cookie|credential/i;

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
  "sh_ip",
  "scenic",
  "xhs",
  "video",
  "copyright",
  "echo"
]);

function maskSecretValue(raw?: string): string | undefined {
  if (!raw) return undefined;
  if (raw.length <= 8) return "••••••••";
  return `${raw.slice(0, 4)}••••${raw.slice(-4)}`;
}

function maskRecordValues(map?: Record<string, string>): Record<string, string> | undefined {
  if (!map) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(map)) {
    out[k] = SENSITIVE_KEY_RE.test(k) ? "••••••••" : v;
  }
  return out;
}

function normalizeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32);
}

function deriveCipherKey(secretSeed: string): Buffer {
  return crypto.createHash("sha256").update(secretSeed, "utf8").digest();
}

function encryptSecret(plain: string | undefined, key: Buffer): string | undefined {
  if (!plain) return undefined;
  if (plain.startsWith("enc:v1:")) return plain;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

function decryptSecret(stored: string | undefined, key: Buffer): string | undefined {
  if (!stored) return undefined;
  if (!stored.startsWith("enc:v1:")) return stored;
  const parts = stored.split(":");
  if (parts.length !== 5) return undefined;
  try {
    const iv = Buffer.from(parts[2], "hex");
    const tag = Buffer.from(parts[3], "hex");
    const data = Buffer.from(parts[4], "hex");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    return undefined;
  }
}

function createSubscriptionRecord(
  planId: SubscriptionPlanId,
  days = 30,
  status: SubscriptionStatus = "active"
): UserSubscription {
  const spec = getPlanSpec(planId);
  const now = new Date();
  const end = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
  return {
    planId: spec.id,
    status,
    monthlyPriceYuan: spec.monthlyPriceYuan,
    maxMountedTools: spec.maxMountedTools,
    currentPeriodStart: now.toISOString(),
    currentPeriodEnd: end.toISOString(),
    autoRenew: true,
    updatedAt: now.toISOString()
  };
}

function stripPassword(user: UserRecord): PublicUser {
  const { passwordHash: _ignored, ...pub } = user;
  return pub;
}

function stripKeyHash(key: ApiKeyRecord): PublicApiKey {
  const { keyHash: _ignored, ...pub } = key;
  return pub;
}

export class PlatformStore {
  private readonly storePath: string;
  private readonly enableAdminStatsSeed: boolean;
  private readonly pricing: GatewayPricingSchedule;
  private db: PersistedDatabase;
  private readonly usersById = new Map<string, UserRecord>();
  private readonly usersByUsername = new Map<string, UserRecord>();
  private readonly keysById = new Map<string, ApiKeyRecord>();
  private readonly keysByHash = new Map<string, ApiKeyRecord>();
  private readonly listeners = new Set<UsageListener>();
  private readonly maxUsageLogs = 10000;

  constructor(options?: {
    storePath?: string;
    pricing?: GatewayPricingSchedule;
    seedAdminStats?: boolean;
  }) {
    const root = getProjectRoot();
    this.storePath = options?.storePath
      ? path.resolve(options.storePath)
      : path.join(root, "data", "platform-store.json");
    this.enableAdminStatsSeed = options?.seedAdminStats ?? !options?.storePath;
    this.pricing = options?.pricing ?? DEFAULT_PRICING_SCHEDULE;
    this.db = this.loadOrInitDb();
    this.migrateExistingUsers();
    this.rebuildIndexes();
    this.ensureSeedAdmin();
  }

  private migrateExistingUsers(): void {
    let changed = false;
    for (const u of this.db.users) {
      if (!u.subscription) {
        const mountedCount = this.db.customServers
          .filter((s) => s.ownerUserId === u.id && s.enabled)
          .reduce((acc, s) => acc + s.cachedTools.length, 0);
        const planId: SubscriptionPlanId = u.role === "admin" || mountedCount > 50 ? "pro" : "starter";
        u.subscription = createSubscriptionRecord(planId, u.role === "admin" ? 365 : 30, "active");
        changed = true;
      }
      if (!u.profileSettings) {
        u.profileSettings = { includeBuiltinTools: true };
        changed = true;
      }
    }
    if (changed) {
      this.persistDb();
    }
  }

  private loadOrInitDb(): PersistedDatabase {
    if (fs.existsSync(this.storePath)) {
      try {
        const raw = fs.readFileSync(this.storePath, "utf-8");
        const parsed = JSON.parse(raw) as Partial<PersistedDatabase>;
        return {
          version: parsed.version ?? 2,
          jwtSecret: parsed.jwtSecret || crypto.randomBytes(32).toString("hex"),
          users: Array.isArray(parsed.users) ? parsed.users : [],
          apiKeys: Array.isArray(parsed.apiKeys) ? parsed.apiKeys : [],
          usageLogs: Array.isArray(parsed.usageLogs) ? parsed.usageLogs : [],
          transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
          customServers: Array.isArray(parsed.customServers) ? parsed.customServers : []
        };
      } catch (err) {
        logger.warn("PlatformStore", "Failed to parse existing store file, initializing fresh store", {
          storePath: this.storePath,
          error: err instanceof Error ? err.message : String(err)
        });
      }
    }

    const fresh: PersistedDatabase = {
      version: 2,
      jwtSecret: crypto.randomBytes(32).toString("hex"),
      users: [],
      apiKeys: [],
      usageLogs: [],
      transactions: [],
      customServers: []
    };
    this.persistDb(fresh);
    return fresh;
  }

  private rebuildIndexes(): void {
    this.usersById.clear();
    this.usersByUsername.clear();
    this.keysById.clear();
    this.keysByHash.clear();

    for (const u of this.db.users) {
      this.usersById.set(u.id, u);
      this.usersByUsername.set(u.username.toLowerCase(), u);
    }
    for (const k of this.db.apiKeys) {
      this.keysById.set(k.id, k);
      this.keysByHash.set(k.keyHash, k);
    }
  }

  private persistDb(target: PersistedDatabase = this.db): void {
    try {
      fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
      const tmpPath = `${this.storePath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(target, null, 2), "utf-8");
      fs.renameSync(tmpPath, this.storePath);
    } catch (err) {
      logger.error("PlatformStore", "Failed to persist platform store", {
        storePath: this.storePath,
        error: err instanceof Error ? err.message : String(err)
      });
    }
  }

  private ensureSeedAdmin(): void {
    const adminUsername = (process.env.ADMIN_USERNAME?.trim() || "admin").toLowerCase();
    const adminEmail = (process.env.ADMIN_EMAIL?.trim() || "admin@litemcp.local").toLowerCase();
    const adminPassword = process.env.ADMIN_PASSWORD?.trim() || "admin123456";

    const existingAdmin = this.db.users.find((u) => u.role === "admin");
    if (existingAdmin) {
      let dirty = false;
      // If ADMIN_PASSWORD is explicitly provided in env and differs, keep env as source of truth
      if (process.env.ADMIN_PASSWORD?.trim() && !verifyPassword(adminPassword, existingAdmin.passwordHash)) {
        existingAdmin.passwordHash = hashPassword(adminPassword);
        dirty = true;
      }
      if (this.hydrateAdminStatsSeedIfEmpty(existingAdmin)) {
        dirty = true;
      }
      if (dirty) {
        this.persistDb();
      }
      return;
    }

    const now = new Date().toISOString();
    const adminUser: UserRecord = {
      id: `usr_${crypto.randomBytes(6).toString("hex")}`,
      username: adminUsername,
      email: adminEmail,
      displayName: "系统管理员 (Admin)",
      role: "admin",
      passwordHash: hashPassword(adminPassword),
      status: "active",
      balanceYuan: 999.0,
      grantedBalanceYuan: 999.0,
      topupBalanceYuan: 0,
      totalSpentYuan: 0,
      totalRequests: 0,
      totalBilledTokens: 0,
      totalSavedTokens: 0,
      totalSavedYuan: 0,
      createdAt: now,
      lastLoginAt: null,
      lastActiveAt: null,
      subscription: createSubscriptionRecord("pro", 365, "active"),
      profileSettings: { includeBuiltinTools: true }
    };

    this.db.users.push(adminUser);
    this.db.transactions.unshift({
      id: `txn_${crypto.randomBytes(6).toString("hex")}`,
      userId: adminUser.id,
      type: "signup_bonus",
      amountYuan: 999.0,
      balanceAfterYuan: 999.0,
      operator: "system",
      memo: "管理员初始系统额度",
      createdAt: now
    });
    this.hydrateAdminStatsSeedIfEmpty(adminUser);
    this.rebuildIndexes();
    this.persistDb();

    logger.info("PlatformStore", "Seeded default admin account", {
      username: adminUsername,
      customPasswordConfigured: Boolean(process.env.ADMIN_PASSWORD?.trim())
    });
  }

  /**
   * Hydrates initial admin usage statistics from config/admin-stats.seed.json
   * once on a fresh default store (never overwrites existing data and contains no secrets).
   */
  private hydrateAdminStatsSeedIfEmpty(adminUser: UserRecord): boolean {
    if (!this.enableAdminStatsSeed) return false;
    if (
      process.env.DISABLE_ADMIN_STATS_SEED === "1" ||
      process.env.DISABLE_ADMIN_STATS_SEED === "true"
    ) {
      return false;
    }
    if (adminUser.totalRequests > 0 || this.db.usageLogs.length > 0) {
      return false;
    }

    const seedPath = path.join(getProjectRoot(), "config", "admin-stats.seed.json");
    if (!fs.existsSync(seedPath)) {
      return false;
    }

    try {
      const raw = fs.readFileSync(seedPath, "utf-8");
      const parsed = JSON.parse(raw) as {
        adminStats?: {
          totalRequests?: number;
          totalBilledTokens?: number;
          totalSavedTokens?: number;
          totalSavedYuan?: number;
          lastActiveAt?: string | null;
        };
        usageLogs?: UsageRecord[];
      };
      const logs = Array.isArray(parsed.usageLogs) ? parsed.usageLogs : [];
      if (logs.length === 0) return false;

      const reboundLogs: UsageRecord[] = logs.slice(0, this.maxUsageLogs).map((log) => ({
        ...log,
        userId: adminUser.id,
        username: adminUser.username
      }));

      this.db.usageLogs = reboundLogs;
      adminUser.totalRequests =
        typeof parsed.adminStats?.totalRequests === "number"
          ? parsed.adminStats.totalRequests
          : reboundLogs.length;
      adminUser.totalBilledTokens =
        typeof parsed.adminStats?.totalBilledTokens === "number"
          ? parsed.adminStats.totalBilledTokens
          : reboundLogs.reduce((acc, r) => acc + r.inputTokens + r.outputTokens, 0);
      adminUser.totalSavedTokens =
        typeof parsed.adminStats?.totalSavedTokens === "number"
          ? parsed.adminStats.totalSavedTokens
          : reboundLogs.reduce((acc, r) => acc + r.savedTokens, 0);
      adminUser.totalSavedYuan =
        typeof parsed.adminStats?.totalSavedYuan === "number"
          ? round6(parsed.adminStats.totalSavedYuan)
          : round6(reboundLogs.reduce((acc, r) => acc + r.savedYuan, 0));
      adminUser.lastActiveAt =
        parsed.adminStats?.lastActiveAt ?? reboundLogs[0]?.timestamp ?? adminUser.lastActiveAt;

      logger.info("PlatformStore", "Hydrated initial admin statistics from seed", {
        seedPath,
        logs: reboundLogs.length,
        totalRequests: adminUser.totalRequests,
        totalSavedTokens: adminUser.totalSavedTokens
      });
      return true;
    } catch (err) {
      logger.warn("PlatformStore", "Failed to load admin stats seed file", {
        seedPath,
        error: err instanceof Error ? err.message : String(err)
      });
      return false;
    }
  }

  getJwtSecret(): string {
    return process.env.AUTH_JWT_SECRET?.trim() || this.db.jwtSecret;
  }

  getPricingSchedule(): GatewayPricingSchedule {
    return this.pricing;
  }

  onUsage(listener: UsageListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // =========================================================================
  // User Management & Authentication
  // =========================================================================

  registerUser(input: {
    username: string;
    password: string;
    email?: string;
    displayName?: string;
  }): PublicUser {
    const username = input.username.trim().toLowerCase();
    const email = (input.email?.trim() || `${username}@opc.local`).toLowerCase();
    const displayName = input.displayName?.trim() || input.username.trim();

    if (!/^[a-z0-9_.-]{3,32}$/.test(username)) {
      throw new Error("用户名需为 3~32 位字母、数字、下划线或点号");
    }
    if (input.password.length < 6) {
      throw new Error("密码长度不能少于 6 位");
    }
    if (this.usersByUsername.has(username)) {
      throw new Error(`用户名 "${username}" 已被注册`);
    }
    if (this.db.users.some((u) => u.email.toLowerCase() === email)) {
      throw new Error(`邮箱 "${email}" 已被注册`);
    }

    const now = new Date().toISOString();
    const bonus = this.pricing.signupTrialCreditYuan;
    const user: UserRecord = {
      id: `usr_${crypto.randomBytes(6).toString("hex")}`,
      username,
      email,
      displayName,
      role: "user", // Strictly force standard user role on self-registration
      passwordHash: hashPassword(input.password),
      status: "active",
      balanceYuan: bonus,
      grantedBalanceYuan: bonus,
      topupBalanceYuan: 0,
      totalSpentYuan: 0,
      totalRequests: 0,
      totalBilledTokens: 0,
      totalSavedTokens: 0,
      totalSavedYuan: 0,
      createdAt: now,
      lastLoginAt: now,
      lastActiveAt: now,
      subscription: createSubscriptionRecord("starter", 30, "active"),
      profileSettings: { includeBuiltinTools: true }
    };

    this.db.users.push(user);
    this.db.transactions.unshift({
      id: `txn_${crypto.randomBytes(6).toString("hex")}`,
      userId: user.id,
      type: "signup_bonus",
      amountYuan: bonus,
      balanceAfterYuan: bonus,
      operator: "system",
      memo: "新注册用户赠送测试体验金",
      createdAt: now
    });
    this.rebuildIndexes();
    this.persistDb();
    return stripPassword(user);
  }

  authenticateUser(account: string, password: string): PublicUser | null {
    const norm = account.trim().toLowerCase();
    const user =
      this.usersByUsername.get(norm) ??
      this.db.users.find((u) => u.email.toLowerCase() === norm);
    if (!user) return null;
    if (!verifyPassword(password, user.passwordHash)) return null;
    if (user.status !== "active") {
      throw new Error("账号已被管理员停用，请联系管理员");
    }
    user.lastLoginAt = new Date().toISOString();
    this.persistDb();
    return stripPassword(user);
  }

  changePassword(userId: string, oldPassword: string, newPassword: string): void {
    const user = this.usersById.get(userId);
    if (!user) throw new Error("用户不存在");
    if (!verifyPassword(oldPassword, user.passwordHash)) {
      throw new Error("原密码不正确");
    }
    if (newPassword.length < 6) {
      throw new Error("新密码长度不能少于 6 位");
    }
    user.passwordHash = hashPassword(newPassword);
    this.persistDb();
  }

  getUserById(userId: string): PublicUser | null {
    const u = this.usersById.get(userId);
    return u ? stripPassword(u) : null;
  }

  listAllUsers(): Array<
    PublicUser & {
      activeKeyCount: number;
      totalKeyCount: number;
      customServerCount: number;
      mountedToolCount: number;
    }
  > {
    return this.db.users
      .map((u) => {
        const userKeys = this.db.apiKeys.filter((k) => k.userId === u.id);
        const userServers = this.db.customServers.filter((s) => s.ownerUserId === u.id);
        const mountedToolCount = userServers
          .filter((s) => s.enabled)
          .reduce((acc, s) => acc + s.cachedTools.length, 0);
        return {
          ...stripPassword(u),
          activeKeyCount: userKeys.filter((k) => k.status === "active").length,
          totalKeyCount: userKeys.length,
          customServerCount: userServers.length,
          mountedToolCount
        };
      })
      .sort((a, b) => b.totalRequests - a.totalRequests || a.createdAt.localeCompare(b.createdAt));
  }

  getMountedToolCountForUser(userId: string, excludeServerId?: string): number {
    return this.db.customServers
      .filter((s) => s.ownerUserId === userId && s.enabled && s.id !== excludeServerId)
      .reduce((acc, s) => acc + s.cachedTools.length, 0);
  }

  checkMountedToolQuota(
    userId: string,
    incomingToolCount: number,
    excludeServerId?: string
  ): {
    allowed: boolean;
    currentTools: number;
    projectedTools: number;
    maxMountedTools: number | null;
    planId: SubscriptionPlanId;
  } {
    const user = this.usersById.get(userId);
    const planId: SubscriptionPlanId = user?.subscription?.planId ?? "starter";
    const maxMountedTools = getPlanSpec(planId).maxMountedTools;
    const currentTools = this.getMountedToolCountForUser(userId, excludeServerId);
    const projectedTools = currentTools + Math.max(0, incomingToolCount);
    const allowed = maxMountedTools === null || projectedTools <= maxMountedTools;
    return { allowed, currentTools, projectedTools, maxMountedTools, planId };
  }

  isUserSubscriptionActive(userId: string): boolean {
    const user = this.usersById.get(userId);
    if (!user) return false;
    return isSubscriptionCurrentlyActive(user.subscription);
  }

  getUserStorageQuotaBytes(userId: string): number {
    const user = this.usersById.get(userId);
    const planId: SubscriptionPlanId = user?.subscription?.planId ?? "starter";
    return getPlanSpec(planId).storageQuotaMb * 1024 * 1024;
  }

  getUserProfileSettings(userId: string): ProfileSettings {
    const user = this.usersById.get(userId);
    return user?.profileSettings ?? { includeBuiltinTools: true };
  }

  updateUserProfileSettings(userId: string, patch: Partial<ProfileSettings>): PublicUser {
    const user = this.usersById.get(userId);
    if (!user) throw new Error("用户不存在");
    user.profileSettings = {
      includeBuiltinTools:
        typeof patch.includeBuiltinTools === "boolean"
          ? patch.includeBuiltinTools
          : (user.profileSettings?.includeBuiltinTools ?? true)
    };
    this.persistDb();
    return stripPassword(user);
  }

  /**
   * Subscribes, renews, or upgrades a user's monthly tool-tier plan:
   * - Starter (≤ 50 mounted tools): ¥7.9 / month
   * - Pro     (> 50 mounted tools): ¥16.6 / month
   */
  subscribeOrSwitchPlan(params: {
    userId: string;
    planId: SubscriptionPlanId;
    months?: number;
  }): { user: PublicUser; chargeYuan: number; transaction: BalanceTransaction } {
    const user = this.usersById.get(params.userId);
    if (!user) throw new Error("用户不存在");
    if (params.planId !== "starter" && params.planId !== "pro") {
      throw new Error("无效的订阅套餐（仅支持 starter 或 pro）");
    }

    const months = Math.max(1, Math.min(12, Math.floor(params.months ?? 1)));
    const targetSpec = SUBSCRIPTION_PLANS[params.planId];

    // Prevent downgrading to Starter while > 50 tools are enabled
    if (params.planId === "starter") {
      const mountedTools = this.getMountedToolCountForUser(user.id);
      if (mountedTools > (targetSpec.maxMountedTools ?? 50)) {
        throw new Error(
          `当前已启用 ${mountedTools} 个挂载工具，超出基础版 50 工具上限。请先停用部分 MCP 服务，或继续保持专业版（¥16.6/月）。`
        );
      }
    }

    const quote = computeSubscriptionCharge(user.subscription, params.planId, months);
    if (user.balanceYuan + 1e-6 < quote.chargeYuan) {
      throw new Error(
        `账户余额不足（需 ¥${quote.chargeYuan.toFixed(2)}，当前余额 ¥${user.balanceYuan.toFixed(
          2
        )}），请联系管理员充值后再订阅`
      );
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const activeNow = isSubscriptionCurrentlyActive(user.subscription, now.getTime());

    user.balanceYuan = round6(Math.max(0, user.balanceYuan - quote.chargeYuan));
    user.totalSpentYuan = round6(user.totalSpentYuan + quote.chargeYuan);

    let nextStart = nowIso;
    let nextEndMs: number;
    if (quote.isUpgradeDiff) {
      // Preserve existing period start; extend current period end by (months - 1) * 30 days
      nextStart = user.subscription.currentPeriodStart;
      const baseEndMs = Math.max(now.getTime(), Date.parse(user.subscription.currentPeriodEnd));
      nextEndMs = baseEndMs + (months - 1) * 30 * 24 * 60 * 60 * 1000;
    } else if (activeNow && user.subscription.planId === params.planId) {
      // Renewal extends from current period end
      nextStart = user.subscription.currentPeriodStart;
      nextEndMs = Date.parse(user.subscription.currentPeriodEnd) + months * 30 * 24 * 60 * 60 * 1000;
    } else {
      nextEndMs = now.getTime() + months * 30 * 24 * 60 * 60 * 1000;
    }

    user.subscription = {
      planId: targetSpec.id,
      status: "active",
      monthlyPriceYuan: targetSpec.monthlyPriceYuan,
      maxMountedTools: targetSpec.maxMountedTools,
      currentPeriodStart: nextStart,
      currentPeriodEnd: new Date(nextEndMs).toISOString(),
      autoRenew: true,
      updatedAt: nowIso
    };

    const tx: BalanceTransaction = {
      id: `txn_${crypto.randomBytes(6).toString("hex")}`,
      userId: user.id,
      type: quote.isUpgradeDiff ? "plan_upgrade" : "subscription_charge",
      amountYuan: -round4(quote.chargeYuan),
      balanceAfterYuan: round4(user.balanceYuan),
      operator: user.username,
      memo: quote.description,
      createdAt: nowIso
    };
    this.db.transactions.unshift(tx);
    this.persistDb();
    return { user: stripPassword(user), chargeYuan: quote.chargeYuan, transaction: tx };
  }

  adminSetUserSubscription(params: {
    userId: string;
    planId: SubscriptionPlanId;
    status: SubscriptionStatus;
    days?: number;
    operator: string;
    memo?: string;
  }): PublicUser {
    const user = this.usersById.get(params.userId);
    if (!user) throw new Error("目标用户不存在");
    const spec = getPlanSpec(params.planId);
    const now = new Date();
    const days = Math.max(1, Math.min(3650, Math.floor(params.days ?? 30)));
    const endDate =
      params.status === "expired"
        ? new Date(now.getTime() - 60_000)
        : new Date(now.getTime() + days * 24 * 60 * 60 * 1000);

    user.subscription = {
      planId: spec.id,
      status: params.status,
      monthlyPriceYuan: spec.monthlyPriceYuan,
      maxMountedTools: spec.maxMountedTools,
      currentPeriodStart: now.toISOString(),
      currentPeriodEnd: endDate.toISOString(),
      autoRenew: params.status === "active",
      updatedAt: now.toISOString()
    };

    this.db.transactions.unshift({
      id: `txn_${crypto.randomBytes(6).toString("hex")}`,
      userId: user.id,
      type: "admin_plan_grant",
      amountYuan: 0,
      balanceAfterYuan: round4(user.balanceYuan),
      operator: params.operator,
      memo:
        params.memo?.trim() ||
        (params.status === "expired"
          ? `管理员将套餐设为已过期 (${spec.name})`
          : `管理员配置 ${spec.name}（¥${spec.monthlyPriceYuan}/月，有效期 ${days} 天）`),
      createdAt: now.toISOString()
    });
    this.persistDb();
    return stripPassword(user);
  }

  adminAdjustBalance(params: {
    userId: string;
    deltaYuan: number;
    operator: string;
    memo?: string;
  }): PublicUser {
    const user = this.usersById.get(params.userId);
    if (!user) throw new Error("目标用户不存在");
    if (!Number.isFinite(params.deltaYuan) || params.deltaYuan === 0) {
      throw new Error("调整金额必须为非零数字");
    }

    const nextBalance = round6(Math.max(0, user.balanceYuan + params.deltaYuan));
    user.balanceYuan = nextBalance;
    if (params.deltaYuan > 0) {
      user.topupBalanceYuan = round6(user.topupBalanceYuan + params.deltaYuan);
    }

    this.db.transactions.unshift({
      id: `txn_${crypto.randomBytes(6).toString("hex")}`,
      userId: user.id,
      type: params.deltaYuan > 0 ? "admin_topup" : "admin_deduct",
      amountYuan: round4(params.deltaYuan),
      balanceAfterYuan: round4(nextBalance),
      operator: params.operator,
      memo: params.memo?.trim() || (params.deltaYuan > 0 ? "管理员人工充值额度" : "管理员扣减额度"),
      createdAt: new Date().toISOString()
    });
    this.persistDb();
    return stripPassword(user);
  }

  adminSetUserStatus(userId: string, status: UserStatus, actingAdminId: string): PublicUser {
    const user = this.usersById.get(userId);
    if (!user) throw new Error("目标用户不存在");
    if (user.id === actingAdminId) {
      throw new Error("不能停用当前登录的管理员账号");
    }
    user.status = status;
    this.persistDb();
    return stripPassword(user);
  }

  // =========================================================================
  // API Key Management (Bearer Token Auth for /mcp)
  // =========================================================================

  createApiKey(userId: string, name: string): { apiKey: PublicApiKey; secretKey: string } {
    const user = this.usersById.get(userId);
    if (!user) throw new Error("用户不存在");
    const cleanName = name.trim();
    if (!cleanName || cleanName.length > 64) {
      throw new Error("API Key 名称需在 1~64 字符之间");
    }
    const activeCount = this.db.apiKeys.filter((k) => k.userId === userId && k.status === "active").length;
    if (activeCount >= 20) {
      throw new Error("单账户最多同时激活 20 个 API Key");
    }

    const rawSecret = `sk-lmcp-${crypto.randomBytes(24).toString("hex")}`;
    const keyHash = hashApiKey(rawSecret);
    const record: ApiKeyRecord = {
      id: `key_${crypto.randomBytes(6).toString("hex")}`,
      userId,
      name: cleanName,
      keyPrefix: maskApiKey(rawSecret),
      keyHash,
      status: "active",
      totalRequests: 0,
      totalTokens: 0,
      totalCostYuan: 0,
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
      revokedAt: null
    };

    this.db.apiKeys.unshift(record);
    this.keysById.set(record.id, record);
    this.keysByHash.set(record.keyHash, record);
    this.persistDb();

    return { apiKey: stripKeyHash(record), secretKey: rawSecret };
  }

  listApiKeysForUser(userId: string): PublicApiKey[] {
    return this.db.apiKeys.filter((k) => k.userId === userId).map(stripKeyHash);
  }

  listAllApiKeys(): Array<PublicApiKey & { username: string; userRole: UserRole }> {
    return this.db.apiKeys.map((k) => {
      const owner = this.usersById.get(k.userId);
      return {
        ...stripKeyHash(k),
        username: owner?.username ?? "unknown",
        userRole: owner?.role ?? "user"
      };
    });
  }

  revokeApiKey(keyId: string, requesterUserId: string, isAdmin: boolean): PublicApiKey {
    const key = this.keysById.get(keyId);
    if (!key) throw new Error("API Key 不存在");
    if (!isAdmin && key.userId !== requesterUserId) {
      throw new Error("无权操作其他用户的 API Key");
    }
    if (key.status !== "revoked") {
      key.status = "revoked";
      key.revokedAt = new Date().toISOString();
      this.persistDb();
    }
    return stripKeyHash(key);
  }

  /**
   * Validates an incoming Bearer API key (`sk-lmcp-...`) for `/mcp`.
   */
  verifyBearerApiKey(rawBearer: string):
    | { ok: true; user: PublicUser; apiKey: PublicApiKey }
    | { ok: false; httpStatus: 401 | 402 | 403; reason: string } {
    if (!rawBearer) {
      return { ok: false, httpStatus: 401, reason: "Missing Authorization: Bearer <API_KEY> header" };
    }
    const keyHash = hashApiKey(rawBearer);
    const keyRecord = this.keysByHash.get(keyHash);
    if (!keyRecord) {
      return { ok: false, httpStatus: 401, reason: "Invalid API key" };
    }
    if (keyRecord.status !== "active") {
      return { ok: false, httpStatus: 401, reason: "API key has been revoked" };
    }
    const user = this.usersById.get(keyRecord.userId);
    if (!user) {
      return { ok: false, httpStatus: 401, reason: "API key owner account not found" };
    }
    if (user.status !== "active") {
      return { ok: false, httpStatus: 403, reason: "Account is suspended by administrator" };
    }
    if (!isSubscriptionCurrentlyActive(user.subscription)) {
      return {
        ok: false,
        httpStatus: 402,
        reason:
          "Subscription expired. Please renew Starter (¥7.9/mo, ≤50 tools) or Pro (¥16.6/mo, >50 tools) in the console."
      };
    }
    return {
      ok: true,
      user: stripPassword(user),
      apiKey: stripKeyHash(keyRecord)
    };
  }

  // =========================================================================
  // Metered Billing & Usage Analytics (Isolated per User + Global Admin)
  // =========================================================================

  recordMeteredUsage(params: {
    userId: string;
    apiKeyId?: string | null;
    apiKeyName?: string;
    channel: "mcp_http" | "playground" | "api_tool_call";
    action: "search_tools" | "call_tool" | "playground";
    toolId: string;
    serverId: string;
    inputTokens: number;
    cacheHitTokens: number;
    outputTokens: number;
    rawBaselineInputTokens: number;
    rawBaselineOutputTokens: number;
    latencyMs: number;
    status: "ok" | "validation_blocked" | "error";
    note?: string;
  }): UsageRecord | null {
    const user = this.usersById.get(params.userId);
    if (!user) return null;

    const costInput: CostCalculationInput = {
      action: params.action,
      inputTokens: params.inputTokens,
      cacheHitTokens: params.cacheHitTokens,
      outputTokens: params.outputTokens,
      rawBaselineInputTokens: params.rawBaselineInputTokens,
      rawBaselineOutputTokens: params.rawBaselineOutputTokens,
      validationBlocked: params.status === "validation_blocked"
    };
    const cost = calculateUsageCost(costInput, this.pricing);

    const nowDate = new Date();
    const nowIso = nowDate.toISOString();
    const { dateKey, monthKey } = toShanghaiDateParts(nowDate);
    const totalTokens = Math.max(0, params.inputTokens) + Math.max(0, params.outputTokens);

    const record: UsageRecord = {
      id: `usg_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`,
      timestamp: nowIso,
      dateKey,
      monthKey,
      userId: user.id,
      username: user.username,
      apiKeyId: params.apiKeyId ?? null,
      apiKeyName:
        params.apiKeyName ||
        (params.apiKeyId ? this.keysById.get(params.apiKeyId)?.name ?? "API Key" : "Web 控制台实测"),
      channel: params.channel,
      action: params.action,
      toolId: params.toolId,
      serverId: params.serverId,
      inputTokens: Math.max(0, params.inputTokens),
      cacheHitTokens: Math.max(0, params.cacheHitTokens),
      outputTokens: Math.max(0, params.outputTokens),
      rawBaselineTokens: Math.max(0, params.rawBaselineInputTokens) + Math.max(0, params.rawBaselineOutputTokens),
      savedTokens: cost.savedTokens,
      baseCallFeeYuan: cost.baseCallFeeYuan,
      tokenFeeYuan: cost.tokenFeeYuan,
      costYuan: cost.costYuan,
      savedYuan: cost.savedYuan,
      latencyMs: Number(params.latencyMs.toFixed(2)),
      status: params.status,
      note: params.note
    };

    // Deduct user balance and update lifetime aggregates
    user.balanceYuan = round6(Math.max(0, user.balanceYuan - cost.costYuan));
    user.totalSpentYuan = round6(user.totalSpentYuan + cost.costYuan);
    user.totalRequests += 1;
    user.totalBilledTokens += totalTokens;
    user.totalSavedTokens += cost.savedTokens;
    user.totalSavedYuan = round6(user.totalSavedYuan + cost.savedYuan);
    user.lastActiveAt = nowIso;

    // Update API key aggregates if triggered via Bearer API key
    if (params.apiKeyId) {
      const key = this.keysById.get(params.apiKeyId);
      if (key) {
        key.totalRequests += 1;
        key.totalTokens += totalTokens;
        key.totalCostYuan = round6(key.totalCostYuan + cost.costYuan);
        key.lastUsedAt = nowIso;
      }
    }

    this.db.usageLogs.unshift(record);
    if (this.db.usageLogs.length > this.maxUsageLogs) {
      this.db.usageLogs.length = this.maxUsageLogs;
    }

    this.persistDb();

    for (const listener of this.listeners) {
      try {
        listener(record);
      } catch {
        // ignore listener failure
      }
    }
    return record;
  }

  getTransactionsForUser(userId: string, limit = 50): BalanceTransaction[] {
    return this.db.transactions.filter((t) => t.userId === userId).slice(0, limit);
  }

  getUsageSummary(options: {
    userId?: string; // Omit only for admin global view
    month?: string; // YYYY-MM
    apiKeyId?: string; // "all" or specific keyId
  }): UsageSummaryReport {
    const defaultMonth = toShanghaiDateParts(new Date()).monthKey;
    const month = options.month && /^\d{4}-\d{2}$/.test(options.month) ? options.month : defaultMonth;
    const apiKeyFilter = options.apiKeyId && options.apiKeyId !== "all" ? options.apiKeyId : "all";

    const matched = this.db.usageLogs.filter((r) => {
      if (options.userId && r.userId !== options.userId) return false;
      if (r.monthKey !== month) return false;
      if (apiKeyFilter !== "all") {
        if (apiKeyFilter === "__web__") {
          if (r.apiKeyId !== null) return false;
        } else if (r.apiKeyId !== apiKeyFilter) {
          return false;
        }
      }
      return true;
    });

    const days = getDaysInMonth(month);
    const dayMap = new Map<string, DailyUsageBucket>();
    for (const dateKey of days) {
      dayMap.set(dateKey, {
        date: dateKey,
        dayLabel: dateKey.slice(5),
        costYuan: 0,
        savedYuan: 0,
        inputTokens: 0,
        cacheHitTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        rawBaselineTokens: 0,
        savedTokens: 0,
        requests: 0,
        searchRequests: 0,
        callRequests: 0
      });
    }

    const byKeyMap = new Map<
      string,
      {
        apiKeyId: string;
        apiKeyName: string;
        requests: number;
        totalTokens: number;
        savedTokens: number;
        costYuan: number;
        savedYuan: number;
      }
    >();
    const byToolMap = new Map<
      string,
      {
        toolId: string;
        serverId: string;
        requests: number;
        totalTokens: number;
        savedTokens: number;
        costYuan: number;
        totalLatencyMs: number;
      }
    >();

    let costYuan = 0;
    let savedYuan = 0;
    let searchRequests = 0;
    let callRequests = 0;
    let inputTokens = 0;
    let cacheHitTokens = 0;
    let outputTokens = 0;
    let rawBaselineTokens = 0;
    let savedTokens = 0;

    for (const r of matched) {
      const tok = r.inputTokens + r.outputTokens;
      costYuan += r.costYuan;
      savedYuan += r.savedYuan;
      if (r.action === "search_tools") searchRequests += 1;
      else callRequests += 1;
      inputTokens += r.inputTokens;
      cacheHitTokens += r.cacheHitTokens;
      outputTokens += r.outputTokens;
      rawBaselineTokens += r.rawBaselineTokens;
      savedTokens += r.savedTokens;

      const bucket = dayMap.get(r.dateKey);
      if (bucket) {
        bucket.costYuan = round6(bucket.costYuan + r.costYuan);
        bucket.savedYuan = round6(bucket.savedYuan + r.savedYuan);
        bucket.inputTokens += r.inputTokens;
        bucket.cacheHitTokens += r.cacheHitTokens;
        bucket.outputTokens += r.outputTokens;
        bucket.totalTokens += tok;
        bucket.rawBaselineTokens += r.rawBaselineTokens;
        bucket.savedTokens += r.savedTokens;
        bucket.requests += 1;
        if (r.action === "search_tools") bucket.searchRequests += 1;
        else bucket.callRequests += 1;
      }

      const kId = r.apiKeyId ?? "__web__";
      const kEntry = byKeyMap.get(kId) ?? {
        apiKeyId: kId,
        apiKeyName: r.apiKeyName,
        requests: 0,
        totalTokens: 0,
        savedTokens: 0,
        costYuan: 0,
        savedYuan: 0
      };
      kEntry.requests += 1;
      kEntry.totalTokens += tok;
      kEntry.savedTokens += r.savedTokens;
      kEntry.costYuan = round6(kEntry.costYuan + r.costYuan);
      kEntry.savedYuan = round6(kEntry.savedYuan + r.savedYuan);
      byKeyMap.set(kId, kEntry);

      const tEntry = byToolMap.get(r.toolId) ?? {
        toolId: r.toolId,
        serverId: r.serverId,
        requests: 0,
        totalTokens: 0,
        savedTokens: 0,
        costYuan: 0,
        totalLatencyMs: 0
      };
      tEntry.requests += 1;
      tEntry.totalTokens += tok;
      tEntry.savedTokens += r.savedTokens;
      tEntry.costYuan = round6(tEntry.costYuan + r.costYuan);
      tEntry.totalLatencyMs += r.latencyMs;
      byToolMap.set(r.toolId, tEntry);
    }

    return {
      month,
      apiKeyId: apiKeyFilter,
      totals: {
        costYuan: round6(costYuan),
        savedYuan: round6(savedYuan),
        requests: matched.length,
        searchRequests,
        callRequests,
        inputTokens,
        cacheHitTokens,
        outputTokens,
        totalTokens: inputTokens + outputTokens,
        rawBaselineTokens,
        savedTokens,
        compressionRatePct:
          rawBaselineTokens > 0 ? Number(((savedTokens / rawBaselineTokens) * 100).toFixed(1)) : 0,
        cacheHitRatePct: inputTokens > 0 ? Number(((cacheHitTokens / inputTokens) * 100).toFixed(1)) : 0
      },
      dailySeries: Array.from(dayMap.values()),
      byApiKey: Array.from(byKeyMap.values()).sort(
        (a, b) => b.requests - a.requests || b.savedTokens - a.savedTokens
      ),
      byTool: Array.from(byToolMap.values())
        .map((t) => ({
          toolId: t.toolId,
          serverId: t.serverId,
          requests: t.requests,
          totalTokens: t.totalTokens,
          savedTokens: t.savedTokens,
          costYuan: t.costYuan,
          avgLatencyMs: t.requests > 0 ? Number((t.totalLatencyMs / t.requests).toFixed(1)) : 0
        }))
        .sort((a, b) => b.requests - a.requests)
        .slice(0, 30),
      recentLogs: matched.slice(0, 50)
    };
  }

  getAdminLogs(filters?: { userId?: string; toolId?: string; limit?: number }): UsageRecord[] {
    const limit = Math.max(1, Math.min(200, filters?.limit ?? 80));
    return this.db.usageLogs
      .filter((r) => {
        if (filters?.userId && r.userId !== filters.userId) return false;
        if (filters?.toolId && !r.toolId.toLowerCase().includes(filters.toolId.toLowerCase())) return false;
        return true;
      })
      .slice(0, limit);
  }

  getAdminOverview(month?: string) {
    const summary = this.getUsageSummary({ month });
    const users = this.listAllUsers();
    const activeKeys = this.db.apiKeys.filter((k) => k.status === "active").length;
    const totalBalanceYuan = round4(users.reduce((acc, u) => acc + u.balanceYuan, 0));
    const totalLifetimeSpentYuan = round4(users.reduce((acc, u) => acc + u.totalSpentYuan, 0));
    const totalLifetimeRequests = users.reduce((acc, u) => acc + u.totalRequests, 0);
    const totalLifetimeSavedTokens = users.reduce((acc, u) => acc + u.totalSavedTokens, 0);

    return {
      month: summary.month,
      teamStats: {
        totalUsers: users.length,
        standardUsers: users.filter((u) => u.role === "user").length,
        activeUsers: users.filter((u) => u.status === "active").length,
        activeApiKeys: activeKeys,
        totalApiKeys: this.db.apiKeys.length,
        totalCustomServers: this.db.customServers.length,
        totalBalanceYuan,
        totalLifetimeSpentYuan,
        totalLifetimeRequests,
        totalLifetimeSavedTokens
      },
      monthlySummary: summary
    };
  }

  // =========================================================================
  // User-Isolated Custom MCP Server Registry (stdio & http, Bearer & OAuth)
  // =========================================================================

  private getCredentialKey(): Buffer {
    const seed = process.env.CREDENTIAL_ENCRYPTION_KEY?.trim() || this.getJwtSecret();
    return deriveCipherKey(seed);
  }

  private encryptAuthConfig(auth: CustomServerAuthConfig): CustomServerAuthConfig {
    const key = this.getCredentialKey();
    const copy: CustomServerAuthConfig = {
      type: auth.type,
      bearerHeaderName: auth.bearerHeaderName,
      bearerPrefix: auth.bearerPrefix,
      bearerEnvVar: auth.bearerEnvVar
    };
    if (auth.bearerToken) {
      copy.bearerToken = encryptSecret(auth.bearerToken, key);
    }
    if (auth.oauth) {
      copy.oauth = {
        grantType: auth.oauth.grantType,
        authorizationUrl: auth.oauth.authorizationUrl,
        tokenUrl: auth.oauth.tokenUrl,
        registrationUrl: auth.oauth.registrationUrl,
        resource: auth.oauth.resource,
        clientId: auth.oauth.clientId,
        clientSecret: encryptSecret(auth.oauth.clientSecret, key),
        scope: auth.oauth.scope,
        audience: auth.oauth.audience,
        redirectUri: auth.oauth.redirectUri,
        accessToken: encryptSecret(auth.oauth.accessToken, key),
        refreshToken: encryptSecret(auth.oauth.refreshToken, key),
        tokenType: auth.oauth.tokenType,
        expiresAt: auth.oauth.expiresAt ?? null,
        oauthEnvVar: auth.oauth.oauthEnvVar
      };
    }
    return copy;
  }

  private decryptServerRecord(raw: CustomMcpServerRecord): CustomMcpServerRecord {
    const key = this.getCredentialKey();
    const decryptMap = (m?: Record<string, string>): Record<string, string> | undefined => {
      if (!m) return undefined;
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(m)) {
        out[k] = decryptSecret(v, key) ?? "";
      }
      return out;
    };

    return {
      ...raw,
      args: raw.args ? [...raw.args] : undefined,
      env: decryptMap(raw.env),
      headers: decryptMap(raw.headers),
      cachedTools: raw.cachedTools.map((t) => ({ ...t })),
      auth: {
        type: raw.auth.type,
        bearerToken: decryptSecret(raw.auth.bearerToken, key),
        bearerHeaderName: raw.auth.bearerHeaderName,
        bearerPrefix: raw.auth.bearerPrefix,
        bearerEnvVar: raw.auth.bearerEnvVar,
        oauth: raw.auth.oauth
          ? {
              ...raw.auth.oauth,
              clientSecret: decryptSecret(raw.auth.oauth.clientSecret, key),
              accessToken: decryptSecret(raw.auth.oauth.accessToken, key),
              refreshToken: decryptSecret(raw.auth.oauth.refreshToken, key)
            }
          : undefined
      }
    };
  }

  private encryptRecordMap(m?: Record<string, string>): Record<string, string> | undefined {
    if (!m) return undefined;
    const key = this.getCredentialKey();
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(m)) {
      const cleanK = k.trim();
      if (!cleanK) continue;
      out[cleanK] = SENSITIVE_KEY_RE.test(cleanK) ? (encryptSecret(v, key) ?? "") : v;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  }

  sanitizeCustomServer(raw: CustomMcpServerRecord): PublicCustomMcpServer {
    const dec = this.decryptServerRecord(raw);
    let oauthPublic: PublicCustomMcpServer["auth"]["oauth"];
    if (dec.auth.oauth) {
      const oa = dec.auth.oauth;
      let status: OAuthConnectionStatus = "unconfigured";
      const configured =
        oa.grantType === "client_credentials"
          ? Boolean(oa.tokenUrl && oa.clientId && oa.clientSecret)
          : Boolean(dec.url || (oa.authorizationUrl && oa.tokenUrl && oa.clientId));
      if (configured) {
        if (oa.accessToken) {
          const expMs = oa.expiresAt ? Date.parse(oa.expiresAt) : null;
          status = expMs !== null && Number.isFinite(expMs) && expMs <= Date.now() ? "expired" : "connected";
        } else {
          status = "needs_auth";
        }
      }
      oauthPublic = {
        grantType: oa.grantType,
        authorizationUrl: oa.authorizationUrl,
        tokenUrl: oa.tokenUrl,
        registrationUrl: oa.registrationUrl,
        resource: oa.resource,
        clientId: oa.clientId,
        hasClientSecret: Boolean(oa.clientSecret),
        scope: oa.scope,
        audience: oa.audience,
        redirectUri: oa.redirectUri,
        oauthEnvVar: oa.oauthEnvVar,
        status,
        hasRefreshToken: Boolean(oa.refreshToken),
        expiresAt: oa.expiresAt ?? null
      };
    }

    return {
      id: dec.id,
      ownerUserId: dec.ownerUserId,
      slug: dec.slug,
      name: dec.name,
      description: dec.description,
      domain: dec.domain,
      transport: dec.transport,
      enabled: dec.enabled,
      command: dec.command,
      args: dec.args,
      cwd: dec.cwd,
      env: maskRecordValues(dec.env),
      idleTtlMs: dec.idleTtlMs,
      packageId: dec.packageId,
      profileRelativeCwd: dec.profileRelativeCwd,
      url: dec.url,
      httpProtocol: dec.httpProtocol,
      headers: maskRecordValues(dec.headers),
      auth: {
        type: dec.auth.type,
        hasBearerToken: Boolean(dec.auth.bearerToken),
        bearerTokenMasked: maskSecretValue(dec.auth.bearerToken),
        bearerHeaderName: dec.auth.bearerHeaderName,
        bearerPrefix: dec.auth.bearerPrefix,
        bearerEnvVar: dec.auth.bearerEnvVar,
        oauth: oauthPublic
      },
      toolCount: dec.cachedTools.length,
      tools: dec.cachedTools.map((t) => ({
        toolId: `${dec.slug}__${t.name}`,
        name: t.name,
        description: t.description,
        requiredParams: Array.isArray(t.inputSchema?.required) ? t.inputSchema.required : []
      })),
      lastSyncAt: dec.lastSyncAt,
      lastError: dec.lastError,
      callCount: dec.callCount,
      createdAt: dec.createdAt,
      updatedAt: dec.updatedAt
    };
  }

  private validateAndNormalizeAuth(
    inputAuth: CustomServerAuthConfig | undefined,
    existing?: CustomServerAuthConfig
  ): CustomServerAuthConfig {
    const type = inputAuth?.type ?? existing?.type ?? "none";
    if (type !== "none" && type !== "bearer" && type !== "oauth") {
      throw new Error("auth.type 必须为 none、bearer 或 oauth");
    }

    if (type === "none") {
      return { type: "none" };
    }

    if (type === "bearer") {
      const token =
        inputAuth?.bearerToken !== undefined && inputAuth.bearerToken.trim() !== ""
          ? inputAuth.bearerToken.trim()
          : existing?.bearerToken;
      if (!token) {
        throw new Error("Bearer 鉴权模式必须填写 Bearer Token");
      }
      return {
        type: "bearer",
        bearerToken: token,
        bearerHeaderName: inputAuth?.bearerHeaderName?.trim() || existing?.bearerHeaderName || "Authorization",
        bearerPrefix:
          inputAuth?.bearerPrefix !== undefined
            ? inputAuth.bearerPrefix.trim()
            : (existing?.bearerPrefix ?? "Bearer"),
        bearerEnvVar: inputAuth?.bearerEnvVar?.trim() || existing?.bearerEnvVar || "MCP_BEARER_TOKEN"
      };
    }

    // OAuth 2.0 / 2.1
    const inOa = inputAuth?.oauth;
    const prevOa = existing?.oauth;
    const grantType = inOa?.grantType ?? prevOa?.grantType ?? "authorization_code";
    if (grantType !== "authorization_code" && grantType !== "client_credentials") {
      throw new Error("OAuth grantType 必须为 authorization_code 或 client_credentials");
    }

    const tokenUrl = inOa?.tokenUrl?.trim() ?? prevOa?.tokenUrl ?? "";
    const authorizationUrl = inOa?.authorizationUrl?.trim() ?? prevOa?.authorizationUrl ?? "";
    const clientId = inOa?.clientId?.trim() ?? prevOa?.clientId ?? "";
    const clientSecret =
      inOa?.clientSecret !== undefined && inOa.clientSecret.trim() !== ""
        ? inOa.clientSecret.trim()
        : prevOa?.clientSecret;

    if (tokenUrl) {
      try {
        new URL(tokenUrl);
      } catch {
        throw new Error("OAuth Token URL 格式不正确");
      }
    }
    if (authorizationUrl) {
      try {
        new URL(authorizationUrl);
      } catch {
        throw new Error("OAuth Authorization URL 格式不正确");
      }
    }

    return {
      type: "oauth",
      oauth: {
        grantType,
        authorizationUrl: authorizationUrl || undefined,
        tokenUrl: tokenUrl || undefined,
        registrationUrl: inOa?.registrationUrl?.trim() || prevOa?.registrationUrl || undefined,
        resource: inOa?.resource?.trim() || prevOa?.resource || undefined,
        clientId: clientId || undefined,
        clientSecret,
        scope: inOa?.scope !== undefined ? inOa.scope.trim() || undefined : prevOa?.scope,
        audience: inOa?.audience !== undefined ? inOa.audience.trim() || undefined : prevOa?.audience,
        redirectUri: inOa?.redirectUri !== undefined ? inOa.redirectUri.trim() || undefined : prevOa?.redirectUri,
        oauthEnvVar: inOa?.oauthEnvVar?.trim() || prevOa?.oauthEnvVar || "MCP_OAUTH_ACCESS_TOKEN",
        accessToken: prevOa?.accessToken,
        refreshToken: prevOa?.refreshToken,
        tokenType: prevOa?.tokenType,
        expiresAt: prevOa?.expiresAt ?? null
      }
    };
  }

  listCustomServersForUser(userId: string): PublicCustomMcpServer[] {
    return this.db.customServers
      .filter((s) => s.ownerUserId === userId)
      .map((s) => this.sanitizeCustomServer(s));
  }

  getInternalCustomServersForUser(userId: string): CustomMcpServerRecord[] {
    return this.db.customServers
      .filter((s) => s.ownerUserId === userId)
      .map((s) => this.decryptServerRecord(s));
  }

  getAllInternalCustomServers(): CustomMcpServerRecord[] {
    return this.db.customServers.map((s) => this.decryptServerRecord(s));
  }

  getInternalCustomServerById(serverId: string, ownerUserId: string): CustomMcpServerRecord | null {
    const found = this.db.customServers.find((s) => s.id === serverId && s.ownerUserId === ownerUserId);
    return found ? this.decryptServerRecord(found) : null;
  }

  listAllCustomServersForAdmin(): Array<PublicCustomMcpServer & { ownerUsername: string }> {
    return this.db.customServers.map((s) => {
      const owner = this.usersById.get(s.ownerUserId);
      return {
        ...this.sanitizeCustomServer(s),
        ownerUsername: owner?.username ?? "unknown"
      };
    });
  }

  createCustomServer(
    ownerUserId: string,
    input: {
      name: string;
      slug?: string;
      description?: string;
      domain?: OpcDomain;
      transport: CustomServerTransport;
      enabled?: boolean;
      command?: string;
      args?: string[];
      cwd?: string;
      env?: Record<string, string>;
      idleTtlMs?: number;
      packageId?: string;
      profileRelativeCwd?: string;
      url?: string;
      httpProtocol?: "streamable-http" | "sse";
      headers?: Record<string, string>;
      auth?: CustomServerAuthConfig;
    }
  ): CustomMcpServerRecord {
    if (!this.usersById.has(ownerUserId)) {
      throw new Error("用户不存在");
    }
    const existingForUser = this.db.customServers.filter((s) => s.ownerUserId === ownerUserId);
    if (existingForUser.length >= 20) {
      throw new Error("单个账户最多托管 20 个自定义 MCP 服务");
    }

    const name = input.name.trim();
    if (!name || name.length > 64) {
      throw new Error("服务名称需在 1~64 字符之间");
    }

    let slug = normalizeSlug(input.slug || name);
    if (!slug || slug.length < 2) {
      slug = `srv_${crypto.randomBytes(3).toString("hex")}`;
    }
    if (RESERVED_BUILTIN_SLUGS.has(slug)) {
      if (input.slug?.trim()) {
        throw new Error(`工具前缀 "${slug}" 与内置工具库冲突，请改用其他前缀（如 my_${slug}）`);
      }
      slug = `my_${slug}`.slice(0, 32);
    }
    if (existingForUser.some((s) => s.slug === slug)) {
      if (input.slug?.trim()) {
        throw new Error(`您的账户下已存在前缀为 "${slug}" 的托管服务，请更换前缀`);
      }
      slug = `${slug.slice(0, 26)}_${crypto.randomBytes(2).toString("hex")}`;
    }

    const transport = input.transport;
    if (transport !== "stdio" && transport !== "http") {
      throw new Error("transport 必须为 stdio 或 http");
    }

    let command: string | undefined;
    let args: string[] | undefined;
    let cwd: string | undefined;
    let url: string | undefined;

    if (transport === "stdio") {
      command = input.command ? stripOuterQuotes(input.command) : "";
      if (!command) throw new Error("stdio 托管模式必须填写启动命令 (command)");
      args = Array.isArray(input.args) ? input.args.map((a) => stripOuterQuotes(String(a))) : [];
      cwd = input.cwd?.trim() ? stripOuterQuotes(input.cwd) : undefined;

      // If user pasted a local MCP project directory directly into command, auto-resolve its launcher!
      if (fs.existsSync(command) && fs.statSync(command).isDirectory()) {
        const inspected = inspectLocalStdioDirectory(command);
        command = inspected.command;
        if (args.length === 0) args = inspected.args;
        if (!cwd) cwd = inspected.cwd;
      }
    } else {
      url = input.url?.trim();
      if (!url) throw new Error("http 托管模式必须填写 MCP 端点 URL");
      try {
        const u = new URL(url);
        if (u.protocol !== "http:" && u.protocol !== "https:") {
          throw new Error("HTTP 端点仅支持 http:// 或 https:// 协议");
        }
      } catch (err) {
        throw new Error(err instanceof Error ? err.message : "MCP 端点 URL 格式不正确");
      }
    }

    const validatedAuth = this.validateAndNormalizeAuth(input.auth);
    const now = new Date().toISOString();
    const idleTtlMs = Math.max(10_000, Math.min(30 * 60_000, Number(input.idleTtlMs) || 300_000));

    const record: CustomMcpServerRecord = {
      id: `usv_${crypto.randomBytes(6).toString("hex")}`,
      ownerUserId,
      slug,
      name,
      description: input.description?.trim() || `${transport.toUpperCase()} 自定义托管 MCP 服务`,
      domain: input.domain ?? "dev",
      transport,
      enabled: input.enabled !== false,
      command,
      args,
      cwd,
      env: this.encryptRecordMap(input.env),
      idleTtlMs,
      packageId: input.packageId?.trim() || undefined,
      profileRelativeCwd: input.profileRelativeCwd?.trim() || undefined,
      url,
      httpProtocol: transport === "http" ? (input.httpProtocol ?? "streamable-http") : undefined,
      headers: this.encryptRecordMap(input.headers),
      auth: this.encryptAuthConfig(validatedAuth),
      cachedTools: [],
      lastSyncAt: null,
      lastError: null,
      callCount: 0,
      createdAt: now,
      updatedAt: now
    };

    this.db.customServers.unshift(record);
    this.persistDb();
    return this.decryptServerRecord(record);
  }

  updateCustomServer(
    serverId: string,
    ownerUserId: string,
    patch: {
      name?: string;
      description?: string;
      domain?: OpcDomain;
      enabled?: boolean;
      command?: string;
      args?: string[];
      cwd?: string;
      env?: Record<string, string>;
      idleTtlMs?: number;
      packageId?: string;
      profileRelativeCwd?: string;
      url?: string;
      httpProtocol?: "streamable-http" | "sse";
      headers?: Record<string, string>;
      auth?: CustomServerAuthConfig;
    }
  ): CustomMcpServerRecord {
    const idx = this.db.customServers.findIndex((s) => s.id === serverId && s.ownerUserId === ownerUserId);
    if (idx === -1) {
      throw new Error("未找到对应的自定义 MCP 服务或无权限修改");
    }

    const current = this.decryptServerRecord(this.db.customServers[idx]);
    const nextName = patch.name !== undefined ? patch.name.trim() : current.name;
    if (!nextName || nextName.length > 64) {
      throw new Error("服务名称需在 1~64 字符之间");
    }

    let nextCommand = current.command;
    let nextArgs = current.args;
    let nextCwd = current.cwd;
    let nextUrl = current.url;
    let nextHttpProtocol = current.httpProtocol;

    if (current.transport === "stdio") {
      if (patch.command !== undefined) {
        const cleaned = stripOuterQuotes(patch.command);
        if (!cleaned) throw new Error("command 不能为空");
        nextCommand = cleaned;
      }
      if (patch.args !== undefined) {
        nextArgs = patch.args.map((a) => stripOuterQuotes(String(a)));
      }
      if (patch.cwd !== undefined) {
        nextCwd = patch.cwd.trim() ? stripOuterQuotes(patch.cwd) : undefined;
      }
      if (nextCommand && fs.existsSync(nextCommand) && fs.statSync(nextCommand).isDirectory()) {
        const inspected = inspectLocalStdioDirectory(nextCommand);
        nextCommand = inspected.command;
        if (!nextArgs || nextArgs.length === 0) nextArgs = inspected.args;
        if (!nextCwd) nextCwd = inspected.cwd;
      }
    } else {
      if (patch.url !== undefined) {
        const cleanUrl = patch.url.trim();
        try {
          const u = new URL(cleanUrl);
          if (u.protocol !== "http:" && u.protocol !== "https:") {
            throw new Error("仅支持 http:// 或 https://");
          }
        } catch {
          throw new Error("MCP 端点 URL 格式不正确");
        }
        nextUrl = cleanUrl;
      }
      if (patch.httpProtocol !== undefined) {
        nextHttpProtocol = patch.httpProtocol;
      }
    }

    // Merge env / headers while preserving masked placeholder values ("••••••••")
    const mergeMap = (
      prev: Record<string, string> | undefined,
      incoming: Record<string, string> | undefined
    ): Record<string, string> | undefined => {
      if (incoming === undefined) return prev;
      const merged: Record<string, string> = {};
      for (const [k, v] of Object.entries(incoming)) {
        const cleanK = k.trim();
        if (!cleanK) continue;
        if (v === "••••••••" && prev && prev[cleanK] !== undefined) {
          merged[cleanK] = prev[cleanK];
        } else {
          merged[cleanK] = v;
        }
      }
      return merged;
    };

    const nextAuth = patch.auth
      ? this.validateAndNormalizeAuth(patch.auth, current.auth)
      : current.auth;

    const nextEnabled = patch.enabled !== undefined ? patch.enabled : current.enabled;
    if (nextEnabled && current.cachedTools.length > 0) {
      const quota = this.checkMountedToolQuota(ownerUserId, current.cachedTools.length, serverId);
      if (!quota.allowed) {
        throw new Error(
          `启用该服务后您的挂载工具总数将达 ${quota.projectedTools} 个，超出基础版（¥7.9/月）${quota.maxMountedTools} 个工具上限，请升级专业版（¥16.6/月）`
        );
      }
    }

    const updatedRaw: CustomMcpServerRecord = {
      ...this.db.customServers[idx],
      name: nextName,
      description: patch.description !== undefined ? patch.description.trim() : current.description,
      domain: patch.domain ?? current.domain,
      enabled: nextEnabled,
      command: nextCommand,
      args: nextArgs,
      cwd: nextCwd,
      env: this.encryptRecordMap(mergeMap(current.env, patch.env)),
      idleTtlMs:
        patch.idleTtlMs !== undefined
          ? Math.max(10_000, Math.min(30 * 60_000, Number(patch.idleTtlMs) || 300_000))
          : current.idleTtlMs,
      packageId: patch.packageId !== undefined ? (patch.packageId.trim() || undefined) : current.packageId,
      profileRelativeCwd:
        patch.profileRelativeCwd !== undefined
          ? (patch.profileRelativeCwd.trim() || undefined)
          : current.profileRelativeCwd,
      url: nextUrl,
      httpProtocol: nextHttpProtocol,
      headers: this.encryptRecordMap(mergeMap(current.headers, patch.headers)),
      auth: this.encryptAuthConfig(nextAuth),
      updatedAt: new Date().toISOString()
    };

    this.db.customServers[idx] = updatedRaw;
    this.persistDb();
    return this.decryptServerRecord(updatedRaw);
  }

  deleteCustomServer(serverId: string, requesterUserId: string, isAdmin: boolean): CustomMcpServerRecord {
    const idx = this.db.customServers.findIndex((s) => s.id === serverId);
    if (idx === -1) {
      throw new Error("自定义 MCP 服务不存在");
    }
    const target = this.db.customServers[idx];
    if (!isAdmin && target.ownerUserId !== requesterUserId) {
      throw new Error("无权删除其他用户的自定义 MCP 服务");
    }
    const [removed] = this.db.customServers.splice(idx, 1);
    this.persistDb();
    return this.decryptServerRecord(removed);
  }

  updateCustomServerSyncResult(
    serverId: string,
    ownerUserId: string,
    result: {
      cachedTools?: ConfiguredCachedTool[];
      lastSyncAt?: string;
      lastError: string | null;
      enabled?: boolean;
    }
  ): CustomMcpServerRecord | null {
    const target = this.db.customServers.find((s) => s.id === serverId && s.ownerUserId === ownerUserId);
    if (!target) return null;
    if (result.cachedTools !== undefined) {
      target.cachedTools = result.cachedTools;
    }
    if (result.lastSyncAt !== undefined) {
      target.lastSyncAt = result.lastSyncAt;
    }
    if (result.enabled !== undefined) {
      target.enabled = result.enabled;
    }
    target.lastError = result.lastError;
    target.updatedAt = new Date().toISOString();
    this.persistDb();
    return this.decryptServerRecord(target);
  }

  updateCustomServerOAuthConfig(
    serverId: string,
    ownerUserId: string,
    patch: Partial<CustomServerOAuthConfig>
  ): CustomMcpServerRecord | null {
    const target = this.db.customServers.find((s) => s.id === serverId && s.ownerUserId === ownerUserId);
    if (!target) return null;
    if (target.auth.type !== "oauth" || !target.auth.oauth) {
      target.auth = { type: "oauth", oauth: { grantType: "authorization_code" } };
    }
    const key = this.getCredentialKey();
    const oa = target.auth.oauth!;
    if (patch.grantType !== undefined) oa.grantType = patch.grantType;
    if (patch.authorizationUrl !== undefined) oa.authorizationUrl = patch.authorizationUrl;
    if (patch.tokenUrl !== undefined) oa.tokenUrl = patch.tokenUrl;
    if (patch.registrationUrl !== undefined) oa.registrationUrl = patch.registrationUrl;
    if (patch.resource !== undefined) oa.resource = patch.resource;
    if (patch.clientId !== undefined) oa.clientId = patch.clientId;
    if (patch.clientSecret !== undefined) oa.clientSecret = encryptSecret(patch.clientSecret, key);
    if (patch.scope !== undefined) oa.scope = patch.scope;
    if (patch.audience !== undefined) oa.audience = patch.audience;
    if (patch.redirectUri !== undefined) oa.redirectUri = patch.redirectUri;
    target.updatedAt = new Date().toISOString();
    this.persistDb();
    return this.decryptServerRecord(target);
  }

  updateCustomServerOAuthTokens(
    serverId: string,
    ownerUserId: string,
    tokens: {
      accessToken: string | undefined;
      refreshToken?: string | undefined;
      tokenType?: string;
      expiresAt: string | null;
    } | null
  ): CustomMcpServerRecord | null {
    const target = this.db.customServers.find((s) => s.id === serverId && s.ownerUserId === ownerUserId);
    if (!target || !target.auth.oauth) return null;

    const key = this.getCredentialKey();
    if (tokens === null) {
      target.auth.oauth.accessToken = undefined;
      target.auth.oauth.refreshToken = undefined;
      target.auth.oauth.expiresAt = null;
    } else {
      target.auth.oauth.accessToken = encryptSecret(tokens.accessToken, key);
      if (tokens.refreshToken !== undefined) {
        target.auth.oauth.refreshToken = encryptSecret(tokens.refreshToken, key);
      }
      if (tokens.tokenType) {
        target.auth.oauth.tokenType = tokens.tokenType;
      }
      target.auth.oauth.expiresAt = tokens.expiresAt;
    }
    target.updatedAt = new Date().toISOString();
    this.persistDb();
    return this.decryptServerRecord(target);
  }

  incrementCustomServerCallCount(serverId: string, ownerUserId: string): void {
    const target = this.db.customServers.find((s) => s.id === serverId && s.ownerUserId === ownerUserId);
    if (!target) return;
    target.callCount += 1;
    this.persistDb();
  }
}
