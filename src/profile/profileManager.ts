import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import AdmZip from "adm-zip";
import * as tar from "tar";
import { getProjectRoot } from "../config/loadConfig.js";
import { stripOuterQuotes } from "../pool/stdioResolver.js";
import type {
  ProfilePackageFormat,
  ProfilePackageRecord,
  ProfilePackageRuntime
} from "../types.js";
import { logger } from "../utils/logger.js";

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{3,64}$/;
const MAX_UPLOAD_MB = Math.max(50, Number(process.env.PROFILE_MAX_UPLOAD_MB) || 300);
export const MAX_PROFILE_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
const MAX_FILES_PER_PACKAGE = 35_000;
const INSTALL_TIMEOUT_MS = 120_000;

const ALLOWED_STANDARD_STDIO_COMMANDS = new Set([
  "node",
  "npx",
  "npm",
  "python",
  "python3",
  "uv",
  "uvx",
  "deno",
  "bun"
]);

const SAFE_BASE_ENV_KEYS = [
  "PATH",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TZ",
  "NODE_ENV",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "NODE_EXTRA_CA_CERTS",
  // Windows runtime essentials
  "SYSTEMROOT",
  "SystemRoot",
  "WINDIR",
  "COMSPEC",
  "ComSpec",
  "PATHEXT",
  "NUMBER_OF_PROCESSORS",
  "OS"
];

function toSafeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32);
}

function assertSafeId(value: string, label: string): void {
  if (!SAFE_ID_RE.test(value)) {
    throw new Error(`非法的 ${label}: ${value}`);
  }
}

function isPathInside(parentDir: string, candidatePath: string): boolean {
  const rel = path.relative(path.resolve(parentDir), path.resolve(candidatePath));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function sanitizeArchiveEntryPath(rawEntry: string): string | null {
  const normalized = rawEntry.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!normalized || normalized.endsWith("/")) return null;
  const parts = normalized.split("/").filter((p) => p.length > 0 && p !== ".");
  if (parts.length === 0) return null;
  for (const part of parts) {
    if (part === ".." || part.includes("\0")) {
      throw new Error(`压缩包包含危险路径穿越条目: ${rawEntry}`);
    }
  }
  // Ignore macOS AppleDouble junk and bulky .git metadata directories
  if (parts[0] === "__MACOSX" || parts.includes(".git")) return null;
  return parts.join("/");
}

function computeDirStats(dirPath: string): { bytes: number; files: number } {
  if (!fs.existsSync(dirPath)) return { bytes: 0, files: 0 };
  let bytes = 0;
  let files = 0;
  const stack = [dirPath];
  while (stack.length > 0) {
    const curr = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(curr, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(curr, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        try {
          bytes += fs.statSync(full).size;
          files += 1;
        } catch {
          // ignore race
        }
      }
    }
  }
  return { bytes, files };
}

function detectLinuxBwrapBinary(): string | null {
  if (process.platform !== "linux") return null;
  try {
    const out = execFileSync("which", ["bwrap"], {
      encoding: "utf8",
      timeout: 2000,
      stdio: ["ignore", "pipe", "ignore"]
    }).trim();
    return out || null;
  } catch {
    return null;
  }
}

export interface ProfileStdioSpawnPlan {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  isolatedWithBwrap: boolean;
}

/**
 * Per-User Isolated Profile & MCP Package Manager.
 *
 * Directory layout per user:
 *   data/profiles/<userId>/
 *     ├── packages/<pkgId>/       # Uploaded & safely extracted MCP archives / scripts
 *     ├── runtime/
 *     │   ├── home/               # Isolated HOME / USERPROFILE
 *     │   ├── config/             # Isolated XDG_CONFIG_HOME
 *     │   ├── cache/              # Isolated XDG_CACHE_HOME / npm / uv / pip cache
 *     │   └── tmp/                # Isolated TMPDIR
 *     └── workspace/              # User private scratch workspace
 *
 * On Linux production hosts, automatically supports Bubblewrap (`bwrap`) mount/PID namespace
 * sandboxing when installed, plus strict env sanitization, path jail, and command allowlist.
 */
export class ProfileManager {
  private readonly profilesRoot: string;
  private readonly linuxBwrapPath: string | null;
  private readonly bwrapEnabled: boolean;

