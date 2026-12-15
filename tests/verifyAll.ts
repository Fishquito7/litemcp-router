import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import AdmZip from "adm-zip";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import express from "express";
import { getProjectRoot, loadRouterConfig } from "../src/config/loadConfig.js";
import { countTokens } from "../src/optimizer/tokenLedger.js";
import { asksForReadOnly, planQuery, preferRead } from "../src/router/queryPlanner.js";
import { createHttpGatewayServer } from "../src/server/httpServer.js";
import { PROXY_META_TOOLS } from "../src/server/mcpGateway.js";

interface GateResult {
  gate: string;
  passed: boolean;
  detail: string;
  durationMs: number;
}

const results: GateResult[] = [];

async function runGate(name: string, fn: () => Promise<string>): Promise<void> {
  const t0 = performance.now();
  try {
    const detail = await fn();
    const durationMs = Number((performance.now() - t0).toFixed(1));
    results.push({ gate: name, passed: true, detail, durationMs });
    console.log(`✅ [PASS] ${name} (${durationMs}ms)\n   ${detail}`);
  } catch (err) {
    const durationMs = Number((performance.now() - t0).toFixed(1));
    const msg = err instanceof Error ? err.message : String(err);
    results.push({ gate: name, passed: false, detail: msg, durationMs });
    console.error(`❌ [FAIL] ${name} (${durationMs}ms)\n   ${msg}`);
    throw err;
  }
}

function extractTextContent(res: { content?: unknown }): string {
  const content = Array.isArray(res.content) ? res.content : [];
  const first = content.find(
    (c): c is { type: "text"; text: string } =>
      typeof c === "object" && c !== null && (c as { type?: string }).type === "text"
  );
  return first ? first.text : "";
}

/**
 * 30 pure-Chinese colloquial OPC queries covering all 6 competition tracks + finance + local stdio,
 * including zero-literal-overlap idioms and same-server sibling hard-negative pairs.
 */
const GATE7_BENCHMARK: Array<{ query: string; expected: string[]; category: string }> = [
  // E-commerce sibling discrimination (list vs detail vs approve vs reject vs cancel)
  { query: "帮我查一下店铺昨天所有待处理的退货退款售后单", expected: ["shop__list_refunds"], category: "sibling-ecommerce" },
  { query: "看一下这一笔退货单的具体买家举证照片和寄回物流轨迹", expected: ["shop__get_refund_detail"], category: "sibling-ecommerce" },
  { query: "核实无误同意给这个买家原路打款退钱吧", expected: ["shop__approve_refund"], category: "sibling-ecommerce" },
  { query: "这单是恶意调包羊毛党，驳回不给退并上传开箱视频举证", expected: ["shop__reject_refund"], category: "sibling-ecommerce" },
  { query: "买家刚拍完还没发货说不要了帮我把单子拦截撤掉释放库存", expected: ["shop__cancel_order"], category: "sibling-ecommerce" },
  { query: "顺丰已经发走的快递在路上帮我追回来拦截", expected: ["shop__intercept_in_transit_parcel"], category: "colloquial-ecommerce" },

  // Live stream & Feishu & Finance
  { query: "直播间刚才千川投流广告费花超了赔钱的计划帮我立刻止损停掉", expected: ["live__pause_underperforming_ad_plan", "live__monitor_ad_roas_realtime"], category: "colloquial-live" },
  { query: "在直播间发一个五分钟抽奖福袋拉一下停留和公屏互动", expected: ["live__launch_lucky_bag_draw"], category: "colloquial-live" },
  { query: "把这笔处理完的售后记录同步追加登记到飞书多维表格里", expected: ["feishu__bitable_insert_row"], category: "feishu" },
  { query: "往运营飞书群里推一张带高亮指标的富文本通知卡片", expected: ["feishu__send_group_card"], category: "feishu" },
  { query: "公司这季度普票开了二十五万帮我算算小规模要不要交增值税", expected: ["finance__estimate_quarterly_vat_tax"], category: "sibling-finance" },
  { query: "给上海这家采购方客户开一张技术服务费数电普通电子发票", expected: ["finance__issue_digital_invoice"], category: "sibling-finance" },
  { query: "上个月给客户开错税号的那张数电发票要作废红冲", expected: ["finance__void_or_red_credit_invoice"], category: "sibling-finance" },
  { query: "帮我算算公司账上剩余现金流还能撑几个月会不会断链", expected: ["finance__forecast_cashflow_runway"], category: "colloquial-finance" },
  { query: "查一下我们注册在上海杨浦区的一人公司能领哪些算力券和创业补贴", expected: ["finance__check_shanghai_opc_subsidies"], category: "colloquial-finance" },

  // DevOps & GitHub & Postgres & Sentry & Cloud (including siblings)
  { query: "把刚才审核通过的特性分支代码正式合并进主干并删掉源分支", expected: ["github__merge_pull_request"], category: "sibling-dev" },
  { query: "给当前这个功能分支发起一个新的代码合并审查请求PR", expected: ["github__create_pull_request"], category: "sibling-dev" },
  { query: "数据库最近查得很慢拉一下耗时最长的慢SQL排行榜", expected: ["pg__list_slow_queries"], category: "dev-pg" },
  { query: "帮我看看这条SQL语句走没走索引分析它的执行计划", expected: ["pg__explain_query_plan"], category: "dev-pg" },
  { query: "生产环境刚发完新版本炸了立刻一键回退到上一个稳定版本", expected: ["cloud__rollback_deployment"], category: "dev-cloud" },
  { query: "检查一下我们备案域名的HTTPS证书是不是快到期了顺便续签", expected: ["cloud__renew_ssl_certificate"], category: "dev-cloud" },
  { query: "线上服务突然疯狂报500异常把未解决的崩溃事件拉出来看看", expected: ["sentry__list_error_events"], category: "dev-sentry" },

  // Manufacturing (MES / IoT / Vision)
  { query: "帮我算一下嘉定车间三号产线今天的OEE设备综合效率", expected: ["mes__calculate_line_oee"], category: "mfg-mes" },
  { query: "三号CNC主轴异响帮我做振动FFT频谱分析看看是不是轴承磨损", expected: ["iot__analyze_vibration_spectrum"], category: "mfg-iot" },
  { query: "质检工位连续发现严重划痕瑕疵立刻把这批货质量锁定隔离不准出货", expected: ["vision__trigger_batch_quality_hold"], category: "mfg-vision" },

  // Agriculture (sibling start vs emergency stop irrigation + pest + trace)
  { query: "崇明三号草莓大棚土壤太干了远程开启水肥滴灌浇水二十分钟", expected: ["farm__trigger_drip_irrigation"], category: "sibling-agri" },
  { query: "大棚水管好像裂了立刻紧急关闭水泵和全部电磁阀断水保护", expected: ["farm__stop_irrigation_emergency"], category: "sibling-agri" },
  { query: "草莓叶子发白长斑点怀疑白粉病看看打什么绿色有机药安全", expected: ["farm__diagnose_crop_pest_disease"], category: "colloquial-agri" },

  // Tourism & AIGC
  { query: "帮我策划一条上海徐汇区百年建筑加咖啡集章打卡的Citywalk漫步路线", expected: ["sh_ip__design_citywalk_route"], category: "tourism" },
  { query: "我们小红书笔记最近小眼睛只有一两百是不是账号被限流降权了", expected: ["xhs__diagnose_account_shadowban"], category: "colloquial-aigc" },
  { query: "有人在淘宝盗图搬运我们的原创海报帮我出侵权投诉下架函", expected: ["copyright__generate_takedown_notice", "copyright__list_infringement_alerts"], category: "colloquial-aigc" },
  { query: "对本地真实子进程MCP服务做一次心跳探活顺便看看它的真实PID", expected: ["echo__ping_service"], category: "local-stdio" }
];

