import fs from "node:fs";
import path from "node:path";

export interface InspectedStdioDir {
  name: string;
  slug: string;
  description: string;
  command: string;
  args: string[];
  cwd: string;
  env?: Record<string, string>;
  detectedFrom: string;
}

/**
 * Strips matching outer quotes commonly included by Windows Explorer "Copy as path"
 * (e.g. `"C:\Users\fishq\Desktop\REA-MCP"` -> `C:\Users\fishq\Desktop\REA-MCP`).
 */
export function stripOuterQuotes(raw: string): string {
  const t = raw.trim();
  if (
    (t.startsWith('"') && t.endsWith('"') && t.length >= 2) ||
    (t.startsWith("'") && t.endsWith("'") && t.length >= 2)
  ) {
    return t.slice(1, -1).trim();
  }
  return t;
}

function toSafeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32);
}

/**
 * Inspects a local MCP project directory (such as `C:\Users\fishq\Desktop\REA-MCP`)
 * and extracts its runnable stdio `command`, `args`, `cwd`, and `env`.
 */
export function inspectLocalStdioDirectory(rawDirPath: string): InspectedStdioDir {
  const cleanDir = path.resolve(stripOuterQuotes(rawDirPath));
  if (!fs.existsSync(cleanDir) || !fs.statSync(cleanDir).isDirectory()) {
    throw new Error(`本地目录不存在或不是文件夹: ${cleanDir}`);
  }

  const folderName = path.basename(cleanDir);
  const fallbackSlug = toSafeSlug(folderName) || "local_mcp";

  // Priority 1: Explicit MCP config files inside the directory
  const configCandidates = [
    "mcp-config.example.json",
    "mcp-config.json",
    "mcp.json",
    ".mcp.json"
  ];
  for (const filename of configCandidates) {
    const cfgPath = path.join(cleanDir, filename);
    if (!fs.existsSync(cfgPath)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf-8")) as Record<string, unknown>;
      const serversObj =
        parsed.mcpServers && typeof parsed.mcpServers === "object" && !Array.isArray(parsed.mcpServers)
          ? (parsed.mcpServers as Record<string, Record<string, unknown>>)
          : typeof parsed.command === "string"
            ? { [folderName]: parsed }
            : null;
      if (!serversObj) continue;

      for (const [keyName, entry] of Object.entries(serversObj)) {
        if (!entry || typeof entry !== "object") continue;
        if (typeof entry.command === "string" && entry.command.trim()) {
          const envMap: Record<string, string> | undefined =
            entry.env && typeof entry.env === "object" && !Array.isArray(entry.env)
              ? Object.fromEntries(
                  Object.entries(entry.env as Record<string, unknown>).map(([k, v]) => [k, String(v)])
                )
              : undefined;
          return {
            name: keyName === folderName ? folderName : `${keyName.toUpperCase()} (${folderName})`,
            slug: toSafeSlug(keyName) || fallbackSlug,
            description: `从本地目录 ${filename} 自动识别的 stdio MCP 服务`,
            command: stripOuterQuotes(entry.command),
            args: Array.isArray(entry.args) ? entry.args.map((a) => stripOuterQuotes(String(a))) : [],
            cwd: typeof entry.cwd === "string" && entry.cwd.trim() ? stripOuterQuotes(entry.cwd) : cleanDir,
            env: envMap,
            detectedFrom: filename
          };
        }
      }
    } catch {
      // fall through to next candidate
    }
  }

  // Priority 2: Windows launcher scripts like `start-*-mcp.cmd` / `start-mcp.cmd`
  const entries = fs.readdirSync(cleanDir);
  const startCmd = entries.find((f) => /^start.*mcp.*\.(cmd|bat)$/i.test(f));
  if (startCmd) {
    return {
      name: folderName,
      slug: fallbackSlug,
      description: `从本地目录启动脚本 ${startCmd} 自动识别的 stdio MCP 服务`,
      command: path.join(cleanDir, startCmd),
      args: [],
      cwd: cleanDir,
      detectedFrom: startCmd
    };
  }

  // Priority 3: package.json (`bin` or `main`)
  const pkgPath = path.join(cleanDir, "package.json");
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8")) as {
        name?: string;
        description?: string;
        main?: string;
        bin?: string | Record<string, string>;
      };
      let entryScript: string | undefined;
      if (typeof pkg.bin === "string") {
        entryScript = pkg.bin;
      } else if (pkg.bin && typeof pkg.bin === "object") {
        entryScript = Object.values(pkg.bin)[0];
      } else if (typeof pkg.main === "string") {
        entryScript = pkg.main;
      }
      if (entryScript) {
        const resolvedScript = path.resolve(cleanDir, entryScript);
        if (fs.existsSync(resolvedScript)) {
          return {
            name: pkg.name || folderName,
            slug: toSafeSlug(pkg.name || folderName) || fallbackSlug,
            description: pkg.description || `从 ${folderName}/package.json 识别的本地 MCP 服务`,
            command: "node",
            args: [resolvedScript],
            cwd: cleanDir,
            detectedFrom: "package.json"
          };
        }
      }
    } catch {
      // ignore invalid package.json
    }
  }

  throw new Error(
    `目录 "${cleanDir}" 中未找到 mcp-config.example.json / mcp.json / start-*-mcp.cmd 或可执行的 package.json 入口，请手动填写启动命令与参数。`
  );
}