  constructor(options?: { profilesRoot?: string }) {
    const root = getProjectRoot();
    this.profilesRoot = options?.profilesRoot
      ? path.resolve(options.profilesRoot)
      : path.join(root, "data", "profiles");
    fs.mkdirSync(this.profilesRoot, { recursive: true });

    this.linuxBwrapPath = detectLinuxBwrapBinary();
    const envFlag = (process.env.ENABLE_LINUX_BWRAP ?? "auto").trim().toLowerCase();
    this.bwrapEnabled =
      process.platform === "linux" &&
      this.linuxBwrapPath !== null &&
      envFlag !== "false" &&
      envFlag !== "0" &&
      envFlag !== "off";

    logger.info("ProfileManager", "Per-user isolated profile manager initialized", {
      profilesRoot: this.profilesRoot,
      platform: process.platform,
      linuxBwrapAvailable: Boolean(this.linuxBwrapPath),
      linuxBwrapEnabled: this.bwrapEnabled
    });
  }

  getPlatformInfo(): {
    platform: string;
    isolationLevel: "linux_bwrap_namespace" | "profile_workspace_sandbox";
    linuxBwrapAvailable: boolean;
    linuxBwrapEnabled: boolean;
  } {
    return {
      platform: process.platform,
      isolationLevel: this.bwrapEnabled ? "linux_bwrap_namespace" : "profile_workspace_sandbox",
      linuxBwrapAvailable: Boolean(this.linuxBwrapPath),
      linuxBwrapEnabled: this.bwrapEnabled
    };
  }

  getUserProfileRoot(userId: string): string {
    assertSafeId(userId, "userId");
    const dir = path.resolve(this.profilesRoot, userId);
    if (!isPathInside(this.profilesRoot, dir)) {
      throw new Error("Profile 目录路径越界");
    }
    return dir;
  }

  ensureUserProfileDirs(userId: string): {
    root: string;
    packagesDir: string;
    runtimeDir: string;
    homeDir: string;
    configDir: string;
    cacheDir: string;
    tmpDir: string;
    workspaceDir: string;
  } {
    const root = this.getUserProfileRoot(userId);
    const packagesDir = path.join(root, "packages");
    const runtimeDir = path.join(root, "runtime");
    const homeDir = path.join(runtimeDir, "home");
    const configDir = path.join(runtimeDir, "config");
    const cacheDir = path.join(runtimeDir, "cache");
    const tmpDir = path.join(runtimeDir, "tmp");
    const workspaceDir = path.join(root, "workspace");

    const mode = process.platform === "linux" ? 0o700 : undefined;
    for (const d of [root, packagesDir, runtimeDir, homeDir, configDir, cacheDir, tmpDir, workspaceDir]) {
      fs.mkdirSync(d, { recursive: true, mode });
    }

    return { root, packagesDir, runtimeDir, homeDir, configDir, cacheDir, tmpDir, workspaceDir };
  }

  getPackageDir(userId: string, packageId: string): string {
    assertSafeId(packageId, "packageId");
    const { packagesDir } = this.ensureUserProfileDirs(userId);
    const pkgDir = path.resolve(packagesDir, packageId);
    if (!isPathInside(packagesDir, pkgDir)) {
      throw new Error("MCP 包路径越界");
    }
    return pkgDir;
  }

  getStorageUsageBytes(userId: string): number {
    const { packagesDir } = this.ensureUserProfileDirs(userId);
    return computeDirStats(packagesDir).bytes;
  }

  /**
   * Builds a strictly sanitized environment for child processes in a user's profile.
   * Strips ALL host gateway secrets (AUTH_JWT_SECRET, CREDENTIAL_ENCRYPTION_KEY, ADMIN_PASSWORD, LLM_API_KEY, etc.)
   * and confines HOME / XDG_* / TMPDIR / npm / uv / pip caches inside `data/profiles/<userId>/runtime/`.
   */
  buildIsolatedChildEnv(userId: string, extraEnv?: Record<string, string>): Record<string, string> {
    const dirs = this.ensureUserProfileDirs(userId);
    const env: Record<string, string> = {};

    for (const key of SAFE_BASE_ENV_KEYS) {
      const val = process.env[key];
      if (typeof val === "string" && val.length > 0) {
        env[key] = val;
      }
    }

    // Isolate all runtime state paths strictly to this user's Profile
    env.HOME = dirs.homeDir;
    env.USERPROFILE = dirs.homeDir;
    env.XDG_CONFIG_HOME = dirs.configDir;
    env.XDG_CACHE_HOME = dirs.cacheDir;
    env.XDG_DATA_HOME = dirs.configDir;
    env.TMPDIR = dirs.tmpDir;
    env.TEMP = dirs.tmpDir;
    env.TMP = dirs.tmpDir;
    env.npm_config_cache = path.join(dirs.cacheDir, "npm");
    env.NPM_CONFIG_CACHE = path.join(dirs.cacheDir, "npm");
    env.UV_CACHE_DIR = path.join(dirs.cacheDir, "uv");
    env.PIP_CACHE_DIR = path.join(dirs.cacheDir, "pip");
    env.LITEMCP_PROFILE_ID = userId;
    env.LITEMCP_WORKSPACE = dirs.workspaceDir;

    if (extraEnv) {
      for (const [k, v] of Object.entries(extraEnv)) {
        const cleanK = k.trim();
        if (!cleanK) continue;
        // Prevent overriding sandbox home/tmp back to host root for non-empty vars
        if (cleanK === "LD_PRELOAD" || cleanK === "LD_LIBRARY_PATH" || cleanK === "NODE_OPTIONS") {
          continue;
        }
        env[cleanK] = v;
      }
    }

    return env;
  }