async function main(): Promise<void> {
  const root = getProjectRoot();
  const config = loadRouterConfig();

  console.log("=================================================================");
  console.log(" LiteMCP-Router 12-Gate Full-Stack Acceptance Verification Suite");
  console.log("=================================================================\n");

  // -------------------------------------------------------------------------
  // GATE 1: Build artifacts check
  // -------------------------------------------------------------------------
  await runGate("Gate 1: 工程构建与双栈产物完整性", async () => {
    const requiredFiles = [
      path.join(root, "dist", "cli.js"),
      path.join(root, "dist", "pool", "downstreamEchoServer.js"),
      path.join(root, "dist", "public", "index.html")
    ];
    for (const f of requiredFiles) {
      assert.ok(fs.existsSync(f), `Missing build artifact: ${f}. Run \`npm run build\` first.`);
    }
    const assetsDir = path.join(root, "dist", "public", "assets");
    const assetFiles = fs.existsSync(assetsDir) ? fs.readdirSync(assetsDir) : [];
    assert.ok(assetFiles.some((f) => f.endsWith(".js")), "Missing Vite JS bundle in dist/public/assets");
    return `Verified dist/cli.js, dist/pool/downstreamEchoServer.js, and dist/public (${assetFiles.length} Vite assets)`;
  });

  // -------------------------------------------------------------------------
  // GATE 2: stdio purity & end-to-end MCP client loop
  // -------------------------------------------------------------------------
  await runGate("Gate 2: stdio 纯净度与端到端闭环", async () => {
    const stderrChunks: string[] = [];
    const cliEntry = path.join(root, "dist", "cli.js");
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [cliEntry, "--stdio"],
      cwd: root,
      stderr: "pipe"
    });

    if (transport.stderr) {
      transport.stderr.on("data", (d: Buffer) => stderrChunks.push(d.toString("utf8")));
    }

    const client = new Client(
      { name: "gate2-stdio-verifier", version: "1.0.0" },
      { capabilities: {} }
    );

    try {
      await client.connect(transport);
      const listRes = await client.listTools();
      assert.equal(listRes.tools.length, 2, `Expected exactly 2 meta tools, got ${listRes.tools.length}`);
      const names = listRes.tools.map((t) => t.name).sort();
      assert.deepEqual(names, ["call_tool", "search_tools"]);

      const searchRes = await client.callTool({
        name: "search_tools",
        arguments: { queries: ["查询昨日退货订单详情"], top_k: 3 }
      });
      const searchText = extractTextContent(searchRes);
      assert.ok(
        searchText.includes("shop__get_refund_detail") || searchText.includes("shop__list_refunds"),
        `Unexpected search_tools output: ${searchText}`
      );

      const callRes = await client.callTool({
        name: "call_tool",
        arguments: {
          tool_id: "shop__get_refund_detail",
          args: { order_id: "ORD-20261213-8801", include_logistics: true }
        }
      });
      const callText = extractTextContent(callRes);
      const parsed = JSON.parse(callText) as { ok?: boolean; order_id?: string };
      assert.equal(parsed.ok, true);
      assert.equal(parsed.order_id, "ORD-20261213-8801");

      return `StdioClientTransport connected cleanly (zero stdout corruption, ${stderrChunks.length} stderr log chunks); listTools=2; search_tools + call_tool verified end-to-end`;
    } finally {
      await client.close().catch(() => {});
      await transport.close().catch(() => {});
    }
  });

  // Boot shared HTTP server on ephemeral port with isolated temp store & profiles dir for Gates 3..11
  const tempStorePath = path.join(os.tmpdir(), `litemcp-verify-${Date.now()}.json`);
  const tempProfilesRoot = path.join(os.tmpdir(), `litemcp-profiles-${Date.now()}`);
  const httpHandle = await createHttpGatewayServer({
    config,
    port: 0,
    host: "127.0.0.1",
    defaultMode: "proxy",
    storePath: tempStorePath,
    profilesRoot: tempProfilesRoot
  });
  const baseUrl = `http://127.0.0.1:${httpHandle.port}`;

  // Shared test accounts provisioned during Gate 3 and verified across Gates 8 & 9
  let aliceJwt = "";
  let aliceId = "";
  let aliceApiKeyId = "";
  let aliceSecretKey = "";
  let bobJwt = "";
  let bobId = "";
  let bobSecretKey = "";

  try {
    // -----------------------------------------------------------------------
    // GATE 3: Streamable HTTP Bearer Auth, Session Isolation, CORS & Prefix KV-Cache Invariance
    // -----------------------------------------------------------------------
    await runGate("Gate 3: Streamable HTTP Bearer 鉴权、会话隔离、CORS 与 Prefix KV-Cache 冻结不变量", async () => {
      // 3A. Verify CORS exposes mcp-session-id
      const optRes = await fetch(`${baseUrl}/mcp`, {
        method: "OPTIONS",
        headers: {
          Origin: "https://inspector.modelcontextprotocol.io",
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "content-type,authorization,mcp-session-id"
        }
      });
      const exposed = (optRes.headers.get("access-control-expose-headers") ?? "").toLowerCase();
      assert.ok(exposed.includes("mcp-session-id"), `CORS missing exposed mcp-session-id header: ${exposed}`);

      // 3B. Unauthenticated POST /mcp MUST be rejected with 401
      const unauthRes = await fetch(`${baseUrl}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })
      });
      assert.equal(unauthRes.status, 401, "Unauthenticated /mcp request must return 401");

      // Register two isolated teammates (Alice & Bob) and mint Bearer API keys
      const regAlice = await fetch(`${baseUrl}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "alice_qa", password: "password123", displayName: "测试队员 Alice" })
      });
      assert.equal(regAlice.status, 201);
      const aliceData = (await regAlice.json()) as { token: string; user: { id: string; role: string; balanceYuan: number } };
      assert.equal(aliceData.user.role, "user");
      assert.equal(aliceData.user.balanceYuan, 20);
      aliceJwt = aliceData.token;
      aliceId = aliceData.user.id;

      const regBob = await fetch(`${baseUrl}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "bob_qa", password: "password123", displayName: "测试队员 Bob" })
      });
      assert.equal(regBob.status, 201);
      const bobData = (await regBob.json()) as { token: string; user: { id: string } };
      bobJwt = bobData.token;
      bobId = bobData.user.id;

      const aliceKeyRes = await fetch(`${baseUrl}/api/keys`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${aliceJwt}` },
        body: JSON.stringify({ name: "Alice Cursor Key" })
      });
      assert.equal(aliceKeyRes.status, 201);
      const aliceKeyJson = (await aliceKeyRes.json()) as { apiKey: { id: string }; secretKey: string };
      aliceApiKeyId = aliceKeyJson.apiKey.id;
      aliceSecretKey = aliceKeyJson.secretKey;
      assert.ok(aliceSecretKey.startsWith("sk-lmcp-"));

      const bobKeyRes = await fetch(`${baseUrl}/api/keys`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${bobJwt}` },
        body: JSON.stringify({ name: "Bob Inspector Key" })
      });
      assert.equal(bobKeyRes.status, 201);
      const bobKeyJson = (await bobKeyRes.json()) as { secretKey: string };
      bobSecretKey = bobKeyJson.secretKey;

      // 3C. Prefix-Frozen Proxy mode with Bearer API key: byte-identical tools/list across turns
      const proxyTransport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${aliceSecretKey}` } }
      });
      const proxyClient = new Client({ name: "gate3-proxy-a", version: "1.0.0" }, { capabilities: {} });
      await proxyClient.connect(proxyTransport);

      // 3D. Concurrent second client session with Bob's Bearer key
      const secondTransport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${bobSecretKey}` } }
      });
      const secondClient = new Client({ name: "gate3-proxy-b", version: "1.0.0" }, { capabilities: {} });
      await secondClient.connect(secondTransport);

      try {
        assert.ok(proxyTransport.sessionId, "Expected non-empty mcp-session-id for client A");
        assert.ok(secondTransport.sessionId, "Expected non-empty mcp-session-id for client B");
        assert.notEqual(
          proxyTransport.sessionId,
          secondTransport.sessionId,
          "Concurrent HTTP sessions must receive isolated mcp-session-id values"
        );

        // Cross-tenant session hijack check: Bob cannot use Alice's mcp-session-id!
        const hijackRes = await fetch(`${baseUrl}/mcp`, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${bobSecretKey}`,
            "mcp-session-id": proxyTransport.sessionId!
          }
        });
        assert.equal(hijackRes.status, 403, "Cross-tenant session reuse must be blocked with 403");

        const serverCaps = proxyClient.getServerCapabilities();
        assert.notEqual(
          serverCaps?.tools?.listChanged,
          true,
          "listChanged capability must be disabled to enforce frozen prefix KV-Cache policy"
        );

        const list1 = JSON.stringify((await proxyClient.listTools()).tools);
        await proxyClient.callTool({
          name: "search_tools",
          arguments: { queries: ["查询昨日退货订单", "写入飞书多维表格"], top_k: 4 }
        });
        await proxyClient.callTool({
          name: "call_tool",
          arguments: { tool_id: "shop__get_refund_detail", args: { order_id: "ORD-20261213-8801" } }
        });
        const list2 = JSON.stringify((await proxyClient.listTools()).tools);
        await proxyClient.callTool({
          name: "search_tools",
          arguments: { queries: ["分析慢SQL执行计划"], top_k: 3 }
        });
        const list3 = JSON.stringify((await proxyClient.listTools()).tools);

        assert.equal(list1, list2, "tools/list mutated between turn 1 and turn 2!");
        assert.equal(list2, list3, "tools/list mutated between turn 2 and turn 3!");

        // Verify mount_tools is NOT exposed (strictly removed per KV-Cache strategy)
        const unexposedRes = await secondClient.callTool({
          name: "mount_tools",
          arguments: { queries: ["电商退货"] }
        });
        assert.equal(unexposedRes.isError, true, "mount_tools should be rejected in unified frozen-prefix architecture");

        const sidToClose = secondTransport.sessionId!;
        await secondTransport.terminateSession();
        const postDeleteCheck = await fetch(`${baseUrl}/mcp`, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${bobSecretKey}`,
            "mcp-session-id": sidToClose
          }
        });
        assert.equal(postDeleteCheck.status, 400, "Terminated session ID must no longer be accepted on GET /mcp");

        return `401 enforced without Bearer; CORS exposed mcp-session-id; cross-tenant session hijack blocked (403); 2 isolated Bearer sessions verified; tools/list 100% byte-identical across 3 turns`;
      } finally {
        await proxyClient.close().catch(() => {});
        await proxyTransport.close().catch(() => {});
        await secondClient.close().catch(() => {});
        await secondTransport.close().catch(() => {});
      }
    });

    // -----------------------------------------------------------------------
    // GATE 4: 200+ OPC tools & real js-tiktoken >= 98% inbound compression
    // -----------------------------------------------------------------------
    await runGate("Gate 4: 200+ OPC 工具池规模与真实 Token 压缩比", async () => {
      const totalTools = httpHandle.runtime.pool.getAllTools().length;
      const fullTokens = httpHandle.runtime.ledger.getFullCatalogTokens();
      const metaTokens = countTokens(JSON.stringify(PROXY_META_TOOLS));
      const trace = await httpHandle.runtime.router.route({
        queries: ["查询昨日退货订单详情"],
        topK: 3,
        enablePrewarm: false
      });
      const firstTurnTotal = metaTokens + trace.renderedTokens;
      const compressionPct = ((fullTokens - firstTurnTotal) / fullTokens) * 100;

      assert.ok(totalTools >= 200, `Expected >= 200 tools, got ${totalTools}`);
      assert.ok(fullTokens >= 40000, `Expected full native JSON Schema >= 40,000 tokens, got ${fullTokens}`);
      assert.ok(metaTokens <= 300, `Expected frozen meta tools <= 300 tokens, got ${metaTokens}`);
      assert.ok(firstTurnTotal <= 600, `Expected meta + Top-3 TS signatures <= 600 tokens, got ${firstTurnTotal}`);
      assert.ok(compressionPct >= 98, `Expected >= 98% compression, got ${compressionPct.toFixed(2)}%`);

      return `Tools=${totalTools}; Full Schema=${fullTokens.toLocaleString()} tok; Meta=${metaTokens} tok + Top-3 TS=${trace.renderedTokens} tok = ${firstTurnTotal} tok (Inbound compression=${compressionPct.toFixed(2)}%)`;
    });

    // -----------------------------------------------------------------------
    // GATE 5: Outbound JMESPath projection + Smart Pagination >= 80% savings
    // -----------------------------------------------------------------------
    await runGate("Gate 5: 出向 Payload 裁剪与分页闭环", async () => {
      // 5A. JMESPath projection
      const projRes = await httpHandle.runtime.invokeToolDirect({
        sessionId: "gate5-session",
        mode: "proxy",
        toolId: "shop__list_refunds",
        args: { status: "pending_review" },
        select: "items[:4].{id: order_id, amount: amount, reason: reason_code}"
      });
      assert.ok(projRes.rawTokens > 3000, `Expected raw large payload > 3,000 tokens, got ${projRes.rawTokens}`);
      assert.equal(projRes.jmespathApplied, true);
      const projSavingsPct = projRes.savingsRatio * 100;
      assert.ok(projSavingsPct >= 80, `Expected JMESPath savings >= 80%, got ${projSavingsPct.toFixed(1)}%`);
      const projectedArr = JSON.parse(projRes.text) as Array<{ id: string; amount: number; reason: string }>;
      assert.equal(projectedArr.length, 4);
      assert.ok(Boolean(projectedArr[0].id && projectedArr[0].reason));

      // 5B. Auto-truncation + Cursor Pagination (without select)
      const page1Res = await httpHandle.runtime.invokeToolDirect({
        sessionId: "gate5-session",
        mode: "proxy",
        toolId: "shop__list_refunds",
        args: { status: "pending_review" }
      });
      assert.equal(page1Res.truncated, true, "Expected large payload without select to auto-truncate");
      assert.ok(page1Res.cursor, "Expected pagination cursor on truncated payload");
      const autoSavingsPct = page1Res.savingsRatio * 100;
      assert.ok(autoSavingsPct >= 80, `Expected auto-pagination savings >= 80%, got ${autoSavingsPct.toFixed(1)}%`);

      const page1Obj = JSON.parse(page1Res.text) as { items: Array<{ order_id: string }> };
      const page2Res = await httpHandle.runtime.invokeToolDirect({
        sessionId: "gate5-session",
        mode: "proxy",
        toolId: "__page__",
        cursor: page1Res.cursor,
        args: { page: 2 }
      });
      const page2Obj = JSON.parse(page2Res.text) as {
        pagination: { page: number };
        items: Array<{ order_id: string }>;
      };
      assert.equal(page2Obj.pagination.page, 2);
      assert.ok(page2Obj.items.length > 0);
      assert.notEqual(
        page1Obj.items[0].order_id,
        page2Obj.items[0].order_id,
        "Page 2 items must differ from Page 1"
      );

      // 5C. 2048-token ceiling + lossless cursor pagination for long Markdown text & plain non-array JSON objects
      const pruner = httpHandle.runtime.pruner;
      // Within 2048 tokens -> must NOT truncate
      const mediumMarkdown = Array.from(
        { length: 22 },
        (_, i) => `## Section ${i + 1}\nThis paragraph explains module ${i + 1} architecture and routing behavior in detail.\n`
      ).join("\n");
      const mediumRes = pruner.prune("deepwiki__read_wiki_contents", { text: mediumMarkdown });
      assert.equal(mediumRes.truncated, false, "Text under 2048 tokens must not be truncated");
      assert.equal(JSON.parse(mediumRes.text).text, mediumMarkdown);

      // Exceeding 2048 tokens -> Markdown text MUST paginate losslessly via cursor & __page__
      const longMarkdown = Array.from(
        { length: 140 },
        (_, i) =>
          `## Section ${i + 1}: DeepWiki Architecture Notes\nModule ${i + 1} handles semantic indexing, KV-Cache prefix freezing, outbound payload compression, and multi-tenant isolation for repository documentation.\n`
      ).join("\n");
      const mdPage1 = pruner.prune("deepwiki__read_wiki_contents", { text: longMarkdown });
      assert.equal(mdPage1.truncated, true, "Long Markdown (>2048 tok) must paginate");
      assert.ok(mdPage1.cursor && (mdPage1.totalPages ?? 0) >= 2, "Expected >= 2 pages for long Markdown");
      assert.ok(mdPage1.prunedTokens <= 2048, `Markdown Page 1 exceeded 2048 tokens: ${mdPage1.prunedTokens}`);
      const mdP1Obj = JSON.parse(mdPage1.text) as {
        content_type: string;
        pagination: { cursor: string; page: number; total_pages: number; has_more: boolean };
        text: string;
      };
      assert.equal(mdP1Obj.content_type, "text");
      let reconstructedMd = mdP1Obj.text;
      for (let p = 2; p <= mdP1Obj.pagination.total_pages; p++) {
        const nextPage = await httpHandle.runtime.invokeToolDirect({
          sessionId: "gate5-session",
          mode: "proxy",
          toolId: "__page__",
          cursor: mdPage1.cursor,
          args: { page: p }
        });
        assert.ok(nextPage.prunedTokens <= 2048, `Markdown Page ${p} exceeded 2048 tokens: ${nextPage.prunedTokens}`);
        const pObj = JSON.parse(nextPage.text) as {
          pagination: { page: number; has_more: boolean };
          text: string;
        };
        assert.equal(pObj.pagination.page, p);
        assert.equal(pObj.pagination.has_more, p < mdP1Obj.pagination.total_pages);
        reconstructedMd += pObj.text;
      }
      assert.equal(reconstructedMd, longMarkdown, "Reconstructed Markdown across all pages must match 100% losslessly");

      // Large non-array plain JSON object -> MUST paginate losslessly via cursor & __page__
      const bigPlainObj: Record<string, Record<string, string | number>> = {};
      for (let i = 0; i < 85; i++) {
        bigPlainObj[`module_${String(i).padStart(2, "0")}`] = {
          owner: `team_${i % 5}`,
          summary: `Detailed technical specification and runtime configuration for subsystem module_${i} with diagnostics metadata.`,
          latencyBudgetMs: 25 + i
        };
      }
      const expectedJson = JSON.stringify(bigPlainObj);
      const objPage1 = pruner.prune("custom__inspect_config_tree", bigPlainObj);
      assert.equal(objPage1.truncated, true, "Large non-array JSON object (>2048 tok) must paginate");
      assert.ok(objPage1.cursor && (objPage1.totalPages ?? 0) >= 2, "Expected >= 2 pages for large plain object");
      assert.ok(objPage1.prunedTokens <= 2048, `Object Page 1 exceeded 2048 tokens: ${objPage1.prunedTokens}`);
      const objP1Parsed = JSON.parse(objPage1.text) as {
        content_type: string;
        object_schema?: Record<string, string>;
        pagination: { total_pages: number };
        content: string;
      };
      assert.equal(objP1Parsed.content_type, "json_object");
      assert.ok(objP1Parsed.object_schema && objP1Parsed.object_schema.module_00 === "object");
      let reconstructedJson = objP1Parsed.content;
      for (let p = 2; p <= objP1Parsed.pagination.total_pages; p++) {
        const nextPage = pruner.fetchPage(objPage1.cursor, p);
        assert.ok(nextPage.prunedTokens <= 2048, `Object Page ${p} exceeded 2048 tokens: ${nextPage.prunedTokens}`);
        const pObj = JSON.parse(nextPage.text) as { content: string };
        reconstructedJson += pObj.content;
      }
      assert.equal(reconstructedJson, expectedJson, "Reconstructed JSON object across all pages must match 100% losslessly");

      return `Raw=${projRes.rawTokens.toLocaleString()} tok -> JMESPath=${projRes.prunedTokens} tok (-${projSavingsPct.toFixed(1)}%) | Auto-Page1=${page1Res.prunedTokens} tok (-${autoSavingsPct.toFixed(1)}%, cursor=${page1Res.cursor}) -> Page2=${page2Obj.items.length} items | Text(${mdP1Obj.pagination.total_pages}p) & Object(${objP1Parsed.pagination.total_pages}p) <=2048 tok lossless pagination OK`;
    });

    // -----------------------------------------------------------------------
    // GATE 6: Local Ajv pre-validation intercept + Real subprocess lazy wake & TTL reap
    // -----------------------------------------------------------------------
    await runGate("Gate 6: 本地参数预校验拦截与真实子进程懒唤醒/回收", async () => {
      const pool = httpHandle.runtime.pool;
      const initialSnap = pool.getServerStatus("local-echo-mcp");
      assert.ok(initialSnap, "local-echo-mcp not registered");
      assert.equal(initialSnap.state, "dormant", `Expected initial dormant state, got ${initialSnap.state}`);
      assert.equal(initialSnap.pid, null, `Expected initial pid=null, got ${initialSnap.pid}`);

      // Invalid args -> MUST be blocked by local Ajv without waking subprocess
      const badRes = await httpHandle.runtime.invokeToolDirect({
        sessionId: "gate6-session",
        mode: "proxy",
        toolId: "echo__ping_service",
        args: { message: 123456, repeat: "not-a-number" }
      });
      assert.equal(badRes.isError, true);
      assert.equal(badRes.validationRejected, true);
      assert.ok(badRes.text.includes("ArgValidationFailed"));

      const afterBadSnap = pool.getServerStatus("local-echo-mcp")!;
      assert.equal(afterBadSnap.state, "dormant", "Subprocess MUST remain dormant after Ajv rejection!");
      assert.equal(afterBadSnap.pid, null, "Subprocess PID MUST remain null after Ajv rejection!");

      // Set short TTL (900ms) so automatic reaper recycles subprocess cleanly within test window
      pool.setServerIdleTtl("local-echo-mcp", 900);

      // Valid args -> MUST wake real Node.js stdio subprocess with real OS PID
      const goodRes = await httpHandle.runtime.invokeToolDirect({
        sessionId: "gate6-session",
        mode: "proxy",
        toolId: "echo__ping_service",
        args: { message: "Gate6-Real-Subprocess", repeat: 2, include_process_stats: true }
      });
      assert.notEqual(goodRes.isError, true, `Valid echo__ping_service call failed: ${goodRes.text}`);
      const payload = JSON.parse(goodRes.text) as { ok: boolean; pid: number; echo: string };
      assert.equal(payload.ok, true);
      assert.equal(payload.echo, "Gate6-Real-Subprocess | Gate6-Real-Subprocess");
      assert.ok(typeof payload.pid === "number" && payload.pid > 0, "Expected real child PID > 0");

      const awakeSnap = pool.getServerStatus("local-echo-mcp")!;
      assert.equal(awakeSnap.state, "ready");
      assert.equal(awakeSnap.pid, payload.pid);

      // Wait for automatic TTL reaper to recycle the subprocess
      let reaped = false;
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 200));
        const check = pool.getServerStatus("local-echo-mcp")!;
        if (check.state === "dormant" && check.pid === null) {
          reaped = true;
          break;
        }
      }
      assert.ok(reaped, "Expected local-echo-mcp to be automatically reaped back to dormant after TTL");

      return `Initial dormant(pid=null) -> Ajv blocked invalid call while staying dormant -> Valid call woke real PID=${payload.pid} (${awakeSnap.wakeLatencyMs}ms) -> Auto-reaped back to dormant after 900ms TTL`;
    });

    // -----------------------------------------------------------------------
    // GATE 7: Cross-lingual Hybrid Semantic Recall@3 >= 90% & Avg Latency < 25ms
    // -----------------------------------------------------------------------
    await runGate("Gate 7: 跨语言混合语义检索准确率与延迟 (32条纯中文口语题)", async () => {
      let hitAt1 = 0;
      let hitAt3 = 0;
      let totalLatencyMs = 0;
      const misses: string[] = [];

      for (const item of GATE7_BENCHMARK) {
        const res = await httpHandle.runtime.router.route({
          queries: [item.query],
          topK: 3,
          enablePrewarm: false
        });
        totalLatencyMs += res.latencyMs;
        const topIds = res.candidates.map((c) => c.toolId);
        const isHit1 = topIds[0] !== undefined && item.expected.includes(topIds[0]);
        const isHit3 = topIds.some((id) => item.expected.includes(id));
        if (isHit1) hitAt1 += 1;
        if (isHit3) {
          hitAt3 += 1;
        } else {
          misses.push(`"${item.query}" -> got [${topIds.join(", ")}] expected [${item.expected.join("|")}]`);
        }
      }

      const n = GATE7_BENCHMARK.length;
      const recall1 = (hitAt1 / n) * 100;
      const recall3 = (hitAt3 / n) * 100;
      const avgLatencyMs = totalLatencyMs / n;

      if (misses.length > 0) {
        console.warn(`   [Gate 7 Misses (${misses.length}/${n})]:\n   - ${misses.join("\n   - ")}`);
      }

      assert.ok(recall3 >= 90, `Expected Recall@3 >= 90%, got ${recall3.toFixed(1)}%`);
      assert.ok(avgLatencyMs < 25, `Expected avg latency < 25ms, got ${avgLatencyMs.toFixed(2)}ms`);

      // 7B. English bilingual retrieval (direct translations + zero-overlap colloquial English)
      const englishBenchmark: Array<{ query: string; expected: string[] }> = [
        { query: "The buyer bought the wrong item and wants their money back", expected: ["shop__approve_refund", "shop__list_refunds", "shop__detect_abnormal_return_buyers"] },
        { query: "Print express shipping label and waybill for delivery", expected: ["shop__create_shipping_label"] },
        { query: "Issue a digital electronic VAT invoice for technical service fees", expected: ["finance__issue_digital_invoice"] },
        { query: "Production service suddenly started throwing 500 errors, list crash events", expected: ["sentry__list_error_events"] },
        { query: "Find slow SQL queries taking the most time in PostgreSQL", expected: ["pg__list_slow_queries"] },
        { query: "Check if our domain HTTPS SSL certificate is expiring soon and renew it", expected: ["cloud__renew_ssl_certificate"] },
        { query: "Soil in the strawberry greenhouse is too dry, turn on drip irrigation watering", expected: ["farm__trigger_drip_irrigation"] },
        { query: "Tomato leaves are turning yellow with spots, diagnose what crop disease it is", expected: ["farm__diagnose_crop_pest_disease"] },
        { query: "Too many tourists lining up at the scenic park gate, check crowd density", expected: ["scenic__get_realtime_crowd_density"] },
        { query: "Check if my Xiaohongshu social media draft has banned sensitive words", expected: ["xhs__check_compliance_sensitive_words"] },
        { query: "Calculate today's OEE overall equipment effectiveness for production line 3", expected: ["mes__calculate_line_oee"] },
        { query: "Ping local subprocess MCP service heartbeat and inspect its PID", expected: ["echo__ping_service"] }
      ];
      let enHit3 = 0;
      const enMisses: string[] = [];
      for (const item of englishBenchmark) {
        const res = await httpHandle.runtime.router.route({
          queries: [item.query],
          topK: 3,
          enablePrewarm: false
        });
        const topIds = res.candidates.map((c) => c.toolId);
        if (topIds.some((id) => item.expected.includes(id))) {
          enHit3 += 1;
        } else {
          enMisses.push(`"${item.query}" -> got [${topIds.join(", ")}] expected [${item.expected.join("|")}]`);
        }
      }
      const enRecall3 = (enHit3 / englishBenchmark.length) * 100;
      if (enMisses.length > 0) {
        console.warn(`   [Gate 7 EN Misses (${enMisses.length}/${englishBenchmark.length})]:\n   - ${enMisses.join("\n   - ")}`);
      }
      assert.ok(enRecall3 >= 90, `Expected English Recall@3 >= 90%, got ${enRecall3.toFixed(1)}%`);

      // 7C. Low-confidence (< 0.1) out-of-domain queries (Zh + En) MUST return 0 tools
      const negativeQueries = [
        "今天晚饭吃红烧肉还是糖醋排骨",
        "给我讲一个冷笑话",
        "1+1等于几",
        "量子力学里的薛定谔的猫是什么意思",
        "hello how are you doing today",
        "asdfghjkl zxcvbnm 12345",
        "what is the weather in Tokyo tomorrow",
        "how to cook authentic Italian carbonara pasta",
        "write a romantic poem about autumn rain"
      ];
      let rejectedCount = 0;
      for (const negQ of negativeQueries) {
        const negRes = await httpHandle.runtime.router.route({
          queries: [negQ],
          topK: 4,
          enablePrewarm: false
        });
        assert.equal(
          negRes.candidates.length,
          0,
          `Irrelevant query "${negQ}" should return 0 tools (<0.1), got ${negRes.candidates.map((c) => `${c.toolId}:${c.confidence}`).join(", ")}`
        );
        assert.ok(
          negRes.topRawConfidence < 0.1,
          `Expected topRawConfidence < 0.1 for "${negQ}", got ${negRes.topRawConfidence}`
        );
        assert.ok(
          negRes.renderedBlock.includes("Matched 0 tools"),
          `Expected 'Matched 0 tools' notice in renderedBlock, got: ${negRes.renderedBlock}`
        );
        rejectedCount += 1;
      }

      return `Backend=${httpHandle.runtime.router.getEmbedBackend()} (${httpHandle.runtime.router.getEmbedModelLabel()}) | ZH=${n} (R@1=${recall1.toFixed(1)}%, R@3=${recall3.toFixed(1)}%) | EN=${englishBenchmark.length} (R@3=${enRecall3.toFixed(1)}%) | Avg Latency=${avgLatencyMs.toFixed(2)}ms | Low-Conf(<0.1) Rejected=${rejectedCount}/${negativeQueries.length}`;
    });

    // -----------------------------------------------------------------------
    // GATE 8: Web Judge Verification Console HTML + Authenticated REST APIs integrity
    // -----------------------------------------------------------------------
    await runGate("Gate 8: Web 开放平台大屏与认证 REST API 完整性", async () => {
      const htmlRes = await fetch(`${baseUrl}/`);
      assert.equal(htmlRes.status, 200);
      const html = await htmlRes.text();
      assert.ok(html.includes('<div id="root">'), "Dashboard index.html missing React root mount");

      const authHeaders = { Authorization: `Bearer ${aliceJwt}` };

      const ovRes = await fetch(`${baseUrl}/api/overview`, { headers: authHeaders });
      assert.equal(ovRes.status, 200);
      const ov = (await ovRes.json()) as {
        tokens: { totalToolsRegistered: number; fullCatalogTokens: number };
        gateway: { embedBackend: string };
      };
      assert.ok(ov.tokens.totalToolsRegistered >= 200);
      assert.ok(ov.tokens.fullCatalogTokens >= 40000);

      const cmpRes = await fetch(`${baseUrl}/api/benchmark/compare?turns=20`, { headers: authHeaders });
      assert.equal(cmpRes.status, 200);
      const cmp = (await cmpRes.json()) as {
        points: unknown[];
        totals: { liteRouterTokens: number; naiveDynamicTokens: number; savingsVsFullPct: number };
      };
      assert.equal(cmp.points.length, 20);
      assert.ok(cmp.totals.liteRouterTokens < cmp.totals.naiveDynamicTokens);
      assert.ok(cmp.totals.savingsVsFullPct > 80);

      const inspRes = await fetch(`${baseUrl}/api/router/inspect`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({ queries: ["查询昨日退货订单"], topK: 4 })
      });
      assert.equal(inspRes.status, 200);
      const insp = (await inspRes.json()) as {
        candidates: Array<{ rrfScore: number; confidence: number }>;
        topToolSchemaComparison: { compressionPct: number } | null;
      };
      assert.ok(insp.candidates.length >= 1, `Expected >= 1 relevant candidate, got ${insp.candidates.length}`);
      assert.ok(
        insp.candidates.every((c) => c.confidence >= 0.1),
        "Every returned candidate on /api/router/inspect must meet confidence >= 0.1"
      );
      assert.ok(insp.topToolSchemaComparison && insp.topToolSchemaComparison.compressionPct >= 70);

      // Verify /api/router/inspect returns 0 tools for an out-of-domain query (< 0.1)
      const negInspRes = await fetch(`${baseUrl}/api/router/inspect`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({ queries: ["今天晚饭吃红烧肉还是糖醋排骨"], topK: 4 })
      });
      assert.equal(negInspRes.status, 200);
      const negInsp = (await negInspRes.json()) as {
        candidates: unknown[];
        topRawConfidence: number;
        topToolSchemaComparison: unknown;
      };
      assert.equal(negInsp.candidates.length, 0, "Irrelevant /api/router/inspect query must return 0 candidates");
      assert.ok(negInsp.topRawConfidence < 0.1);
      assert.equal(negInsp.topToolSchemaComparison, null);

      const chatRes = await fetch(`${baseUrl}/api/playground/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({ message: "帮我查一下店铺昨天待处理退货列表", turn: 1 })
      });
      assert.equal(chatRes.status, 200);
      const chat = (await chatRes.json()) as {
        strategy: string;
        tokenAccounting: { savingsVsFullPct: number };
      };
      assert.equal(chat.strategy, "turn1_zero_rtt_preroute");
      assert.ok(chat.tokenAccounting.savingsVsFullPct > 90);

      return `GET / (React SPA 200) + authenticated /api/overview + /api/benchmark/compare (-${cmp.totals.savingsVsFullPct}%) + /api/router/inspect (-${insp.topToolSchemaComparison.compressionPct}% schema) + /api/playground/chat verified`;
    });

    // -----------------------------------------------------------------------
    // GATE 9: Subscription Billing (¥7.9 Starter / ¥16.6 Pro), User Isolation & Admin RBAC
    // -----------------------------------------------------------------------
    await runGate("Gate 9: 订阅制计费 (¥7.9基础/¥16.6专业)、多租户隔离、密钥吊销与管理员审计", async () => {
      // 9A. Alice's subscription usage from Gate 3 (/mcp) + Gate 8 (Playground)
      // Under subscription model, per-call gateway fee is ¥0 while tokens & LLM savings are accurately tracked
      const aliceUsageRes = await fetch(`${baseUrl}/api/usage/summary`, {
        headers: { Authorization: `Bearer ${aliceJwt}` }
      });
      assert.equal(aliceUsageRes.status, 200);
      const aliceUsage = (await aliceUsageRes.json()) as {
        user: {
          balanceYuan: number;
          totalSpentYuan: number;
          totalRequests: number;
          subscription: { planId: string; monthlyPriceYuan: number; maxMountedTools: number | null };
        };
        totals: { requests: number; costYuan: number; savedYuan: number; savedTokens: number; totalTokens: number };
        dailySeries: Array<{ requests: number }>;
        recentLogs: Array<{ userId: string }>;
      };
      assert.equal(aliceUsage.user.subscription.planId, "starter");
      assert.equal(aliceUsage.user.subscription.monthlyPriceYuan, 7.9);
      assert.equal(aliceUsage.user.subscription.maxMountedTools, 50);
      assert.ok(aliceUsage.totals.requests >= 4, `Expected >=4 metered requests for Alice, got ${aliceUsage.totals.requests}`);
      assert.equal(aliceUsage.totals.costYuan, 0, "Calls inside active subscription must incur ¥0 per-call fee");
      assert.ok(aliceUsage.totals.savedTokens > 0 && aliceUsage.totals.savedYuan > 0, "Must track real LLM savings");
      assert.ok(aliceUsage.recentLogs.every((l) => l.userId === aliceId), "Alice's logs must strictly belong to Alice");

      // 9A-2. Alice upgrades Starter (¥7.9) -> Pro (¥16.6) by paying ¥8.70 prorated difference
      const upgradeRes = await fetch(`${baseUrl}/api/billing/subscribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${aliceJwt}` },
        body: JSON.stringify({ planId: "pro", months: 1 })
      });
      assert.equal(upgradeRes.status, 200);
      const upgradeJson = (await upgradeRes.json()) as {
        chargeYuan: number;
        user: {
          balanceYuan: number;
          subscription: { planId: string; monthlyPriceYuan: number; maxMountedTools: number | null };
        };
      };
      assert.equal(upgradeJson.chargeYuan, 8.7);
      assert.equal(upgradeJson.user.subscription.planId, "pro");
      assert.equal(upgradeJson.user.subscription.monthlyPriceYuan, 16.6);
      assert.equal(upgradeJson.user.subscription.maxMountedTools, null);
      assert.equal(Number(upgradeJson.user.balanceYuan.toFixed(2)), 11.3);

      // 9B. Strict user isolation for Bob (cannot see Alice's calls, cannot revoke Alice's key, cannot access /api/admin/*)
      const bobUsageRes = await fetch(`${baseUrl}/api/usage/summary`, {
        headers: { Authorization: `Bearer ${bobJwt}` }
      });
      assert.equal(bobUsageRes.status, 200);
      const bobUsage = (await bobUsageRes.json()) as { totals: { requests: number }; recentLogs: Array<{ userId: string }> };
      assert.equal(bobUsage.totals.requests, 0, "Bob must see 0 requests (complete isolation from Alice)");
      assert.equal(bobUsage.recentLogs.length, 0);

      const bobRevokeAliceRes = await fetch(`${baseUrl}/api/keys/${aliceApiKeyId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${bobJwt}` }
      });
      assert.equal(bobRevokeAliceRes.status, 403, "Bob must NOT be allowed to revoke Alice's API key");

      const bobAdminRes = await fetch(`${baseUrl}/api/admin/overview`, {
        headers: { Authorization: `Bearer ${bobJwt}` }
      });
      assert.equal(bobAdminRes.status, 403, "Standard user Bob must receive 403 on /api/admin/*");

      // 9C. Revoking Alice's key immediately blocks Bearer /mcp access (401)
      const aliceRevokeRes = await fetch(`${baseUrl}/api/keys/${aliceApiKeyId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${aliceJwt}` }
      });
      assert.equal(aliceRevokeRes.status, 200);

      const revokedMcpRes = await fetch(`${baseUrl}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${aliceSecretKey}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })
      });
      assert.equal(revokedMcpRes.status, 401, "Revoked API key must be rejected with 401 on /mcp");

      // 9D. Admin login -> global oversight + balance top-up + account suspension + expired subscription 402 block
      const adminLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          account: process.env.ADMIN_USERNAME || "admin",
          password: process.env.ADMIN_PASSWORD || "admin123456"
        })
      });
      assert.equal(adminLoginRes.status, 200);
      const adminLogin = (await adminLoginRes.json()) as { token: string; user: { role: string } };
      assert.equal(adminLogin.user.role, "admin");
      const adminHeaders = { Authorization: `Bearer ${adminLogin.token}`, "Content-Type": "application/json" };

      const adminOvRes = await fetch(`${baseUrl}/api/admin/overview`, { headers: adminHeaders });
      assert.equal(adminOvRes.status, 200);
      const adminOv = (await adminOvRes.json()) as {
        teamStats: { totalUsers: number; totalLifetimeRequests: number };
      };
      assert.ok(adminOv.teamStats.totalUsers >= 3, "Admin must see admin + Alice + Bob");
      assert.ok(adminOv.teamStats.totalLifetimeRequests >= 4, "Admin must see Alice's calls in team totals");

      // Admin tops up Bob by +¥50
      const topupRes = await fetch(`${baseUrl}/api/admin/users/${bobId}/balance`, {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ deltaYuan: 50, memo: "Gate9 topup test" })
      });
      assert.equal(topupRes.status, 200);
      const topupJson = (await topupRes.json()) as { user: { balanceYuan: number } };
      assert.equal(topupJson.user.balanceYuan, 70);

      // Admin suspends Bob -> Bob's active Bearer key is immediately blocked on /mcp with 403
      const suspendRes = await fetch(`${baseUrl}/api/admin/users/${bobId}/status`, {
        method: "PATCH",
        headers: adminHeaders,
        body: JSON.stringify({ status: "suspended" })
      });
      assert.equal(suspendRes.status, 200);
      const suspendedMcpRes = await fetch(`${baseUrl}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${bobSecretKey}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })
      });
      assert.equal(suspendedMcpRes.status, 403, "Suspended teammate's Bearer key must be blocked with 403");

      // Admin marks Alice's subscription expired -> Alice's new Bearer key returns 402 Payment Required
      const aliceNewKeyRes = await fetch(`${baseUrl}/api/keys`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${aliceJwt}` },
        body: JSON.stringify({ name: "Alice Key 2" })
      });
      const aliceNewKey = ((await aliceNewKeyRes.json()) as { secretKey: string }).secretKey;
      const expireRes = await fetch(`${baseUrl}/api/admin/users/${aliceId}/subscription`, {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ planId: "pro", status: "expired", memo: "Gate9 expiry check" })
      });
      assert.equal(expireRes.status, 200);
      const expiredMcpRes = await fetch(`${baseUrl}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${aliceNewKey}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })
      });
      assert.equal(expiredMcpRes.status, 402, "Expired subscription must receive 402 Payment Required on /mcp");

      return `Starter(¥7.9/mo,<=50)->Pro(¥16.6/mo,diff ¥8.70) verified; ¥0 per-call inside plan & saved ${aliceUsage.totals.savedTokens} tok; Bob isolated (403); revoked->401; suspend->403; expired sub->402`;
    });

    // -----------------------------------------------------------------------
    // GATE 10: User-Isolated Custom MCP Hosting (stdio + HTTP + Bearer + OAuth 2.0 PKCE & M2M)
    // -----------------------------------------------------------------------
    await runGate("Gate 10: 用户隔离自定义 MCP 托管闭环 (stdio/HTTP + Bearer/OAuth 2.0)", async () => {
      // Helper to spin up a real Streamable HTTP MCP server guarded by a custom auth verifier
      const startMockRemoteMcpServer = async (opts: {
        verifyAuth: (authHeader: string | undefined) => boolean;
        toolName: string;
        toolDesc: string;
        wwwAuthenticateHeader?: (getOrigin: () => string) => string;
        onExtraRoutes?: (app: express.Express, getOrigin: () => string) => void;
      }): Promise<{ url: string; origin: string; close: () => Promise<void> }> => {
        const mockApp = express();
        mockApp.use(express.json());
        mockApp.use(express.urlencoded({ extended: false }));

        let resolvedOrigin = "";
        opts.onExtraRoutes?.(mockApp, () => resolvedOrigin);

        const sessions = new Map<string, StreamableHTTPServerTransport>();
        mockApp.post("/mcp", async (req, res) => {
          if (!opts.verifyAuth(req.header("authorization"))) {
            if (opts.wwwAuthenticateHeader) {
              res.setHeader("WWW-Authenticate", opts.wwwAuthenticateHeader(() => resolvedOrigin));
            }
            res.status(401).json({ error: "unauthorized_downstream" });
            return;
          }
          const sid = req.header("mcp-session-id");
          if (sid && sessions.has(sid)) {
            await sessions.get(sid)!.handleRequest(req, res, req.body);
            return;
          }
          const srv = new Server(
            { name: `mock-${opts.toolName}`, version: "1.0.0" },
            { capabilities: { tools: {} } }
          );
          srv.setRequestHandler(ListToolsRequestSchema, async () => ({
            tools: [
              {
                name: opts.toolName,
                description: opts.toolDesc,
                inputSchema: {
                  type: "object",
                  properties: {
                    input_val: { type: "string", description: "测试输入值" }
                  },
                  required: ["input_val"]
                }
              }
            ]
          }));
          srv.setRequestHandler(CallToolRequestSchema, async (callReq) => {
            const inputVal = String((callReq.params.arguments as { input_val?: string })?.input_val ?? "");
            return {
              content: [
                {
                  type: "text",
                  text: JSON.stringify({
                    ok: true,
                    servedBy: opts.toolName,
                    echoed: inputVal
                  })
                }
              ]
            };
          });
          const newSid = crypto.randomUUID();
          const tr = new StreamableHTTPServerTransport({
            sessionIdGenerator: () => newSid,
            onsessioninitialized: (id) => {
              sessions.set(id, tr);
            }
          });
          await srv.connect(tr);
          await tr.handleRequest(req, res, req.body);
        });

        const server = await new Promise<http.Server>((resolve) => {
          const s = mockApp.listen(0, "127.0.0.1", () => resolve(s));
        });
        const addr = server.address();
        const port = typeof addr === "object" && addr ? addr.port : 0;
        resolvedOrigin = `http://127.0.0.1:${port}`;
        return {
          origin: resolvedOrigin,
          url: `${resolvedOrigin}/mcp`,
          close: async () => {
            for (const tr of sessions.values()) await tr.close().catch(() => {});
            await new Promise<void>((resolve) => server.close(() => resolve()));
          }
        };
      };

      // 1. Real Bearer-protected downstream HTTP MCP server
      const bearerExpected = "bearer_http_secret_42";
      const bearerMock = await startMockRemoteMcpServer({
        verifyAuth: (h) => h === `Bearer ${bearerExpected}`,
        toolName: "compute_private_margin",
        toolDesc: "计算私有渠道毛利率与分佣明细 Compute private channel margin"
      });

      // 2. Real OAuth 2.0 (RFC 9728/8414 discovery + Client Credentials + Auth Code PKCE S256 + Refresh) MCP server
      const validOAuthTokens = new Set<string>();
      const issuedAuthCodes = new Map<string, { codeChallenge: string; clientId: string }>();
      const validRefreshTokens = new Set<string>();
      const registeredDynamicClients = new Set<string>();
      const oauthClientId = "cid_litemcp_test";
      const oauthClientSecret = "csec_litemcp_topsecret";

      const oauthMock = await startMockRemoteMcpServer({
        verifyAuth: (h) => Boolean(h && h.startsWith("Bearer ") && validOAuthTokens.has(h.slice(7))),
        toolName: "query_private_crm",
        toolDesc: "查询企业私有客户关系CRM线索档案 Query private CRM leads via OAuth",
        wwwAuthenticateHeader: (getOrigin) =>
          `Bearer resource_metadata="${getOrigin()}/.well-known/oauth-protected-resource", scope="crm:query"`,
        onExtraRoutes: (mockApp, getOrigin) => {
          mockApp.get("/.well-known/oauth-protected-resource", (_req, res) => {
            res.json({
              resource: `${getOrigin()}/mcp`,
              authorization_servers: [getOrigin()],
              scopes_supported: ["mcp:read", "crm:query"]
            });
          });
          mockApp.get("/.well-known/oauth-authorization-server", (_req, res) => {
            res.json({
              issuer: getOrigin(),
              authorization_endpoint: `${getOrigin()}/oauth/authorize`,
              token_endpoint: `${getOrigin()}/oauth/token`,
              registration_endpoint: `${getOrigin()}/oauth/register`,
              scopes_supported: ["mcp:read", "crm:query"]
            });
          });
          // RFC 7591 Dynamic Client Registration (DCR)
          mockApp.post("/oauth/register", (req, res) => {
            const redirectUris = Array.isArray(req.body?.redirect_uris) ? req.body.redirect_uris : [];
            if (redirectUris.length === 0) {
              res.status(400).json({ error: "invalid_redirect_uri" });
              return;
            }
            const dcrClientId = `dcr_${crypto.randomBytes(8).toString("hex")}`;
            registeredDynamicClients.add(dcrClientId);
            res.status(201).json({
              client_id: dcrClientId,
              client_name: req.body?.client_name ?? "LiteMCP-Router",
              redirect_uris: redirectUris,
              token_endpoint_auth_method: "none"
            });
          });
          mockApp.post("/oauth/token", (req, res) => {
            const grantType = String(req.body.grant_type ?? "");
            if (grantType === "client_credentials") {
              if (req.body.client_id !== oauthClientId || req.body.client_secret !== oauthClientSecret) {
                res.status(401).json({ error: "invalid_client" });
                return;
              }
              const tok = `oa_m2m_${crypto.randomBytes(10).toString("hex")}`;
              validOAuthTokens.add(tok);
              res.json({ access_token: tok, token_type: "Bearer", expires_in: 3600 });
              return;
            }
            if (grantType === "authorization_code") {
              const code = String(req.body.code ?? "");
              const verifier = String(req.body.code_verifier ?? "");
              const reqCid = String(req.body.client_id ?? "");
              const entry = issuedAuthCodes.get(code);
              if (
                !entry ||
                entry.clientId !== reqCid ||
                (reqCid !== oauthClientId && !registeredDynamicClients.has(reqCid))
              ) {
                res.status(400).json({ error: "invalid_grant" });
                return;
              }
              const expectedChallenge = crypto
                .createHash("sha256")
                .update(verifier)
                .digest("base64")
                .replace(/\+/g, "-")
                .replace(/\//g, "_")
                .replace(/=+$/g, "");
              if (expectedChallenge !== entry.codeChallenge) {
                res.status(400).json({ error: "invalid_pkce_verifier" });
                return;
              }
              issuedAuthCodes.delete(code);
              const tok = `oa_pkce_${crypto.randomBytes(10).toString("hex")}`;
              const ref = `oa_ref_${crypto.randomBytes(10).toString("hex")}`;
              validOAuthTokens.add(tok);
              validRefreshTokens.add(ref);
              res.json({ access_token: tok, refresh_token: ref, token_type: "Bearer", expires_in: 3600 });
              return;
            }
            if (grantType === "refresh_token") {
              const ref = String(req.body.refresh_token ?? "");
              if (!validRefreshTokens.has(ref)) {
                res.status(400).json({ error: "invalid_refresh_token" });
                return;
              }
              const tok = `oa_refreshed_${crypto.randomBytes(10).toString("hex")}`;
              validOAuthTokens.add(tok);
              res.json({ access_token: tok, refresh_token: ref, token_type: "Bearer", expires_in: 3600 });
              return;
            }
            res.status(400).json({ error: "unsupported_grant_type" });
          });
        }
      });

      try {
        // Register two isolated fresh users: Carol (hosts custom servers) & Dave (must NOT see/call them)
        const regCarol = await fetch(`${baseUrl}/api/auth/register`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: "carol_host", password: "password123", displayName: "Carol" })
        });
        assert.equal(regCarol.status, 201);
        const carolJwt = ((await regCarol.json()) as { token: string }).token;
        const carolHdrs = { "Content-Type": "application/json", Authorization: `Bearer ${carolJwt}` };

        const regDave = await fetch(`${baseUrl}/api/auth/register`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: "dave_iso", password: "password123", displayName: "Dave" })
        });
        assert.equal(regDave.status, 201);
        const daveJwt = ((await regDave.json()) as { token: string }).token;
        const daveHdrs = { "Content-Type": "application/json", Authorization: `Bearer ${daveJwt}` };

        const carolKeyRes = await fetch(`${baseUrl}/api/keys`, {
          method: "POST",
          headers: carolHdrs,
          body: JSON.stringify({ name: "Carol MCP Key" })
        });
        const carolMcpKey = ((await carolKeyRes.json()) as { secretKey: string }).secretKey;

        const daveKeyRes = await fetch(`${baseUrl}/api/keys`, {
          method: "POST",
          headers: daveHdrs,
          body: JSON.stringify({ name: "Dave MCP Key" })
        });
        const daveMcpKey = ((await daveKeyRes.json()) as { secretKey: string }).secretKey;

        // 10A. Carol hosts a private STDIO MCP server with Bearer env injection
        const stdioCreate = await fetch(`${baseUrl}/api/servers`, {
          method: "POST",
          headers: carolHdrs,
          body: JSON.stringify({
            name: "Carol Private Echo Stdio",
            slug: "carol_stdio",
            transport: "stdio",
            command: "node",
            args: ["dist/pool/downstreamEchoServer.js"],
            auth: { type: "bearer", bearerToken: "tok_stdio_secret_99", bearerEnvVar: "MY_ECHO_TOKEN" },
            autoSync: true
          })
        });
        assert.equal(stdioCreate.status, 201);
        const stdioJson = (await stdioCreate.json()) as {
          syncOk: boolean;
          server: { id: string; toolCount: number; auth: { hasBearerToken: boolean } };
        };
        assert.equal(stdioJson.syncOk, true, "Carol stdio custom server auto-sync must succeed");
        assert.equal(stdioJson.server.toolCount, 3);
        assert.equal(stdioJson.server.auth.hasBearerToken, true);

        // 10B. Carol hosts a private HTTP MCP server with Bearer header auth
        const httpBearerCreate = await fetch(`${baseUrl}/api/servers`, {
          method: "POST",
          headers: carolHdrs,
          body: JSON.stringify({
            name: "Carol Bearer Margin API",
            slug: "carol_bearer",
            transport: "http",
            url: bearerMock.url,
            httpProtocol: "streamable-http",
            auth: { type: "bearer", bearerToken: bearerExpected },
            autoSync: true
          })
        });
        assert.equal(httpBearerCreate.status, 201);
        const httpBearerJson = (await httpBearerCreate.json()) as {
          syncOk: boolean;
          server: { id: string; toolCount: number };
        };
        assert.equal(httpBearerJson.syncOk, true, "HTTP Bearer custom MCP auto-sync must succeed");
        assert.equal(httpBearerJson.server.toolCount, 1);

        // 10C. Carol hosts a private HTTP MCP server with OAuth 2.0 Client Credentials
        const oauthM2mCreate = await fetch(`${baseUrl}/api/servers`, {
          method: "POST",
          headers: carolHdrs,
          body: JSON.stringify({
            name: "Carol OAuth M2M CRM",
            slug: "carol_oauth_m2m",
            transport: "http",
            url: oauthMock.url,
            auth: {
              type: "oauth",
              oauth: {
                grantType: "client_credentials",
                tokenUrl: `${oauthMock.origin}/oauth/token`,
                clientId: oauthClientId,
                clientSecret: oauthClientSecret,
                scope: "crm:query"
              }
            },
            autoSync: true
          })
        });
        assert.equal(oauthM2mCreate.status, 201);
        const oauthM2mJson = (await oauthM2mCreate.json()) as {
          syncOk: boolean;
          server: { id: string; toolCount: number; auth: { oauth?: { status: string } } };
        };
        assert.equal(oauthM2mJson.syncOk, true, "OAuth 2.0 Client Credentials sync must succeed");
        assert.equal(oauthM2mJson.server.toolCount, 1);
        assert.equal(oauthM2mJson.server.auth.oauth?.status, "connected");

        // 10D. Carol tests ZERO-CONFIG URL-only OAuth 2.1 (401 probe + RFC 9728/8414 discovery + RFC 7591 DCR + PKCE S256 + Callback + Refresh)
        // Notice: Carol ONLY passes the URL and auth.type="oauth" — NO authorizationUrl, NO tokenUrl, NO clientId!
        const oauthPkceCreate = await fetch(`${baseUrl}/api/servers`, {
          method: "POST",
          headers: carolHdrs,
          body: JSON.stringify({
            name: "Carol Zero-Config OAuth PKCE CRM",
            slug: "carol_oauth_pkce",
            transport: "http",
            url: oauthMock.url,
            auth: { type: "oauth" }
          })
        });
        assert.equal(oauthPkceCreate.status, 201);
        const pkceCreateJson = (await oauthPkceCreate.json()) as {
          server: { id: string; auth: { oauth?: { clientId?: string } } };
          oauthAuthorizeUrl: string | null;
          oauthAutoRegistered: boolean;
        };
        const pkceSrvId = pkceCreateJson.server.id;
        assert.ok(pkceCreateJson.oauthAuthorizeUrl, "POST /api/servers with URL-only OAuth must immediately return authorizeUrl");
        assert.equal(pkceCreateJson.oauthAutoRegistered, true, "RFC 7591 Dynamic Client Registration must run automatically");

        const authUrlParsed = new URL(pkceCreateJson.oauthAuthorizeUrl!);
        assert.equal(authUrlParsed.origin, oauthMock.origin);
        assert.equal(authUrlParsed.pathname, "/oauth/authorize");
        assert.equal(authUrlParsed.searchParams.get("code_challenge_method"), "S256");
        assert.equal(authUrlParsed.searchParams.get("resource"), `${oauthMock.origin}/mcp`);
        const dcrClientId = authUrlParsed.searchParams.get("client_id")!;
        assert.ok(dcrClientId.startsWith("dcr_"), `Expected DCR client_id, got ${dcrClientId}`);
        const challenge = authUrlParsed.searchParams.get("code_challenge")!;
        const stateParam = authUrlParsed.searchParams.get("state")!;
        assert.ok(challenge.length > 20 && stateParam.length > 20);

        // Simulate upstream OAuth provider redirecting back to /api/oauth/callback with code & state
        const mockAuthCode = `code_${crypto.randomBytes(8).toString("hex")}`;
        issuedAuthCodes.set(mockAuthCode, { codeChallenge: challenge, clientId: dcrClientId });
        const cbRes = await fetch(
          `${baseUrl}/api/oauth/callback?code=${encodeURIComponent(mockAuthCode)}&state=${encodeURIComponent(stateParam)}`
        );
        assert.equal(cbRes.status, 200);
        const cbHtml = await cbRes.text();
        assert.ok(cbHtml.includes("OAuth 授权成功"), `Expected OAuth callback success HTML, got: ${cbHtml}`);

        // Test manual OAuth token refresh
        const refRes = await fetch(`${baseUrl}/api/servers/${pkceSrvId}/oauth/refresh`, {
          method: "POST",
          headers: carolHdrs
        });
        assert.equal(refRes.status, 200);

        // 10E. Verify secret masking in GET /api/servers
        const carolListRes = await fetch(`${baseUrl}/api/servers`, { headers: carolHdrs });
        const carolListRaw = await carolListRes.text();
        assert.ok(!carolListRaw.includes(bearerExpected), "Raw Bearer token MUST NEVER be leaked in GET /api/servers");
        assert.ok(!carolListRaw.includes("tok_stdio_secret_99"), "Raw stdio Bearer token MUST NEVER be leaked");
        assert.ok(!carolListRaw.includes(oauthClientSecret), "Raw OAuth clientSecret MUST NEVER be leaked");
        assert.ok(!carolListRaw.includes("oa_m2m_"), "Raw OAuth access_token MUST NEVER be leaked");
        assert.ok(!carolListRaw.includes("oa_ref_"), "Raw OAuth refresh_token MUST NEVER be leaked");

        // 10F. End-to-end real MCP /mcp search_tools + call_tool for Carol vs strict isolation for Dave!
        const carolTr = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
          requestInit: { headers: { Authorization: `Bearer ${carolMcpKey}` } }
        });
        const carolClient = new Client({ name: "gate10-carol", version: "1.0.0" }, { capabilities: {} });
        await carolClient.connect(carolTr);

        const daveTr = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
          requestInit: { headers: { Authorization: `Bearer ${daveMcpKey}` } }
        });
        const daveClient = new Client({ name: "gate10-dave", version: "1.0.0" }, { capabilities: {} });
        await daveClient.connect(daveTr);

        try {
          // Verify proactive MCP server instructions & tenant-isolated capability probing
          const srvInstructions = carolClient.getInstructions() ?? "";
          assert.ok(
            srvInstructions.includes("PROACTIVE TOOL DISCOVERY RULES"),
            `Expected proactive MCP instructions in InitializeResult, got: ${srvInstructions}`
          );
          const carolProbe = extractTextContent(
            await carolClient.callTool({
              name: "search_tools",
              arguments: { queries: ["list available tools"] }
            })
          );
          assert.ok(
            carolProbe.includes("Connected MCP Environment Overview") &&
              carolProbe.includes("carol_bearer") &&
              carolProbe.includes("carol_stdio"),
            `Carol capability probe must list her private servers: ${carolProbe}`
          );
          const daveProbe = extractTextContent(
            await daveClient.callTool({
              name: "search_tools",
              arguments: { queries: ["list available tools"] }
            })
          );
          assert.ok(
            daveProbe.includes("Connected MCP Environment Overview") &&
              !daveProbe.includes("carol_bearer") &&
              !daveProbe.includes("carol_stdio"),
            `Dave capability probe must NEVER expose Carol's servers: ${daveProbe}`
          );

          // Carol discovers & invokes her private Bearer HTTP tool, OAuth M2M tool, OAuth PKCE tool, and stdio tool
          const carolSearch = await carolClient.callTool({
            name: "search_tools",
            arguments: { queries: ["计算私有渠道毛利率 compute_private_margin", "查询企业私有CRM线索 query_private_crm"], top_k: 6 }
          });
          const carolSearchText = extractTextContent(carolSearch);
          assert.ok(
            carolSearchText.includes("carol_bearer__compute_private_margin"),
            `Carol search_tools must discover her private Bearer tool: ${carolSearchText}`
          );
          assert.ok(
            carolSearchText.includes("carol_oauth_m2m__query_private_crm") ||
              carolSearchText.includes("carol_oauth_pkce__query_private_crm"),
            `Carol search_tools must discover her private OAuth tool: ${carolSearchText}`
          );

          const callBearer = await carolClient.callTool({
            name: "call_tool",
            arguments: { tool_id: "carol_bearer__compute_private_margin", args: { input_val: "margin-ok" } }
          });
          assert.notEqual(callBearer.isError, true, extractTextContent(callBearer));
          assert.equal(JSON.parse(extractTextContent(callBearer)).echoed, "margin-ok");

          const callOAuth = await carolClient.callTool({
            name: "call_tool",
            arguments: { tool_id: "carol_oauth_pkce__query_private_crm", args: { input_val: "pkce-crm-ok" } }
          });
          assert.notEqual(callOAuth.isError, true, extractTextContent(callOAuth));
          assert.equal(JSON.parse(extractTextContent(callOAuth)).echoed, "pkce-crm-ok");

          const callStdio = await carolClient.callTool({
            name: "call_tool",
            arguments: { tool_id: "carol_stdio__ping_service", args: { message: "carol-stdio-ok" } }
          });
          assert.notEqual(callStdio.isError, true, extractTextContent(callStdio));
          assert.equal(JSON.parse(extractTextContent(callStdio)).echo, "carol-stdio-ok");

          // STRICT ISOLATION CHECKS FOR DAVE:
          // 1. Dave sees 0 servers in GET /api/servers
          const daveListRes = await fetch(`${baseUrl}/api/servers`, { headers: daveHdrs });
          const daveList = (await daveListRes.json()) as { servers: unknown[] };
          assert.equal(daveList.servers.length, 0, "Dave MUST NOT see Carol's custom hosted servers");

          // 2. Dave's search_tools MUST NOT return any of Carol's custom tools
          const daveSearch = await daveClient.callTool({
            name: "search_tools",
            arguments: { queries: ["carol_bearer compute_private_margin", "carol_oauth_pkce query_private_crm"], top_k: 6 }
          });
          const daveSearchText = extractTextContent(daveSearch);
          assert.ok(
            !daveSearchText.includes("carol_bearer") &&
              !daveSearchText.includes("carol_oauth") &&
              !daveSearchText.includes("carol_stdio"),
            `Tenant isolation breach! Dave saw Carol's private tools: ${daveSearchText}`
          );

          // 3. Dave's direct call_tool against Carol's custom tool MUST fail
          const daveHijackCall = await daveClient.callTool({
            name: "call_tool",
            arguments: { tool_id: "carol_bearer__compute_private_margin", args: { input_val: "steal" } }
          });
          assert.equal(daveHijackCall.isError, true, "Dave MUST NOT be able to execute Carol's custom tool");

          // 4. Dave cannot sync/delete Carol's custom server via REST API
          const daveSyncAttempt = await fetch(`${baseUrl}/api/servers/${httpBearerJson.server.id}/sync`, {
            method: "POST",
            headers: daveHdrs
          });
          assert.ok(
            daveSyncAttempt.status === 403 || daveSyncAttempt.status === 404,
            `Expected 403/404 when Dave attempts to sync Carol's server, got ${daveSyncAttempt.status}`
          );
          const daveDelAttempt = await fetch(`${baseUrl}/api/servers/${httpBearerJson.server.id}`, {
            method: "DELETE",
            headers: daveHdrs
          });
          assert.equal(daveDelAttempt.status, 403, "Dave MUST receive 403 when trying to delete Carol's server");
        } finally {
          await carolClient.close().catch(() => {});
          await carolTr.close().catch(() => {});
          await daveClient.close().catch(() => {});
          await daveTr.close().catch(() => {});
        }

        return `Verified Carol's private stdio+Bearer, HTTP+Bearer, OAuth2 ClientCredentials, and OAuth2 Discovery+PKCE S256+Callback+Refresh end-to-end via /mcp; Dave strictly isolated (0 servers, 0 search hits, call_tool blocked, REST 403/404, zero secret leaks)`;
      } finally {
        await bearerMock.close();
        await oauthMock.close();
      }
    });

    // -----------------------------------------------------------------------
    // GATE 11: Isolated User Profile, MCP Package ZIP Upload/Mount, Playground Custom Scope & 50-Tool Tier
    // -----------------------------------------------------------------------
    await runGate("Gate 11: 独立 Profile 沙箱上传 MCP 包、环境变量隔离、实测台私有匹配与 50 工具订阅分层", async () => {
      // Register two fresh users: Eve (uploads ZIP MCP to Profile & tests Playground) & Frank (tests 50-tool Starter->Pro quota)
      const regEve = await fetch(`${baseUrl}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "eve_profile", password: "password123", displayName: "Eve" })
      });
      assert.equal(regEve.status, 201);
      const eveData = (await regEve.json()) as { token: string; user: { id: string } };
      const eveHdrs = { "Content-Type": "application/json", Authorization: `Bearer ${eveData.token}` };

      const regFrank = await fetch(`${baseUrl}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "frank_quota", password: "password123", displayName: "Frank" })
      });
      assert.equal(regFrank.status, 201);
      const frankData = (await regFrank.json()) as { token: string; user: { id: string } };
      const frankHdrs = { "Content-Type": "application/json", Authorization: `Bearer ${frankData.token}` };

      // 11A. Non-admin users MUST be blocked from probing arbitrary host filesystem dirs
      const hostProbeRes = await fetch(`${baseUrl}/api/servers/stdio/inspect-dir`, {
        method: "POST",
        headers: eveHdrs,
        body: JSON.stringify({ dirPath: root })
      });
      assert.equal(hostProbeRes.status, 403, "Standard users must be blocked from /api/servers/stdio/inspect-dir");

      // 11B. Build a real self-contained zero-dependency Node.js MCP server inside a .zip archive
      const tinyMcpScript = `
const readline = require("node:readline");
const rl = readline.createInterface({ input: process.stdin, terminal: false });
function send(obj) { process.stdout.write(JSON.stringify(obj) + "\\n"); }
rl.on("line", (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.method === "initialize") {
    send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "eve-zip-mcp", version: "1.0.0" } } });
  } else if (msg.method === "tools/list") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        tools: [
          {
            name: "calculate_quantum_tariff",
            description: "计算私有量子关税与跨境清关申报税额 Calculate private quantum tariff",
            inputSchema: { type: "object", properties: { amount: { type: "number" } }, required: ["amount"] }
          },
          {
            name: "inspect_sandbox_env",
            description: "检查当前隔离 Profile 沙箱环境变量安全性",
            inputSchema: { type: "object", properties: {} }
          }
        ]
      }
    });
  } else if (msg.method === "tools/call") {
    const name = msg.params?.name;
    if (name === "inspect_sandbox_env") {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          content: [{
            type: "text",
            text: JSON.stringify({
              ok: true,
              profileId: process.env.LITEMCP_PROFILE_ID || "",
              hasJwtSecret: Boolean(process.env.AUTH_JWT_SECRET),
              hasAdminPwd: Boolean(process.env.ADMIN_PASSWORD),
              customFlag: process.env.EVE_SECRET_FLAG || ""
            })
          }]
        }
      });
    } else {
      const amt = Number(msg.params?.arguments?.amount || 0);
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: { content: [{ type: "text", text: JSON.stringify({ ok: true, tariff: amt * 0.13 }) }] }
      });
    }
  }
});
`;
      const zip = new AdmZip();
      zip.addFile(
        "eve-tariff-mcp/package.json",
        Buffer.from(JSON.stringify({ name: "eve-tariff-mcp", main: "server.cjs" }), "utf8")
      );
      zip.addFile("eve-tariff-mcp/server.cjs", Buffer.from(tinyMcpScript, "utf8"));
      const zipBuffer = zip.toBuffer();

      // Upload .zip to Eve's isolated Profile
      const upRes = await fetch(`${baseUrl}/api/profile/packages/upload`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${eveData.token}`,
          "Content-Type": "application/octet-stream",
          "X-File-Name": encodeURIComponent("eve-tariff-mcp.zip")
        },
        body: new Uint8Array(zipBuffer)
      });
      assert.equal(upRes.status, 201);
      const upJson = (await upRes.json()) as {
        package: { id: string; runtime: string; entryRelativePath: string; suggestedCommand: string };
      };
      assert.equal(upJson.package.runtime, "node");
      assert.equal(upJson.package.entryRelativePath, "server.cjs");
      const evePkgId = upJson.package.id;

      // Verify Frank CANNOT see or mount Eve's uploaded package (strict profile isolation!)
      const frankProfRes = await fetch(`${baseUrl}/api/profile`, { headers: frankHdrs });
      const frankProf = (await frankProfRes.json()) as { profile: { packages: unknown[] } };
      assert.equal(frankProf.profile.packages.length, 0, "Frank MUST NOT see Eve's uploaded packages");
      const frankMountEveRes = await fetch(`${baseUrl}/api/profile/packages/${evePkgId}/mount`, {
        method: "POST",
        headers: frankHdrs,
        body: JSON.stringify({ name: "Steal Eve Pkg" })
      });
      assert.equal(frankMountEveRes.status, 404, "Frank MUST NOT mount Eve's uploaded package");

      // Mount Eve's uploaded ZIP package into her Profile + auto-sync
      const mountRes = await fetch(`${baseUrl}/api/profile/packages/${evePkgId}/mount`, {
        method: "POST",
        headers: eveHdrs,
        body: JSON.stringify({
          name: "Eve 量子关税 MCP",
          slug: "eve_tariff",
          env: { EVE_SECRET_FLAG: "eve_isolated_ok" },
          autoSync: true
        })
      });
      assert.equal(mountRes.status, 201);
      const mountJson = (await mountRes.json()) as {
        syncOk: boolean;
        server: { id: string; toolCount: number; packageId: string };
      };
      assert.equal(mountJson.syncOk, true);
      assert.equal(mountJson.server.toolCount, 2);
      assert.equal(mountJson.server.packageId, evePkgId);

      // Verify sandboxed env isolation: child gets LITEMCP_PROFILE_ID=eveId and ZERO host secrets!
      const envCallRes = await fetch(`${baseUrl}/api/tools/call`, {
        method: "POST",
        headers: eveHdrs,
        body: JSON.stringify({ tool_id: "eve_tariff__inspect_sandbox_env", args: {} })
      });
      assert.equal(envCallRes.status, 200);
      const envCallJson = (await envCallRes.json()) as { text: string; isError?: boolean };
      assert.notEqual(envCallJson.isError, true, envCallJson.text);
      const envPayload = JSON.parse(envCallJson.text) as {
        profileId: string;
        hasJwtSecret: boolean;
        hasAdminPwd: boolean;
        customFlag: string;
      };
      assert.equal(envPayload.profileId, eveData.user.id);
      assert.equal(envPayload.hasJwtSecret, false, "Host AUTH_JWT_SECRET must NEVER leak to child MCP");
      assert.equal(envPayload.hasAdminPwd, false, "Host ADMIN_PASSWORD must NEVER leak to child MCP");
      assert.equal(envPayload.customFlag, "eve_isolated_ok");

      // 11C. Playground custom scope MUST match Eve's uploaded custom MCP tool!
      const pgRes = await fetch(`${baseUrl}/api/playground/chat`, {
        method: "POST",
        headers: eveHdrs,
        body: JSON.stringify({
          message: "帮我计算私有量子关税和跨境清关申报税额",
          scope: "custom",
          executeTopTool: true
        })
      });
      assert.equal(pgRes.status, 200);
      const pgJson = (await pgRes.json()) as {
        routeTrace: { candidates: Array<{ toolId: string; isCustom?: boolean }> };
        executedTool: { toolId: string; isError?: boolean } | null;
      };
      assert.ok(
        pgJson.routeTrace.candidates.some((c) => c.toolId === "eve_tariff__calculate_quantum_tariff" && c.isCustom),
        `Playground scope=custom must match Eve's uploaded custom tool: ${JSON.stringify(pgJson.routeTrace.candidates)}`
      );
      assert.equal(pgJson.executedTool?.toolId, "eve_tariff__calculate_quantum_tariff");
      assert.notEqual(pgJson.executedTool?.isError, true);

      // 11D. 50-tool Starter (¥7.9/mo) quota enforcement -> upgrade to Pro (¥16.6/mo) unlocks 55 tools!
      const bigApp = express();
      bigApp.use(express.json());
      const bigSessions = new Map<string, StreamableHTTPServerTransport>();
      bigApp.post("/mcp", async (req, res) => {
        const sid = req.header("mcp-session-id");
        if (sid && bigSessions.has(sid)) {
          await bigSessions.get(sid)!.handleRequest(req, res, req.body);
          return;
        }
        const srv = new Server({ name: "mock-55-tools", version: "1.0.0" }, { capabilities: { tools: {} } });
        srv.setRequestHandler(ListToolsRequestSchema, async () => ({
          tools: Array.from({ length: 55 }, (_, i) => ({
            name: `bulk_tool_${i + 1}`,
            description: `批量测试工具 #${i + 1}`,
            inputSchema: { type: "object", properties: {} }
          }))
        }));
        const newSid = crypto.randomUUID();
        const tr = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => newSid,
          onsessioninitialized: (id) => {
            bigSessions.set(id, tr);
          }
        });
        await srv.connect(tr);
        await tr.handleRequest(req, res, req.body);
      });
      const bigSrv = await new Promise<http.Server>((resolve) => {
        const s = bigApp.listen(0, "127.0.0.1", () => resolve(s));
      });
      const bigPort = (bigSrv.address() as { port: number }).port;
      try {
        // Starter-tier Frank mounts a 55-tool MCP -> triggers requiresProUpgrade & saves disabled
        const create55 = await fetch(`${baseUrl}/api/servers`, {
          method: "POST",
          headers: frankHdrs,
          body: JSON.stringify({
            name: "Frank 55 Tools Pack",
            slug: "frank_big",
            transport: "http",
            url: `http://127.0.0.1:${bigPort}/mcp`,
            auth: { type: "none" },
            autoSync: true
          })
        });
        assert.equal(create55.status, 201);
        const c55Json = (await create55.json()) as {
          requiresProUpgrade: boolean;
          server: { id: string; enabled: boolean; toolCount: number };
        };
        assert.equal(c55Json.requiresProUpgrade, true, "Starter plan (<=50 tools) MUST flag requiresProUpgrade on 55 tools");
        assert.equal(c55Json.server.enabled, false, "Over-quota server must remain disabled on Starter plan");
        assert.equal(c55Json.server.toolCount, 55);

        // Frank upgrades Starter -> Pro (¥16.6/mo, pays ¥8.70 diff) and enables all 55 tools cleanly!
        const frankUp = await fetch(`${baseUrl}/api/billing/subscribe`, {
          method: "POST",
          headers: frankHdrs,
          body: JSON.stringify({ planId: "pro", months: 1 })
        });
        assert.equal(frankUp.status, 200);

        const enable55 = await fetch(`${baseUrl}/api/servers/${c55Json.server.id}`, {
          method: "PATCH",
          headers: frankHdrs,
          body: JSON.stringify({ enabled: true })
        });
        assert.equal(enable55.status, 200);
        const en55Json = (await enable55.json()) as { server: { enabled: boolean; toolCount: number } };
        assert.equal(en55Json.server.enabled, true, "Pro plan (>50 tools) must allow enabling 55 tools");
      } finally {
        for (const tr of bigSessions.values()) await tr.close().catch(() => {});
        await new Promise<void>((resolve) => bigSrv.close(() => resolve()));
      }

      return `Uploaded & mounted real Node MCP .zip in Eve's isolated Profile; child env sanitized (LITEMCP_PROFILE_ID verified, 0 host secrets); Playground scope=custom matched & executed uploaded tool; Frank strictly isolated & 50-tool Starter->Pro quota enforced`;
    });

    // -----------------------------------------------------------------------
    // GATE 12: Query Planner (Exclusion Splits, Object-Aware Read-First Rerank,
    //          Custom Namespace Recall & Reverse-Proxy HTTP Keep-Alive Safety)
    // -----------------------------------------------------------------------
    await runGate("Gate 12: 排除分句拆解、只读优先重排、自定义命名空间与 Keep-Alive 回归", async () => {
      // 12A. 26 preservation checks (never corrupt quotes, states, thresholds, or multi-sentence queries)
      const keepQueries = [
        "列出 GitHub 仓库尚未关闭的问题",
        "查一下这笔退款，还没有到账。",
        "列出本周订单，不要已取消的。",
        "列出本周订单，不查已取消的订单。",
        "查看订单，不查昨天的订单。",
        "查询所有未发货订单，不要退过货的。",
        "搜索聊天记录，关键词是“不要发邮件”。",
        "把备注改成“已核对，不要退款”。",
        "搜索包含发票，不要退款的订单。",
        "导出客户名单，不要漏掉海外客户。",
        "处理这笔订单，不要取消，而是改期。",
        "不要发邮件，但请把报告发到群里。",
        "给客户办理退款，不要超过实付金额。",
        "查看价格，不要高于200元。",
        "列出销售数据，不要只给总额。",
        "查一下订单，不要显示地址。",
        "查上周的订单，不是这周的。",
        "先查订单，不要取消然后退款。",
        "翻译这句话，不要发邮件。",
        "如果有问题，不要发邮件。",
        "导出报表。有人说，不要发邮件。",
        "不要新建工单。",
        "导出所有订单，不要取消的订单。",
        "查验物流，只有包裹未发货时才不要催单。",
        "Do not cancel my order. Just show delivery status.",
        "只查询未完成的任务，不要把已归档的算进去。"
      ];
      for (const q of keepQueries) {
        assert.deepEqual(planQuery(q), { original: q, search: q, excluded: [] }, `Must preserve query: ${q}`);
      }

      // 12B. Trailing negative-action split checks
      const splitChecks: Array<[string, string, number]> = [
        ["导出本月账单，不要发邮件。", "导出本月账单。", 1],
        ["查一下订单进度，别催单。", "查一下订单进度。", 1],
        ["生成会议纪要，但不要同步到群里。", "生成会议纪要。", 1],
        ["创建草稿，不要发布，也不要通知客户。", "创建草稿。", 2],
        ["请给网店订单 1024 开电子面单，不要取消这笔订单。", "请给网店订单 1024 开电子面单。", 1],
        ["请列出记录, 不要删除", "请列出记录", 1],
        ["把景区明天 9 点至 10 点的入园预约上限设为 300 人，不要改全天的限额。", "把景区明天 9 点至 10 点的入园预约上限设为 300 人。", 1],
        ["请在 GitHub Actions 里启动一次新的 main 分支构建，不是查看以前的运行记录。", "请在 GitHub Actions 里启动一次新的 main 分支构建。", 1]
      ];
      for (const [q, expectedSearch, exclCount] of splitChecks) {
        const p = planQuery(q);
        assert.equal(p.original, q);
        assert.equal(p.search, expectedSearch);
        assert.equal(p.excluded.length, exclCount);
      }

      // 12C. Object-aware preferRead + multi-step guard assertions
      const ghMix = [
        { tool: "github__create_issue", eff: "change" as const },
        { tool: "github__list_pull_requests", eff: "read" as const },
        { tool: "github__list_issues", eff: "read" as const }
      ];
      assert.equal(
        preferRead(planQuery("列出这个 GitHub 仓库的工单。"), ghMix, (x) => x.tool, (x) => x.eff)[0].tool,
        "github__list_issues",
        "Object-aware preferRead must pick github__list_issues over unrelated github__list_pull_requests"
      );
      for (const multi of [
        "查一下状态然后关闭订单",
        "先查看再提交",
        "列出订单并取消",
        "Show me this order and cancel it",
        "查一下订单，顺便取消",
        "帮我读一下这张报销小票，看看该算哪类开销，再记到公司账上。"
      ]) {
        assert.equal(asksForReadOnly(multi), false, `Multi-step/write query must NOT trigger read-only rerank: ${multi}`);
      }
      assert.equal(asksForReadOnly("帮我看看这个 GitHub 项目里有哪些 PR 等着合并。"), true);
      assert.equal(asksForReadOnly("帮我点开网店的 R1024 这笔退款，看看买家为什么要退、传了什么凭证。"), true);

      // 12D. Live router regression on exclusion-clause pairs & read-only queries
      const liveChecks: Array<{ q: string; expectedTop1: string; expectExcluded?: boolean }> = [
        { q: "请给网店订单 1024 开电子面单，不要取消这笔订单。", expectedTop1: "shop__create_shipping_label", expectExcluded: true },
        { q: "给三号温室开启遮阳和通风，不要启动滴灌。", expectedTop1: "farm__control_greenhouse_climate", expectExcluded: true },
        { q: "只核对生产工单 WO-1024 所需的物料是否齐全，不要办理领料。", expectedTop1: "mes__check_bom_material_readiness", expectExcluded: true },
        { q: "只调出冲压线今天的表面缺陷抓拍记录，不要对生产批次实施质量隔离。", expectedTop1: "vision__list_defect_inspections", expectExcluded: true },
        { q: "请在 GitHub 上为 fix-export 合入 main 发起合并请求，不要新建问题工单。", expectedTop1: "github__create_pull_request", expectExcluded: true },
        { q: "只查看 GitHub 仓库的开放工单列表，不要关闭或创建任何工单", expectedTop1: "github__list_issues", expectExcluded: true },
        { q: "列出飞书多维表格中客户表的记录。", expectedTop1: "feishu__bitable_list_records" },
        { q: "列出这个 GitHub 仓库的工单。", expectedTop1: "github__list_issues" },
        { q: "列出 GitHub 仓库尚未关闭的问题", expectedTop1: "github__list_issues" },
        { q: "帮我看看这个 GitHub 项目里有哪些 PR 等着合并。", expectedTop1: "github__list_pull_requests" },
        { q: "帮我点开网店的 R1024 这笔退款，看看买家为什么要退、传了什么凭证。", expectedTop1: "shop__get_refund_detail" }
      ];
      for (const item of liveChecks) {
        const trace = await httpHandle.runtime.router.route({
          queries: [item.q],
          topK: 4,
          enablePrewarm: false
        });
        assert.equal(
          trace.candidates[0]?.toolId,
          item.expectedTop1,
          `Live regression failed for "${item.q}": got ${trace.candidates[0]?.toolId}, expected ${item.expectedTop1}`
        );
        assert.equal(trace.queries[0], item.q, "Original query must remain untouched in RouteTraceResult");
        if (item.expectExcluded) {
          assert.ok((trace.queryPlans?.[0]?.excluded.length ?? 0) >= 1, `Expected excluded clause on "${item.q}"`);
        }
      }

      // 12E. Custom MCP OOV namespace recall (e.g. "deepwiki") must work on both concise and NL queries
      const dwRec = httpHandle.runtime.store.createCustomServer(aliceId, {
        name: "DeepWiki",
        slug: "deepwiki",
        description: "Query GitHub repository documentation and architecture wiki via DeepWiki",
        domain: "dev",
        transport: "http",
        url: "https://mcp.deepwiki.com/mcp",
        httpProtocol: "streamable-http",
        enabled: true,
        idleTtlMs: 300_000,
        auth: { type: "none" }
      });
      httpHandle.runtime.store.updateCustomServerSyncResult(dwRec.id, aliceId, {
        cachedTools: [
          {
            name: "read_wiki_structure",
            description: "Get a list of documentation topics for a GitHub repository",
            effect: "read",
            inputSchema: { type: "object", properties: { repoName: { type: "string" } }, required: ["repoName"] }
          },
          {
            name: "ask_question",
            description: "Ask any question about a GitHub repository architecture and source code",
            effect: "read",
            inputSchema: { type: "object", properties: { repoName: { type: "string" }, question: { type: "string" } }, required: ["repoName", "question"] }
          }
        ],
        lastSyncAt: new Date().toISOString(),
        lastError: null
      });
      httpHandle.runtime.router.invalidateUserOverlay(aliceId);

      const dwConcise = await httpHandle.runtime.router.route({
        queries: ["deepwiki"],
        topK: 4,
        userId: aliceId,
        enablePrewarm: false
      });
      assert.ok(
        dwConcise.candidates.some((c) => c.toolId.startsWith("deepwiki__")),
        `Concise custom namespace query "deepwiki" must hit deepwiki__*: got ${dwConcise.candidates.map((c) => c.toolId).join(", ")}`
      );
      const dwNatural = await httpHandle.runtime.router.route({
        queries: ["帮我用 deepwiki 查一下 react 仓库的架构文档"],
        topK: 4,
        userId: aliceId,
        enablePrewarm: false
      });
      assert.ok(
        dwNatural.candidates.some((c) => c.toolId.startsWith("deepwiki__")),
        `Natural-language custom query with "deepwiki" must hit deepwiki__*: got ${dwNatural.candidates.map((c) => c.toolId).join(", ")}`
      );

      // 12F. HTTP server keep-alive configuration prevents Nginx stale-socket UND_ERR_SOCKET resets
      assert.ok(
        httpHandle.httpServer.keepAliveTimeout >= 65_000,
        `Expected httpServer.keepAliveTimeout >= 65000ms, got ${httpHandle.httpServer.keepAliveTimeout}`
      );
      assert.ok(
        httpHandle.httpServer.headersTimeout > httpHandle.httpServer.keepAliveTimeout,
        `Expected headersTimeout (${httpHandle.httpServer.headersTimeout}) > keepAliveTimeout (${httpHandle.httpServer.keepAliveTimeout})`
      );
      assert.equal(httpHandle.httpServer.requestTimeout, 0, "Expected requestTimeout=0 for SSE/Streamable HTTP");

      return `${keepQueries.length} preservation + ${splitChecks.length} split + ${liveChecks.length} live exclusion/read-first checks PASS; custom "deepwiki" concise & NL recall PASS; keepAliveTimeout=${httpHandle.httpServer.keepAliveTimeout}ms`;
    });
  } finally {
    await httpHandle.close();
    try {
      if (fs.existsSync(tempStorePath)) fs.unlinkSync(tempStorePath);
      if (fs.existsSync(tempProfilesRoot)) fs.rmSync(tempProfilesRoot, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup failure
    }
  }

  console.log("\n=================================================================");
  console.log(` ALL ${results.length}/${results.length} ACCEPTANCE GATES PASSED! 🎉`);
  console.log("=================================================================");
}

main().catch((err) => {
  console.error("\nVerification failed:", err);
  process.exit(1);
});