  private writePackageMeta(pkgDir: string, meta: ProfilePackageRecord): void {
    const metaPath = path.join(pkgDir, ".package-meta.json");
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), "utf8");
  }

  private readPackageMeta(pkgDir: string): ProfilePackageRecord | null {
    const metaPath = path.join(pkgDir, ".package-meta.json");
    if (!fs.existsSync(metaPath)) return null;
    try {
      return JSON.parse(fs.readFileSync(metaPath, "utf8")) as ProfilePackageRecord;
    } catch {
      return null;
    }
  }

  listPackages(userId: string): ProfilePackageRecord[] {
    const { packagesDir } = this.ensureUserProfileDirs(userId);
    const items: ProfilePackageRecord[] = [];
    for (const entry of fs.readdirSync(packagesDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const meta = this.readPackageMeta(path.join(packagesDir, entry.name));
      if (meta && meta.ownerUserId === userId) {
        items.push(meta);
      }
    }
    return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  getPackage(userId: string, packageId: string): ProfilePackageRecord | null {
    const pkgDir = this.getPackageDir(userId, packageId);
    const meta = this.readPackageMeta(pkgDir);
    if (!meta || meta.ownerUserId !== userId) return null;
    return meta;
  }

  deletePackage(userId: string, packageId: string): boolean {
    const pkgDir = this.getPackageDir(userId, packageId);
    if (!fs.existsSync(pkgDir)) return false;
    fs.rmSync(pkgDir, { recursive: true, force: true });
    return true;
  }

  /**
   * Uploads and safely extracts a user's MCP package (`.zip`, `.tar.gz`/`.tgz`, or single `.js`/`.mjs`/`.cjs`/`.py`)
   * into their strictly isolated profile directory, blocking Zip-Slip, symlinks, and quota overflows.
   * Accepts a disk `filePath` (preferred for low-RAM streaming on 2c2g Linux servers) or an in-memory `buffer`.
   */
  async uploadAndExtractPackage(params: {
    userId: string;
    originalFileName: string;
    filePath?: string;
    buffer?: Buffer;
    quotaBytes: number;
  }): Promise<ProfilePackageRecord> {
    const { userId, filePath, buffer, quotaBytes } = params;
    const rawName = path.basename(params.originalFileName || "mcp-package.zip").replace(/[^\w.\-\u4e00-\u9fff]+/g, "_");
    const lowerName = rawName.toLowerCase();

    const uploadSizeBytes = filePath
      ? (fs.existsSync(filePath) ? fs.statSync(filePath).size : 0)
      : (buffer?.length ?? 0);

    if (uploadSizeBytes <= 0) {
      throw new Error("上传的文件为空");
    }
    if (uploadSizeBytes > MAX_PROFILE_UPLOAD_BYTES) {
      throw new Error(
        `单个上传文件不能超过 ${MAX_UPLOAD_MB} MB（当前 ${(uploadSizeBytes / (1024 * 1024)).toFixed(
          1
        )} MB）。建议压缩前剔除 node_modules / .venv，上传后可使用「沙箱安装依赖」`
      );
    }

    const usedBytes = this.getStorageUsageBytes(userId);
    if (usedBytes + uploadSizeBytes > quotaBytes) {
      throw new Error(
        `Profile 托管存储空间不足（已用 ${(usedBytes / (1024 * 1024)).toFixed(1)} MB + 本次 ${(
          uploadSizeBytes / (1024 * 1024)
        ).toFixed(1)} MB > 配额 ${Math.round(
          quotaBytes / (1024 * 1024)
        )} MB），请清理旧包、排除 node_modules 后再上传，或升级专业版（1024 MB 配额）`
      );
    }

    let format: ProfilePackageFormat;
    if (lowerName.endsWith(".zip")) {
      format = "zip";
    } else if (lowerName.endsWith(".tar.gz") || lowerName.endsWith(".tgz") || lowerName.endsWith(".tar")) {
      format = "tar.gz";
    } else if (
      lowerName.endsWith(".js") ||
      lowerName.endsWith(".mjs") ||
      lowerName.endsWith(".cjs") ||
      lowerName.endsWith(".py")
    ) {
      format = "script";
    } else {
      throw new Error("不支持的文件格式，请上传 .zip、.tar.gz/.tgz 压缩包，或 .js/.mjs/.cjs/.py 单文件 MCP 脚本");
    }

    const packageId = `pkg_${crypto.randomBytes(6).toString("hex")}`;
    const pkgDir = this.getPackageDir(userId, packageId);
    fs.mkdirSync(pkgDir, { recursive: true, mode: process.platform === "linux" ? 0o700 : undefined });

    const remainingQuota = Math.max(1024 * 1024, quotaBytes - usedBytes);
    const maxExtractedBytes = Math.min(remainingQuota, 1024 * 1024 * 1024);

    try {
      if (format === "script") {
        const dest = path.join(pkgDir, rawName);
        if (filePath) {
          fs.copyFileSync(filePath, dest);
        } else {
          fs.writeFileSync(dest, buffer!);
        }
      } else if (format === "zip") {
        const zip = filePath ? new AdmZip(filePath) : new AdmZip(buffer!);
        const entries = zip.getEntries();
        let extractedFiles = 0;
        let extractedBytes = 0;

        for (const entry of entries) {
          if (entry.isDirectory) continue;
          // Reject UNIX symlinks embedded in ZIP external attributes (S_IFLNK = 0o120000)
          const unixMode = (entry.header.attr >>> 16) & 0o170000;
          if (unixMode === 0o120000) {
            continue;
          }
          const safeRel = sanitizeArchiveEntryPath(entry.entryName);
          if (!safeRel) continue;

          extractedFiles += 1;
          if (extractedFiles > MAX_FILES_PER_PACKAGE) {
            throw new Error(
              `压缩包内文件数超过上限 (${MAX_FILES_PER_PACKAGE.toLocaleString()})，请打包前剔除 node_modules / .venv 后上传再点「沙箱安装依赖」`
            );
          }
          const data = entry.getData();
          extractedBytes += data.length;
          if (extractedBytes > maxExtractedBytes) {
            throw new Error(
              `解压后体积超出您的 Profile 剩余存储配额 (${Math.round(
                maxExtractedBytes / (1024 * 1024)
              )} MB)，请打包前剔除 node_modules / 大型二进制，或升级专业版（1024 MB 配额）`
            );
          }

          const destPath = path.resolve(pkgDir, safeRel);
          if (!isPathInside(pkgDir, destPath)) {
            throw new Error(`拒绝越界解压路径: ${entry.entryName}`);
          }
          fs.mkdirSync(path.dirname(destPath), { recursive: true });
          fs.writeFileSync(destPath, data);
        }
      } else {
        // .tar.gz / .tgz / .tar extraction via disk file with strict filter (no symlinks, no traversal)
        const tmpArchive =
          filePath ?? path.join(this.ensureUserProfileDirs(userId).tmpDir, `${packageId}_upload.tar`);
        const shouldRemoveTmp = !filePath;
        if (!filePath && buffer) {
          fs.writeFileSync(tmpArchive, buffer);
        }
        let extractedFiles = 0;
        let extractedBytes = 0;
        try {
          await tar.extract({
            file: tmpArchive,
            cwd: pkgDir,
            preservePaths: false,
            strict: false,
            filter: (entryPath, stat) => {
              const type = (stat as { type?: string }).type;
              if (type === "SymbolicLink" || type === "Link" || type === "BlockDevice" || type === "CharacterDevice" || type === "FIFO") {
                return false;
              }
              const safeRel = sanitizeArchiveEntryPath(entryPath);
              if (!safeRel) return false;
              if (type !== "Directory") {
                extractedFiles += 1;
                extractedBytes += Number((stat as { size?: number }).size || 0);
                if (extractedFiles > MAX_FILES_PER_PACKAGE || extractedBytes > maxExtractedBytes) {
                  throw new Error("压缩包解压文件数或体积超出 Profile 配额限制");
                }
              }
              return true;
            }
          });
        } finally {
          if (shouldRemoveTmp && fs.existsSync(tmpArchive)) fs.unlinkSync(tmpArchive);
        }
      }

      const inspected = this.inspectExtractedPackage({
        userId,
        packageId,
        pkgDir,
        originalFileName: rawName,
        format
      });
      this.writePackageMeta(pkgDir, inspected);
      return inspected;
    } catch (err) {
      // Clean up partial directory on failure
      fs.rmSync(pkgDir, { recursive: true, force: true });
      throw err;
    }
  }

  private resolveProjectRootInsidePackage(pkgDir: string): { projectDir: string; projectSubdir: string } {
    const topEntries = fs
      .readdirSync(pkgDir, { withFileTypes: true })
      .filter((e) => e.name !== ".package-meta.json" && e.name !== "__MACOSX" && !e.name.startsWith("._"));
    if (topEntries.length === 1 && topEntries[0].isDirectory()) {
      const subName = topEntries[0].name;
      return {
        projectDir: path.join(pkgDir, subName),
        projectSubdir: subName
      };
    }
    return { projectDir: pkgDir, projectSubdir: "" };
  }

  inspectExtractedPackage(params: {
    userId: string;
    packageId: string;
    pkgDir: string;
    originalFileName: string;
    format: ProfilePackageFormat;
    existing?: ProfilePackageRecord;
  }): ProfilePackageRecord {
    const { userId, packageId, pkgDir, originalFileName, format, existing } = params;
    const { projectDir, projectSubdir } = this.resolveProjectRootInsidePackage(pkgDir);
    const dirStats = computeDirStats(pkgDir);
    const baseName = originalFileName.replace(/\.(tar\.gz|tgz|tar|zip|mjs|cjs|js|py)$/i, "") || packageId;

    let runtime: ProfilePackageRuntime = "unknown";
    let suggestedName = baseName;
    let suggestedSlug = toSafeSlug(baseName) || packageId.slice(0, 12);
    let suggestedCommand = "node";
    let suggestedArgs: string[] = [];
    let entryRelativePath: string | null = null;
    let detectedFrom = "manual";

    const pkgJsonPath = path.join(projectDir, "package.json");
    const hasPackageJson = fs.existsSync(pkgJsonPath);
    const hasNodeModules = fs.existsSync(path.join(projectDir, "node_modules"));
    const hasRequirementsTxt =
      fs.existsSync(path.join(projectDir, "requirements.txt")) ||
      fs.existsSync(path.join(projectDir, "pyproject.toml"));
    let needsDependencyInstall = false;

    const toRel = (absFile: string): string => path.relative(projectDir, absFile).replace(/\\/g, "/");

    // 1. Single script file
    if (format === "script") {
      const scriptFile = path.join(projectDir, originalFileName);
      entryRelativePath = originalFileName;
      if (originalFileName.toLowerCase().endsWith(".py")) {
        runtime = "python";
        suggestedCommand = process.platform === "win32" ? "python" : "python3";
        suggestedArgs = [originalFileName];
        detectedFrom = "python-script";
      } else {
        runtime = "node";
        suggestedCommand = "node";
        suggestedArgs = [originalFileName];
        detectedFrom = "node-script";
      }
      if (!fs.existsSync(scriptFile)) {
        entryRelativePath = null;
      }
    }

    // 2. Node.js package.json inspection
    if (hasPackageJson && !entryRelativePath) {
      runtime = "node";
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, "utf8")) as {
          name?: string;
          main?: string;
          bin?: string | Record<string, string>;
          dependencies?: Record<string, string>;
        };
        if (pkg.name) {
          const cleanPkgName = pkg.name.replace(/^@[^/]+\//, "");
          suggestedName = cleanPkgName || suggestedName;
          suggestedSlug = toSafeSlug(cleanPkgName) || suggestedSlug;
        }
        const depCount = pkg.dependencies ? Object.keys(pkg.dependencies).length : 0;
        if (depCount > 0 && !hasNodeModules) {
          needsDependencyInstall = true;
        }

        const candidateEntries: string[] = [];
        if (typeof pkg.bin === "string") candidateEntries.push(pkg.bin);
        else if (pkg.bin && typeof pkg.bin === "object") candidateEntries.push(...Object.values(pkg.bin));
        if (typeof pkg.main === "string") candidateEntries.push(pkg.main);
        candidateEntries.push(
          "dist/index.js",
          "dist/server.js",
          "dist/cli.js",
          "build/index.js",
          "build/server.js",
          "index.js",
          "server.js",
          "index.mjs",
          "server.mjs"
        );

        for (const rel of candidateEntries) {
          const abs = path.resolve(projectDir, rel);
          if (isPathInside(projectDir, abs) && fs.existsSync(abs) && fs.statSync(abs).isFile()) {
            entryRelativePath = toRel(abs);
            suggestedCommand = "node";
            suggestedArgs = [entryRelativePath];
            detectedFrom = "package.json";
            break;
          }
        }
      } catch {
        // invalid package.json
      }
    }

    // 3. Fallback common Node.js entrypoints (even without package.json)
    if (!entryRelativePath) {
      for (const rel of ["dist/index.js", "dist/server.js", "build/index.js", "index.js", "server.js", "index.mjs", "server.mjs", "mcp.js"]) {
        const abs = path.resolve(projectDir, rel);
        if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
          runtime = "node";
          entryRelativePath = toRel(abs);
          suggestedCommand = "node";
          suggestedArgs = [entryRelativePath];
          detectedFrom = rel;
          break;
        }
      }
    }

    // 4. Python MCP inspection
    if (!entryRelativePath) {
      const pyEntries = ["server.py", "mcp_server.py", "main.py", "app.py", "src/server.py", "src/main.py"];
      for (const rel of pyEntries) {
        const abs = path.resolve(projectDir, rel);
        if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
          runtime = "python";
          entryRelativePath = toRel(abs);
          const venvPython =
            process.platform === "win32"
              ? path.join(projectDir, ".venv", "Scripts", "python.exe")
              : path.join(projectDir, ".venv", "bin", "python");
          suggestedCommand = fs.existsSync(venvPython)
            ? toRel(venvPython)
            : process.platform === "win32"
              ? "python"
              : "python3";
          suggestedArgs = [entryRelativePath];
          detectedFrom = rel;
          if (hasRequirementsTxt && !fs.existsSync(venvPython)) {
            needsDependencyInstall = true;
          }
          break;
        }
      }
    }

    // 5. Linux shell launcher fallback (`start-mcp.sh` / `run.sh`)
    if (!entryRelativePath) {
      const entries = fs.readdirSync(projectDir);
      const shEntry = entries.find((f) => /^(start.*mcp|run).*\.sh$/i.test(f));
      if (shEntry) {
        runtime = "shell";
        entryRelativePath = shEntry;
        suggestedCommand = "node"; // kept safe unless run via explicit shell script on Linux
        suggestedArgs = [shEntry];
        detectedFrom = shEntry;
      }
    }

    const now = new Date().toISOString();
    const installStatus = existing?.installStatus === "installed" && !needsDependencyInstall
      ? "installed"
      : needsDependencyInstall
        ? "pending"
        : "not_needed";

    return {
      id: packageId,
      ownerUserId: userId,
      originalFileName,
      format,
      sizeBytes: dirStats.bytes,
      fileCount: dirStats.files,
      runtime,
      projectSubdir,
      suggestedName,
      suggestedSlug,
      suggestedCommand,
      suggestedArgs,
      entryRelativePath,
      hasPackageJson,
      hasNodeModules,
      hasRequirementsTxt,
      needsDependencyInstall,
      installStatus,
      installLog: existing?.installLog,
      detectedFrom,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now
    };
  }

  /**
   * Installs package dependencies strictly inside the user's isolated profile directory
   * (`npm install --omit=dev --ignore-scripts` for Node.js, or isolated `.venv` pip install for Python).
   */
  async installPackageDependencies(userId: string, packageId: string): Promise<ProfilePackageRecord> {
    const pkgDir = this.getPackageDir(userId, packageId);
    const meta = this.readPackageMeta(pkgDir);
    if (!meta || meta.ownerUserId !== userId) {
      throw new Error("未找到对应的 MCP 包或无权操作");
    }

    const projectDir = meta.projectSubdir ? path.join(pkgDir, meta.projectSubdir) : pkgDir;
    const env = this.buildIsolatedChildEnv(userId);

    const runStep = (cmd: string, args: string[]): Promise<{ code: number; log: string }> =>
      new Promise((resolve) => {
        const logs: string[] = [];
        const child = spawn(cmd, args, {
          cwd: projectDir,
          env,
          shell: process.platform === "win32" && (cmd === "npm" || cmd === "npx"),
          stdio: ["ignore", "pipe", "pipe"]
        });
        const timer = setTimeout(() => {
          child.kill("SIGKILL");
          logs.push("\n[TIMEOUT] 依赖安装超时 (120s)");
        }, INSTALL_TIMEOUT_MS);
        timer.unref();

        const append = (chunk: Buffer) => {
          logs.push(chunk.toString("utf8"));
          if (logs.length > 80) logs.shift();
        };
        child.stdout?.on("data", append);
        child.stderr?.on("data", append);
        child.on("error", (err) => {
          clearTimeout(timer);
          resolve({ code: 1, log: `启动安装命令失败: ${err.message}` });
        });
        child.on("close", (code) => {
          clearTimeout(timer);
          resolve({ code: code ?? 1, log: logs.join("").slice(-3500) });
        });
      });

    meta.installStatus = "installing";
    meta.updatedAt = new Date().toISOString();
    this.writePackageMeta(pkgDir, meta);

    let result: { code: number; log: string };
    if (meta.hasPackageJson) {
      result = await runStep("npm", [
        "install",
        "--omit=dev",
        "--ignore-scripts",
        "--no-audit",
        "--no-fund"
      ]);
    } else if (meta.hasRequirementsTxt) {
      const pyBin = process.platform === "win32" ? "python" : "python3";
      const venvRes = await runStep(pyBin, ["-m", "venv", ".venv"]);
      if (venvRes.code !== 0) {
        result = venvRes;
      } else {
        const pipBin =
          process.platform === "win32"
            ? path.join(projectDir, ".venv", "Scripts", "pip.exe")
            : path.join(projectDir, ".venv", "bin", "pip");
        const reqArgs = fs.existsSync(path.join(projectDir, "requirements.txt"))
          ? ["install", "--no-cache-dir", "-r", "requirements.txt"]
          : ["install", "--no-cache-dir", "."];
        result = await runStep(pipBin, reqArgs);
      }
    } else {
      result = { code: 0, log: "该包无需额外安装依赖" };
    }

    const refreshed = this.inspectExtractedPackage({
      userId,
      packageId,
      pkgDir,
      originalFileName: meta.originalFileName,
      format: meta.format,
      existing: {
        ...meta,
        installStatus: result.code === 0 ? "installed" : "failed",
        installLog: result.log
      }
    });
    refreshed.installStatus = result.code === 0 ? "installed" : "failed";
    refreshed.installLog = result.log;
    this.writePackageMeta(pkgDir, refreshed);

    if (result.code !== 0) {
      throw new Error(`依赖安装失败（退出码 ${result.code}）：${result.log.slice(-300)}`);
    }
    return refreshed;
  }

  /**
   * Resolves a user's custom stdio MCP server into a strictly isolated spawn plan:
   * - Validates command allowlist for standard users
   * - Jails cwd & package paths inside `data/profiles/<userId>/`
   * - Strips all host secrets from env & redirects HOME/TMPDIR/caches into profile runtime
   * - Automatically wraps with Linux Bubblewrap (`bwrap`) when running on Linux with bwrap installed
   */
  resolveProfileStdioExecution(params: {
    userId: string;
    isAdmin: boolean;
    command: string;
    args: string[];
    cwd?: string;
    packageId?: string;
    profileRelativeCwd?: string;
    extraEnv?: Record<string, string>;
  }): ProfileStdioSpawnPlan {
    const projectRoot = getProjectRoot();
    const dirs = this.ensureUserProfileDirs(params.userId);
    const allowHostPaths =
      params.isAdmin ||
      process.env.ALLOW_HOST_STDIO_PATHS === "true" ||
      process.env.ALLOW_HOST_STDIO_PATHS === "1";

    let rawCmd = stripOuterQuotes(params.command || "");
    const rawArgs = (params.args ?? []).map((a) => stripOuterQuotes(String(a)));
    if (!rawCmd) {
      throw new Error("stdio 服务缺少启动命令");
    }

    // Special safe built-in echo demo path allowed for all users (Gate 10 + UI quick demo)
    const isBuiltinEchoDemo =
      (rawCmd === "node" || rawCmd === process.execPath) &&
      rawArgs.length === 1 &&
      rawArgs[0].replace(/\\/g, "/") === "dist/pool/downstreamEchoServer.js";

    let resolvedCwd: string;
    let packageProjectDir: string | null = null;

    if (params.packageId) {
      const pkgDir = this.getPackageDir(params.userId, params.packageId);
      const meta = this.readPackageMeta(pkgDir);
      if (!meta || meta.ownerUserId !== params.userId) {
        throw new Error(`Profile 中不存在指定的 MCP 包: ${params.packageId}`);
      }
      packageProjectDir = meta.projectSubdir ? path.join(pkgDir, meta.projectSubdir) : pkgDir;
      const subCwd = params.profileRelativeCwd?.trim() || ".";
      const candidateCwd = path.resolve(packageProjectDir, subCwd);
      if (!isPathInside(pkgDir, candidateCwd)) {
        throw new Error("安全拦截：stdio 工作目录禁止越出所属 MCP 包沙箱");
      }
      resolvedCwd = candidateCwd;
    } else if (isBuiltinEchoDemo) {
      resolvedCwd = projectRoot;
    } else if (params.cwd?.trim()) {
      const cleanCwd = stripOuterQuotes(params.cwd);
      const candidate = allowHostPaths
        ? path.resolve(projectRoot, cleanCwd)
        : path.resolve(dirs.workspaceDir, cleanCwd);
      if (!allowHostPaths && !isPathInside(dirs.root, candidate)) {
        throw new Error(
          "安全隔离限制：普通用户 stdio 工作目录必须位于个人 Profile 沙箱内，请通过「上传 MCP 包」挂载自有服务"
        );
      }
      resolvedCwd = candidate;
    } else {
      resolvedCwd = allowHostPaths ? projectRoot : dirs.workspaceDir;
    }

    if (!fs.existsSync(resolvedCwd) || !fs.statSync(resolvedCwd).isDirectory()) {
      throw new Error(`工作目录不存在: ${resolvedCwd}`);
    }

    // Command allowlist enforcement for non-admin users
    let resolvedCmd: string;
    if (rawCmd === "node") {
      resolvedCmd = process.execPath;
    } else if (packageProjectDir && (rawCmd.startsWith("./") || rawCmd.startsWith(".venv/") || rawCmd.startsWith(".venv\\"))) {
      const localBin = path.resolve(packageProjectDir, rawCmd);
      if (!isPathInside(packageProjectDir, localBin)) {
        throw new Error("安全拦截：启动程序路径越出所属 MCP 包目录");
      }
      resolvedCmd = localBin;
    } else if (allowHostPaths) {
      resolvedCmd = rawCmd;
    } else {
      const baseCmd = path.basename(rawCmd).toLowerCase().replace(/\.exe$/, "");
      if (!ALLOWED_STANDARD_STDIO_COMMANDS.has(baseCmd) || rawCmd.includes("/") || rawCmd.includes("\\")) {
        throw new Error(
          `安全隔离限制：仅允许标准运行时命令 (${Array.from(ALLOWED_STANDARD_STDIO_COMMANDS).join(
            ", "
          )}) 或包内 .venv 解释器，禁止直接执行宿主机命令 "${rawCmd}"`
        );
      }
      resolvedCmd = rawCmd;
    }

    // Block path-traversal arguments for non-admin users on uploaded packages
    if (!allowHostPaths && !isBuiltinEchoDemo) {
      for (const arg of rawArgs) {
        if (arg.includes("platform-store.json") || arg.includes("data/profiles") || arg.includes("data\\profiles")) {
          throw new Error("安全拦截：启动参数禁止访问平台敏感存储目录");
        }
        if (packageProjectDir && (arg.includes("..") || (path.isAbsolute(arg) && !isPathInside(dirs.root, arg)))) {
          throw new Error(`安全拦截：参数路径 "${arg}" 越出个人 Profile 沙箱范围`);
        }
      }
    }

    const env = this.buildIsolatedChildEnv(params.userId, params.extraEnv);

    // On Linux with Bubblewrap (`bwrap`) installed & enabled, confine non-admin profile processes
    // to a dedicated mount + PID namespace where ONLY system runtimes (read-only) and this user's
    // own `data/profiles/<userId>/` (read-write) are visible!
    if (this.bwrapEnabled && this.linuxBwrapPath && !isBuiltinEchoDemo && !allowHostPaths) {
      const bwrapArgs: string[] = [
        "--unshare-pid",
        "--die-with-parent",
        "--new-session"
      ];
      for (const roPath of ["/usr", "/bin", "/lib", "/lib64", "/sbin", "/etc/resolv.conf", "/etc/ssl", "/etc/ca-certificates", "/etc/alternatives"]) {
        if (fs.existsSync(roPath)) {
          bwrapArgs.push("--ro-bind", roPath, roPath);
        }
      }
      // Ensure node binary's directory is readable if installed under /root/.nvm or /opt or /usr/local
      const nodeBinDir = path.dirname(process.execPath);
      if (!nodeBinDir.startsWith("/usr") && !nodeBinDir.startsWith("/bin") && fs.existsSync(nodeBinDir)) {
        bwrapArgs.push("--ro-bind", nodeBinDir, nodeBinDir);
      }
      bwrapArgs.push(
        "--proc", "/proc",
        "--dev", "/dev",
        "--tmpfs", "/tmp",
        "--bind", dirs.root, dirs.root,
        "--chdir", resolvedCwd,
        "--",
        resolvedCmd,
        ...rawArgs
      );

      return {
        command: this.linuxBwrapPath,
        args: bwrapArgs,
        cwd: resolvedCwd,
        env,
        isolatedWithBwrap: true
      };
    }

    return {
      command: resolvedCmd,
      args: rawArgs,
      cwd: resolvedCwd,
      env,
      isolatedWithBwrap: false
    };
  }
}
