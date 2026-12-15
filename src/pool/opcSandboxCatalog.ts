import type {
  JsonSchemaObject,
  JsonSchemaProperty,
  OpcDomain,
  SandboxServerMeta,
  ToolDefinition,
  ToolEffect
} from "../types.js";

interface ToolBlueprint {
  name: string;
  summaryZh: string;
  descriptionEn: string;
  tagsZh: string[];
  params: Record<string, JsonSchemaProperty>;
  required: string[];
  largeListKind?: string;
}

interface ServerBlueprint extends SandboxServerMeta {
  domainZh: string;
  tools: ToolBlueprint[];
}

export const DOMAIN_ZH_MAP: Record<OpcDomain, string> = {
  dev: "独立全栈研发与云运维",
  manufacturing: "智能制造与工业物联网",
  agriculture: "智慧农业与农产品溯源",
  tourism: "上海文旅文创与景区运营",
  aigc: "AIGC自媒体矩阵与数字版权",
  ecommerce: "数字电商售后与直播运营",
  finance: "一人公司财税发票与协同办公"
};

function str(description: string, extra: Partial<JsonSchemaProperty> = {}): JsonSchemaProperty {
  return { type: "string", description, ...extra };
}

function num(description: string, extra: Partial<JsonSchemaProperty> = {}): JsonSchemaProperty {
  return { type: "number", description, ...extra };
}

function int(description: string, extra: Partial<JsonSchemaProperty> = {}): JsonSchemaProperty {
  return { type: "integer", description, ...extra };
}

function bool(description: string, def?: boolean): JsonSchemaProperty {
  return def !== undefined ? { type: "boolean", description, default: def } : { type: "boolean", description };
}

function enumStr(values: string[], description: string, def?: string): JsonSchemaProperty {
  return def !== undefined
    ? { type: "string", enum: values, description, default: def }
    : { type: "string", enum: values, description };
}

function strArr(description: string): JsonSchemaProperty {
  return { type: "array", items: { type: "string" }, description };
}

function obj(
  description: string,
  properties: Record<string, JsonSchemaProperty>,
  required?: string[]
): JsonSchemaProperty {
  return {
    type: "object",
    description,
    properties,
    ...(required && required.length > 0 ? { required } : {})
  };
}

function commonContextProp(domainHint: string): JsonSchemaProperty {
  return obj(
    `Execution options, audit trace metadata, and pagination/idempotency controls for ${domainHint} operations.`,
    {
      tenant_id: str("Workspace or company tenant identifier used for multi-store/multi-project isolation.", { default: "opc-sh-001" }),
      idempotency_key: str("Optional client-generated idempotency key to prevent duplicate side effects during retries."),
      dry_run: bool("When true, validates business preconditions and simulates impact without committing state changes.", false),
      include_audit_meta: bool("Attach operator trace ID, server latency, and compliance snapshot in the response payload.", false)
    }
  );
}

function paginationProp(): JsonSchemaProperty {
  return obj("Cursor-based or offset-based pagination and sorting options for list endpoints.", {
    page_size: int("Maximum number of records returned per request batch (default 75 for bulk inspection).", { minimum: 1, maximum: 200, default: 75 }),
    sort_by: enumStr(["created_at", "updated_at", "priority", "amount"], "Field name used to order returned records.", "created_at"),
    sort_order: enumStr(["asc", "desc"], "Sort direction applied to the result collection.", "desc"),
    cursor: str("Opaque pagination token returned by a previous call to fetch subsequent slices.")
  });
}

function timeRangeProp(): JsonSchemaProperty {
  return obj("ISO-8601 time window filter used to bound historical queries and reporting aggregations.", {
    start_time: str("Inclusive start timestamp in ISO-8601 format (e.g., 2026-12-01T00:00:00+08:00).", { format: "date-time" }),
    end_time: str("Exclusive end timestamp in ISO-8601 format (e.g., 2026-12-14T23:59:59+08:00).", { format: "date-time" }),
    timezone: str("IANA timezone identifier used when grouping daily metrics.", { default: "Asia/Shanghai" })
  });
}

const SERVER_BLUEPRINTS: ServerBlueprint[] = [
  // =========================================================================
  // PACK 1: DEV (独立全栈研发包) — 4 servers, 48 tools (14 + 12 + 12 + 10)
  // =========================================================================
  {
    id: "github-mcp",
    name: "GitHub 代码与研发协作 MCP",
    domain: "dev",
    domainZh: DOMAIN_ZH_MAP.dev,
    packId: "dev",
    toolPrefix: "github",
    description: "GitHub 仓库管理、Pull Request 审查、Issue 追踪、CI Actions 与 Release 自动化发布",
    tools: [
      {
        name: "list_pull_requests",
        summaryZh: "分页查询 GitHub 仓库的 Pull Request 列表与合并评审状态",
        descriptionEn: "List pull requests for a repository filtered by lifecycle state, base branch, author, and review status. Returns detailed diff stats, CI check summaries, and reviewer assignments suitable for release triage.",
        tagsZh: ["拉取请求", "PR列表", "代码合并", "代码评审", "GitHub", "未合并PR"],
        largeListKind: "github_prs",
        params: {
          repo: str("Full repository slug in owner/name format (e.g., opc-studio/litemcp-router)."),
          state: enumStr(["open", "closed", "merged", "all"], "Filter pull requests by current lifecycle state.", "open"),
          base_branch: str("Target branch name to filter incoming pull requests (e.g., main or release/v1).", { default: "main" }),
          author: str("Optional GitHub login handle of the pull request author."),
          pagination: paginationProp()
        },
        required: ["repo"]
      },
      {
        name: "create_pull_request",
        summaryZh: "创建新的 GitHub Pull Request 并指定审查者与标签",
        descriptionEn: "Open a new pull request from a feature head branch into a target base branch with markdown description, draft flag, reviewers, and linked issue numbers.",
        tagsZh: ["发起PR", "提PR", "新建合并请求", "代码提交审查", "GitHub"],
        params: {
          repo: str("Target repository in owner/name format."),
          title: str("Concise pull request title following conventional commits style."),
          head_branch: str("Source branch containing the proposed code changes."),
          base_branch: str("Destination branch receiving the merge.", { default: "main" }),
          body: str("Markdown description summarizing motivation, verification evidence, and breaking changes."),
          draft: bool("Create as a draft pull request that cannot be merged until marked ready.", false),
          reviewers: strArr("GitHub usernames requested to review this pull request.")
        },
        required: ["repo", "title", "head_branch"]
      },
      {
        name: "merge_pull_request",
        summaryZh: "执行合并指定的 Pull Request（支持 squash/rebase/merge 策略）",
        descriptionEn: "Merge an approved pull request into its base branch once required status checks pass. Supports merge commit, squash-and-merge, and rebase strategies with optional branch cleanup.",
        tagsZh: ["合并PR", "合代码", "合入主干", "squash合并", "GitHub"],
        params: {
          repo: str("Repository identifier in owner/name format."),
          pr_number: int("Numeric identifier of the pull request to merge.", { minimum: 1 }),
          merge_method: enumStr(["merge", "squash", "rebase"], "Git merge strategy applied to the pull request commits.", "squash"),
          commit_title: str("Optional custom commit title for the merge or squash commit."),
          delete_source_branch: bool("Automatically delete the head branch after successful merge.", true)
        },
        required: ["repo", "pr_number"]
      },
      {
        name: "get_pull_request_diff",
        summaryZh: "获取单个 Pull Request 的代码变更 Diff 与文件行级统计",
        descriptionEn: "Retrieve unified diff hunks, changed file list, additions/deletions count, and inline review comments for a specific pull request.",
        tagsZh: ["看代码改动", "PR差异", "diff查看", "审查代码", "GitHub"],
        params: {
          repo: str("Repository identifier in owner/name format."),
          pr_number: int("Pull request number to inspect.", { minimum: 1 }),
          path_filter: str("Optional glob prefix to restrict diff hunks to a subdirectory (e.g., src/router/)."),
          include_comments: bool("Include existing inline review comments alongside changed file stats.", true)
        },
        required: ["repo", "pr_number"]
      },
      {
        name: "list_issues",
        summaryZh: "查询仓库的 Bug 工单与需求 Issue 列表",
        descriptionEn: "Query repository issues by state, label set, milestone, and assignee. Useful for sprint planning, bug triage, and solo-founder backlog prioritization.",
        tagsZh: ["缺陷列表", "Bug工单", "问题清单", "待办Issue", "GitHub"],
        largeListKind: "github_issues",
        params: {
          repo: str("Repository slug in owner/name format."),
          state: enumStr(["open", "closed", "all"], "Issue lifecycle status filter.", "open"),
          labels: strArr("List of label names that returned issues must match (e.g., bug, p0)."),
          assignee: str("Optional GitHub login handle of the assigned developer."),
          pagination: paginationProp()
        },
        required: ["repo"]
      },
      {
        name: "create_issue",
        summaryZh: "在 GitHub 仓库创建新的缺陷工单或功能需求 Issue",
        descriptionEn: "File a new issue in a GitHub repository with structured title, markdown body, priority labels, milestone, and assignees.",
        tagsZh: ["提Bug", "新建工单", "创建Issue", "报故障", "需求登记"],
        params: {
          repo: str("Repository slug in owner/name format."),
          title: str("Clear issue headline summarizing the defect or enhancement."),
          body: str("Detailed reproduction steps, expected behavior, and environment context."),
          labels: strArr("Labels to classify the issue (e.g., bug, security, enhancement)."),
          assignees: strArr("GitHub usernames assigned to resolve this issue.")
        },
        required: ["repo", "title"]
      },
      {
        name: "close_issue",
        summaryZh: "关闭指定 GitHub Issue 并记录解决原因或关联提交",
        descriptionEn: "Close an open issue as completed or not_planned and optionally append a resolution comment linking the fixing commit or pull request.",
        tagsZh: ["关闭工单", "解决Issue", "结单", "标记修复"],
        params: {
          repo: str("Repository slug in owner/name format."),
          issue_number: int("Numeric ID of the issue to close.", { minimum: 1 }),
          state_reason: enumStr(["completed", "not_planned"], "Formal reason for closing the issue.", "completed"),
          resolution_comment: str("Optional closing comment explaining how the issue was addressed.")
        },
        required: ["repo", "issue_number"]
      },
      {
        name: "search_code",
        summaryZh: "按关键词、文件路径或语言跨仓库检索源代码片段",
        descriptionEn: "Search source code lines across one or more repositories with language, path prefix, and symbol filters to locate definitions or API call sites.",
        tagsZh: ["搜代码", "找函数", "代码检索", "全局搜索源码", "定位实现"],
        params: {
          query: str("Code search expression or identifier keyword."),
          repo: str("Optional owner/name repository filter to scope code search."),
          language: enumStr(["typescript", "python", "sql", "go", "rust", "yaml"], "Programming language filter."),
          path_prefix: str("Optional directory path prefix such as src/router/."),
          max_results: int("Maximum number of matching code snippets to return.", { minimum: 1, maximum: 50, default: 15 })
        },
        required: ["query"]
      },
      {
        name: "get_file_content",
        summaryZh: "读取仓库指定分支或 Commit 下的单个文件内容",
        descriptionEn: "Fetch UTF-8 text content, blob SHA, and metadata for a file path at a given Git branch, tag, or commit reference.",
        tagsZh: ["读文件", "看源码", "查看仓库文件", "获取配置"],
        params: {
          repo: str("Repository slug in owner/name format."),
          file_path: str("Repository-relative path to the target file."),
          ref: str("Branch name, tag, or commit SHA to read from.", { default: "main" }),
          line_range: obj("Optional line slice window to avoid fetching overly large source files.", {
            start_line: int("1-based starting line number.", { minimum: 1 }),
            end_line: int("1-based ending line number inclusive.", { minimum: 1 })
          })
        },
        required: ["repo", "file_path"]
      },
      {
        name: "list_commits",
        summaryZh: "查看仓库指定分支的最近 Git 提交记录与变更作者",
        descriptionEn: "List chronological Git commits on a branch or path with commit SHA, author metadata, timestamp, and commit message.",
        tagsZh: ["提交历史", "git日志", "查看commit", "最近改动"],
        params: {
          repo: str("Repository slug in owner/name format."),
          branch: str("Branch name to inspect commit history.", { default: "main" }),
          path: str("Optional file or directory path filter."),
          time_range: timeRangeProp(),
          limit: int("Maximum number of commits to retrieve.", { minimum: 1, maximum: 100, default: 20 })
        },
        required: ["repo"]
      },
      {
        name: "create_branch",
        summaryZh: "从指定基准分支或提交切出新的开发分支",
        descriptionEn: "Create a new Git reference branch from an existing branch or commit SHA to isolate feature or hotfix development.",
        tagsZh: ["新建分支", "切分支", "拉开发分支", "hotfix分支"],
        params: {
          repo: str("Repository slug in owner/name format."),
          new_branch: str("Name of the new branch to create (e.g., feat/kv-cache-dashboard)."),
          from_ref: str("Source branch or commit SHA to branch from.", { default: "main" }),
          protect_rule: bool("Apply standard branch protection check if repository policies allow.", false)
        },
        required: ["repo", "new_branch"]
      },
      {
        name: "trigger_workflow_dispatch",
        summaryZh: "手动触发 GitHub Actions CI/CD 流水线构建或部署任务",
        descriptionEn: "Trigger a workflow_dispatch event on a GitHub Actions workflow YAML file with custom runtime inputs and target Git ref.",
        tagsZh: ["触发CI", "跑流水线", "自动构建", "GitHub Actions", "重新打包"],
        params: {
          repo: str("Repository slug in owner/name format."),
          workflow_id: str("Workflow filename (e.g., deploy-prod.yml) or numeric workflow ID."),
          ref: str("Git branch or tag where the workflow will execute.", { default: "main" }),
          inputs: obj("Key-value input parameters declared in the workflow_dispatch schema.", {
            environment: enumStr(["dev", "staging", "production"], "Target deployment environment.", "staging"),
            skip_tests: bool("Skip non-blocking integration tests for emergency hotfixes.", false)
          })
        },
        required: ["repo", "workflow_id"]
      },
      {
        name: "list_workflow_runs",
        summaryZh: "查询 GitHub Actions 构建运行记录及失败步骤诊断",
        descriptionEn: "List recent GitHub Actions workflow runs with status, conclusion, duration, triggering actor, and failed job summary.",
        tagsZh: ["构建记录", "CI状态", "流水线失败原因", "Actions日志"],
        params: {
          repo: str("Repository slug in owner/name format."),
          workflow_id: str("Optional workflow filename filter."),
          status: enumStr(["queued", "in_progress", "completed", "failure", "all"], "Filter runs by execution status or failure conclusion.", "all"),
          branch: str("Optional Git branch filter."),
          limit: int("Maximum workflow runs to return.", { minimum: 1, maximum: 50, default: 15 })
        },
        required: ["repo"]
      },
      {
        name: "create_release",
        summaryZh: "打 Tag 并发布新的 GitHub Release 版本与更新日志",
        descriptionEn: "Create an annotated Git tag and publish a GitHub Release with auto-generated or custom changelog notes and prerelease marker.",
        tagsZh: ["发版", "打标签", "发布Release", "版本上线", "Changelog"],
        params: {
          repo: str("Repository slug in owner/name format."),
          tag_name: str("Semantic version tag name (e.g., v1.2.0)."),
          target_commitish: str("Branch or commit SHA the tag points to.", { default: "main" }),
          release_name: str("Human-readable release title."),
          notes: str("Markdown release notes highlighting features and fixes."),
          prerelease: bool("Mark release as a pre-release candidate.", false)
        },
        required: ["repo", "tag_name"]
      }
    ]
  },
  {
    id: "postgres-mcp",
    name: "PostgreSQL 数据库治理与查询 MCP",
    domain: "dev",
    domainZh: DOMAIN_ZH_MAP.dev,
    packId: "dev",
    toolPrefix: "pg",
    description: "PostgreSQL 只读分析查询、执行计划 EXPLAIN、慢 SQL 诊断、索引建议与安全备份",
    tools: [
      {
        name: "run_select_query",
        summaryZh: "在 PostgreSQL 执行只读 SELECT SQL 查询并返回结构化结果集",
        descriptionEn: "Execute a parameterized read-only SQL SELECT statement against the configured PostgreSQL database with statement timeout protection and row cap.",
        tagsZh: ["查数据库", "执行SQL", "SELECT查询", "Postgres查表", "查库数据"],
        largeListKind: "pg_rows",
        params: {
          database: str("Logical database name to execute the read-only query against.", { default: "opc_prod" }),
          sql: str("Read-only SQL SELECT statement (DDL/DML statements are strictly rejected)."),
          params: strArr("Positional bound parameter values ($1, $2, ...) for SQL injection safety."),
          timeout_ms: int("Maximum query execution timeout in milliseconds.", { minimum: 100, maximum: 30000, default: 5000 }),
          max_rows: int("Maximum number of rows returned from the cursor.", { minimum: 1, maximum: 500, default: 80 })
        },
        required: ["sql"]
      },
      {
        name: "explain_query_plan",
        summaryZh: "分析 SQL 语句的 EXPLAIN ANALYZE 执行计划与全表扫描瓶颈",
        descriptionEn: "Run EXPLAIN (FORMAT JSON) on a SQL query to inspect index usage, sequential scans, join strategy, estimated cost, and buffer hits.",
        tagsZh: ["SQL执行计划", "慢查询分析", "EXPLAIN", "是否走索引", "SQL调优"],
        params: {
          database: str("Target PostgreSQL database name.", { default: "opc_prod" }),
          sql: str("SQL query whose execution plan should be analyzed."),
          analyze: bool("Actually execute query in a rolled-back transaction to collect real timing.", false),
          buffers: bool("Include shared block hit/read I/O statistics.", true)
        },
        required: ["sql"]
      },
      {
        name: "list_tables",
        summaryZh: "列出数据库 Schema 下的所有数据表、行数估算与磁盘占用",
        descriptionEn: "Enumerate tables and materialized views in a PostgreSQL schema along with estimated live tuples, dead tuples, and total disk size including indexes.",
        tagsZh: ["看有哪些表", "数据表清单", "表大小", "库结构"],
        params: {
          database: str("Target database name.", { default: "opc_prod" }),
          schema: str("PostgreSQL schema namespace to inspect.", { default: "public" }),
          include_views: bool("Include regular and materialized views in the output.", true),
          sort_by_size: bool("Sort tables descending by total relation disk footprint.", true)
        },
        required: []
      },
      {
        name: "describe_table_schema",
        summaryZh: "查看单张数据表的字段类型、主键外键约束与现有索引定义",
        descriptionEn: "Inspect detailed column definitions, data types, nullability, defaults, foreign keys, and B-tree/GIN indexes for a specified PostgreSQL table.",
        tagsZh: ["表结构", "字段定义", "查看索引", "外键约束", "表DDL"],
        params: {
          database: str("Target database name.", { default: "opc_prod" }),
          schema: str("Schema name containing the table.", { default: "public" }),
          table_name: str("Exact table name to inspect.")
        },
        required: ["table_name"]
      },
      {
        name: "list_slow_queries",
        summaryZh: "从 pg_stat_statements 拉取耗时最长的慢 SQL 排行榜",
        descriptionEn: "Query pg_stat_statements to identify top slow SQL fingerprints ranked by mean execution time, total time, or shared blocks read.",
        tagsZh: ["慢SQL", "数据库卡顿", "耗时查询排行", "pg_stat_statements", "性能瓶颈"],
        params: {
          database: str("Target database name.", { default: "opc_prod" }),
          min_mean_ms: num("Minimum average execution latency in milliseconds to include.", { minimum: 1, default: 50 }),
          order_by: enumStr(["mean_exec_time", "total_exec_time", "calls", "rows"], "Ranking metric for slow query triage.", "total_exec_time"),
          limit: int("Number of slow SQL templates to return.", { minimum: 1, maximum: 50, default: 15 })
        },
        required: []
      },
      {
        name: "recommend_indexes",
        summaryZh: "基于高频慢查询与缺失索引统计自动生成 CREATE INDEX 建议",
        descriptionEn: "Analyze sequential scan hotspots and query predicates to propose safe CONCURRENTLY index creation DDL with estimated storage overhead.",
        tagsZh: ["索引建议", "加什么索引", "数据库优化建议", "减少全表扫描"],
        params: {
          database: str("Target database name.", { default: "opc_prod" }),
          table_name: str("Optional table name to scope index recommendations."),
          max_index_size_mb: int("Upper bound on acceptable extra storage per suggested index in MB.", { minimum: 10, default: 512 }),
          include_ddl: bool("Include ready-to-run CREATE INDEX CONCURRENTLY SQL statements.", true)
        },
        required: []
      },
      {
        name: "check_connection_pool",
        summaryZh: "检查数据库连接池活跃连接数、等待锁与空闲事务状态",
        descriptionEn: "Inspect pg_stat_activity to monitor active connections, idle-in-transaction leaks, blocked queries, and saturation against max_connections.",
        tagsZh: ["连接池满", "数据库连接数", "死锁检查", "锁等待", "连接泄漏"],
        params: {
          database: str("Target database name.", { default: "opc_prod" }),
          include_idle_in_tx: bool("Highlight sessions stuck in idle-in-transaction state.", true),
          min_duration_sec: int("Only return sessions active longer than N seconds.", { minimum: 0, default: 0 })
        },
        required: []
      },
      {
        name: "check_replication_lag",
        summaryZh: "监控主从只读副本的 WAL 同步延迟与复制槽积压情况",
        descriptionEn: "Measure streaming replication byte lag, replay delay in milliseconds, and inactive replication slot WAL retention risk.",
        tagsZh: ["主从延迟", "只读库同步", "复制延迟", "WAL积压"],
        params: {
          cluster_id: str("PostgreSQL cluster identifier.", { default: "pg-sh-primary" }),
          warn_lag_ms: int("Threshold in milliseconds above which replica status is flagged degraded.", { minimum: 50, default: 1000 })
        },
        required: []
      },
      {
        name: "create_logical_backup",
        summaryZh: "触发指定库或表的逻辑快照备份并上传至对象存储",
        descriptionEn: "Schedule a consistent point-in-time logical dump (pg_dump custom format) for a database or subset of tables with AES-256 encryption.",
        tagsZh: ["备份数据库", "数据快照", "导库备份", "防删库恢复"],
        params: {
          database: str("Database name to back up."),
          tables: strArr("Optional list of specific tables to back up; omit for full database dump."),
          compression_level: int("Zstd/gzip compression level from 1 (fast) to 9 (smallest).", { minimum: 1, maximum: 9, default: 6 }),
          retention_days: int("Backup artifact retention period in days.", { minimum: 1, maximum: 365, default: 30 })
        },
        required: ["database"]
      },
      {
        name: "preview_migration_sql",
        summaryZh: "预演数据库结构变更 Migration 脚本并检查锁表风险",
        descriptionEn: "Static and transactional dry-run linter for schema migration DDL scripts to detect ACCESS EXCLUSIVE lock hazards, unsafe NOT NULL additions, and rollback gaps.",
        tagsZh: ["变更脚本检查", "DDL锁表检测", "数据库迁移预演", "Migration审查"],
        params: {
          database: str("Target database name.", { default: "opc_prod" }),
          migration_sql: str("Candidate DDL migration SQL script to lint and dry-run."),
          max_lock_timeout_ms: int("Lock acquisition timeout safety ceiling in milliseconds.", { minimum: 100, default: 2000 })
        },
        required: ["migration_sql"]
      },
      {
        name: "vacuum_analyze_table",
        summaryZh: "对膨胀数据表执行非阻塞 VACUUM ANALYZE 回收死元组并刷新统计",
        descriptionEn: "Trigger non-blocking VACUUM ANALYZE on a high-churn table to reclaim dead tuples and update query planner cardinality histograms.",
        tagsZh: ["回收死元组", "表膨胀清理", "更新统计信息", "VACUUM"],
        params: {
          database: str("Target database name.", { default: "opc_prod" }),
          table_name: str("Fully qualified or public table name to vacuum."),
          skip_locked: bool("Skip relations that cannot be immediately locked without waiting.", true),
          verbose: bool("Return reclaimed page counts and index cleanup summary.", true)
        },
        required: ["table_name"]
      },
      {
        name: "export_query_csv",
        summaryZh: "将只读 SQL 分析结果安全脱敏并导出为带签名链接的 CSV 文件",
        descriptionEn: "Execute an analytical SELECT query, mask configured PII columns, and write a compressed CSV report to temporary storage with expiring download URL.",
        tagsZh: ["导出数据表", "SQL转CSV", "脱敏导出报表", "下载查询结果"],
        params: {
          database: str("Target database name.", { default: "opc_prod" }),
          sql: str("Read-only analytical SELECT statement."),
          mask_columns: strArr("Column names to redact/hash before writing CSV (e.g., phone, email)."),
          file_label: str("Descriptive filename stem for the exported report.", { default: "opc_export" })
        },
        required: ["sql"]
      }
    ]
  },
  {
    id: "cloud-ops-mcp",
    name: "云原生部署与域名证书运维 MCP",
    domain: "dev",
    domainZh: DOMAIN_ZH_MAP.dev,
    packId: "dev",
    toolPrefix: "cloud",
    description: "服务器容器发布、蓝绿回滚、HTTPS 证书续签、Nginx 配置校验、CDN 刷新与账单告警",
    tools: [
      {
        name: "deploy_container_release",
        summaryZh: "部署指定镜像版本至生产或预发环境（支持灰度切流）",
        descriptionEn: "Roll out a tagged container image to a managed cloud service with health-check gating, canary traffic percentage, and automatic rollback on 5xx spikes.",
        tagsZh: ["发布上线", "部署服务", "容器发版", "灰度发布", "更新线上版本"],
        params: {
          service_name: str("Target cloud service or deployment name (e.g., litemcp-gateway)."),
          image_tag: str("Container image tag or digest to deploy (e.g., v1.2.4)."),
          environment: enumStr(["staging", "production"], "Target deployment environment.", "staging"),
          canary_percent: int("Initial traffic percentage routed to new revision before full promotion.", { minimum: 0, maximum: 100, default: 20 }),
          context: commonContextProp("cloud deployment")
        },
        required: ["service_name", "image_tag"]
      },
      {
        name: "rollback_deployment",
        summaryZh: "一键将线上故障服务回滚至上一个稳定历史版本",
        descriptionEn: "Immediately revert a cloud service to its previous healthy revision or a specified revision ID while preserving audit logs.",
        tagsZh: ["回滚版本", "紧急回退", "线上恢复", "撤销发布"],
        params: {
          service_name: str("Service name experiencing regression."),
          environment: enumStr(["staging", "production"], "Deployment environment to roll back.", "production"),
          target_revision: str("Optional revision ID; defaults to last known healthy revision."),
          reason: str("Incident ticket or human-readable explanation for rollback audit log.")
        },
        required: ["service_name", "reason"]
      },
      {
        name: "get_service_metrics",
        summaryZh: "查询线上服务的 CPU、内存、QPS、P99 延迟与 5xx 错误率指标",
        descriptionEn: "Retrieve time-series infrastructure and application KPIs (CPU, RSS memory, QPS, P50/P99 latency, HTTP 5xx rate) for a running cloud workload.",
        tagsZh: ["查服务器负载", "CPU内存监控", "接口延迟P99", "QPS指标", "服务健康"],
        params: {
          service_name: str("Service name to inspect metrics for."),
          environment: enumStr(["staging", "production"], "Target environment.", "production"),
          window_minutes: int("Lookback aggregation window in minutes.", { minimum: 5, maximum: 1440, default: 60 }),
          metrics: strArr("Specific metric names to query (cpu, memory, p99_ms, qps, error_rate).")
        },
        required: ["service_name"]
      },
      {
        name: "tail_service_logs",
        summaryZh: "按关键词与日志级别检索线上容器实时运行日志",
        descriptionEn: "Fetch structured container stdout/stderr log lines filtered by severity level, trace ID, and regex pattern across active replicas.",
        tagsZh: ["查线上日志", "看容器报错", "拉日志", "trace追踪", "日志排查"],
        params: {
          service_name: str("Service name whose container logs should be searched."),
          level: enumStr(["debug", "info", "warn", "error", "fatal", "all"], "Minimum log level filter.", "error"),
          keyword: str("Optional text or trace_id substring to filter log entries."),
          since_minutes: int("How many minutes back from now to scan logs.", { minimum: 1, maximum: 720, default: 30 }),
          limit: int("Maximum number of log lines returned.", { minimum: 10, maximum: 500, default: 60 })
        },
        required: ["service_name"]
      },
      {
        name: "scale_service_replicas",
        summaryZh: "调整云服务实例副本数与自动扩缩容上下限策略",
        descriptionEn: "Update desired replica count or HPA min/max autoscaling bounds for a service ahead of traffic campaigns or live-stream peaks.",
        tagsZh: ["扩容", "缩容", "加机器", "调整副本数", "扛大促流量"],
        params: {
          service_name: str("Cloud service identifier."),
          desired_replicas: int("Target steady-state replica count.", { minimum: 1, maximum: 50 }),
          min_replicas: int("Autoscaler minimum replica floor.", { minimum: 1, maximum: 50, default: 1 }),
          max_replicas: int("Autoscaler maximum replica ceiling.", { minimum: 1, maximum: 100, default: 8 })
        },
        required: ["service_name", "desired_replicas"]
      },
      {
        name: "renew_ssl_certificate",
        summaryZh: "检查并续签备案域名的 HTTPS SSL/TLS 证书（Let's Encrypt / 阿里云）",
        descriptionEn: "Check certificate expiration for an ICP-registered domain and trigger automated ACME DNS-01/HTTP-01 SSL certificate renewal and Nginx reload.",
        tagsZh: ["SSL证书续签", "HTTPS过期", "更新域名证书", "Let's Encrypt", "备案域名证书"],
        params: {
          domain: str("Fully qualified domain name (e.g., mcp.opc-demo.cn)."),
          provider: enumStr(["letsencrypt", "aliyun_cas", "tencent_ssl"], "Certificate authority or cloud vault provider.", "letsencrypt"),
          force_renew: bool("Force issuance even if remaining validity exceeds 30 days.", false),
          reload_nginx: bool("Gracefully reload edge Nginx after writing new PEM files.", true)
        },
        required: ["domain"]
      },
      {
        name: "upsert_dns_record",
        summaryZh: "新增或修改域名的 DNS 解析记录（A / CNAME / TXT）",
        descriptionEn: "Create or update an authoritative DNS record (A, AAAA, CNAME, TXT) for a managed domain with configurable TTL.",
        tagsZh: ["改DNS解析", "绑定域名", "加A记录", "CNAME配置", "域名指向服务器"],
        params: {
          zone_domain: str("Root DNS zone domain (e.g., opc-demo.cn)."),
          record_name: str("Subdomain label or @ for apex (e.g., mcp)."),
          record_type: enumStr(["A", "AAAA", "CNAME", "TXT", "MX"], "DNS resource record type."),
          value: str("Target IP address, hostname, or TXT payload."),
          ttl_seconds: int("DNS cache TTL in seconds.", { minimum: 60, maximum: 86400, default: 600 })
        },
        required: ["zone_domain", "record_name", "record_type", "value"]
      },
      {
        name: "purge_cdn_cache",
        summaryZh: "刷新公网 CDN 静态资源与前端页面节点缓存",
        descriptionEn: "Invalidate cached objects or directory prefixes across China/global CDN edge PoPs after shipping frontend assets.",
        tagsZh: ["刷新CDN", "清缓存", "前端更新不生效", "CDN预热"],
        params: {
          domain: str("CDN accelerated hostname."),
          paths: strArr("Exact URLs or directory prefixes ending with / to purge."),
          purge_type: enumStr(["file", "directory"], "Whether paths represent individual files or directory prefixes.", "directory")
        },
        required: ["domain", "paths"]
      },
      {
        name: "validate_nginx_config",
        summaryZh: "校验 Nginx 反向代理配置语法与 SSE/Streamable HTTP 防缓冲指令",
        descriptionEn: "Audit an Nginx server block for syntax validity and verify critical streaming proxy directives (proxy_buffering off, proxy_http_version 1.1, long read timeout).",
        tagsZh: ["检查Nginx配置", "反代配置校验", "SSE断流排查", "nginx -t"],
        params: {
          config_path: str("Server-side path to the Nginx virtual host config file.", { default: "/etc/nginx/conf.d/mcp-ssl.conf" }),
          check_sse_directives: bool("Verify streaming/SSE anti-buffering settings required by MCP Streamable HTTP.", true),
          apply_reload: bool("Trigger graceful nginx -s reload if all checks pass.", false)
        },
        required: []
      },
      {
        name: "list_cloud_billing_cost",
        summaryZh: "查询本月云主机、带宽、对象存储与模型 API 的逐日消费账单",
        descriptionEn: "Retrieve itemized daily cloud infrastructure spend across compute, bandwidth, database, OSS, and GPU instances with budget variance alerts.",
        tagsZh: ["查云账单", "服务器花了多少钱", "云费用明细", "预算告警", "算力开销"],
        params: {
          billing_month: str("Billing period in YYYY-MM format (e.g., 2026-12)."),
          group_by: enumStr(["service", "project_tag", "day"], "Aggregation dimension for cost breakdown.", "service"),
          budget_limit_yuan: num("Monthly budget ceiling in RMB used to calculate burn-rate warning.", { default: 1500 })
        },
        required: ["billing_month"]
      },
      {
        name: "restart_pm2_process",
        summaryZh: "零停机重载或重启 PM2 托管的 Node.js 后端守护进程",
        descriptionEn: "Gracefully reload or restart a PM2-managed Node.js application process and return updated uptime, memory RSS, and cluster worker status.",
        tagsZh: ["重启Node服务", "PM2重载", "重启网关", "释放内存"],
        params: {
          app_name: str("PM2 application process name (e.g., litemcp-router)."),
          action: enumStr(["reload", "restart", "flush_logs"], "Lifecycle operation to apply to the PM2 target.", "reload"),
          wait_ready_ms: int("Maximum milliseconds to wait for ready signal.", { minimum: 1000, maximum: 30000, default: 8000 })
        },
        required: ["app_name"]
      },
      {
        name: "run_endpoint_health_probe",
        summaryZh: "从多地域探测公网 HTTPS 接口连通性、TLS 握手与首包延迟",
        descriptionEn: "Run synthetic HTTP/TLS probes from Shanghai, Beijing, and Shenzhen nodes against a public endpoint to check status codes, cert days left, and TTFB.",
        tagsZh: ["接口拨测", "外网能不能访问", "HTTPS连通性", "延迟探测", "测线上地址"],
        params: {
          url: str("Full HTTPS endpoint URL to probe (e.g., https://mcp.opc-demo.cn/api/health)."),
          regions: strArr("Probe locations to test from (shanghai, beijing, shenzhen)."),
          expected_status: int("Expected HTTP response status code.", { default: 200 })
        },
        required: ["url"]
      }
    ]
  },
  {
    id: "sentry-monitor-mcp",
    name: "Sentry 线上异常与告警排障 MCP",
    domain: "dev",
    domainZh: DOMAIN_ZH_MAP.dev,
    packId: "dev",
    toolPrefix: "sentry",
    description: "线上异常堆栈采集、报错聚簇检索、Release 回归定位与告警规则管理",
    tools: [
      {
        name: "list_error_events",
        summaryZh: "查询线上未解决的异常报错事件列表与受影响用户数",
        descriptionEn: "List recent Sentry error issues and event occurrences filtered by project, environment, severity level, and unresolved status for rapid incident triage.",
        tagsZh: ["查线上报错", "异常列表", "崩溃日志", "Sentry告警", "500错误排查"],
        largeListKind: "sentry_errors",
        params: {
          project: str("Sentry project slug (e.g., litemcp-gateway or opc-web)."),
          environment: enumStr(["production", "staging", "all"], "Deployment environment filter.", "production"),
          status: enumStr(["unresolved", "resolved", "ignored"], "Issue triage status.", "unresolved"),
          level: enumStr(["fatal", "error", "warning", "all"], "Minimum event severity.", "error"),
          pagination: paginationProp()
        },
        required: ["project"]
      },
      {
        name: "get_stacktrace_detail",
        summaryZh: "获取单个报错 Issue 的完整还原 SourceMap 堆栈与请求上下文",
        descriptionEn: "Fetch full symbolicated stack frames, breadcrumb timeline, HTTP request headers, and runtime tags for a specific Sentry issue ID.",
        tagsZh: ["看报错堆栈", "异常详情", "还原SourceMap", "定位哪行代码崩了"],
        params: {
          issue_id: str("Unique Sentry issue identifier (e.g., SEN-40821)."),
          include_breadcrumbs: bool("Include pre-crash user/network breadcrumb trail.", true),
          include_request_context: bool("Include sanitized HTTP headers and query parameters.", true)
        },
        required: ["issue_id"]
      },
      {
        name: "resolve_sentry_issue",
        summaryZh: "将已修复的线上异常标记为已解决并关联修复版本",
        descriptionEn: "Transition a Sentry issue to resolved state, optionally linking the fixing Git commit or next release version to detect regressions automatically.",
        tagsZh: ["标记异常已解决", "消除告警", "关闭Sentry报错"],
        params: {
          issue_id: str("Sentry issue identifier."),
          resolve_in_release: str("Optional release version where the fix ships (e.g., v1.2.4)."),
          comment: str("Short triage note explaining root cause and fix.")
        },
        required: ["issue_id"]
      },
      {
        name: "ignore_noisy_issue",
        summaryZh: "临时静音已知无害的第三方噪音报错，避免反复告警",
        descriptionEn: "Mute or ignore a low-severity or third-party crawler exception until a specified count or duration threshold is reached.",
        tagsZh: ["屏蔽噪音报错", "忽略告警", "静音异常"],
        params: {
          issue_id: str("Sentry issue identifier to mute."),
          ignore_duration_minutes: int("Duration in minutes to suppress notifications.", { minimum: 15, maximum: 43200, default: 1440 }),
          reason: str("Reason why this issue is safe to suppress temporarily.")
        },
        required: ["issue_id"]
      },
      {
        name: "compare_release_crash_rate",
        summaryZh: "对比新旧两个发版版本的崩溃率、无错会话率与新增报错",
        descriptionEn: "Compare crash-free session percentage, new issue count, and error velocity between a candidate release and the baseline production release.",
        tagsZh: ["版本稳定性对比", "新版本是不是崩了", "崩溃率上升", "发版质量评估"],
        params: {
          project: str("Sentry project slug."),
          baseline_release: str("Previous stable release identifier."),
          candidate_release: str("Newly deployed release identifier to compare.")
        },
        required: ["project", "baseline_release", "candidate_release"]
      },
      {
        name: "list_slow_transactions",
        summaryZh: "查询 APM 性能追踪中最慢的 API 路由与数据库 Span 分布",
        descriptionEn: "Retrieve slow distributed tracing transactions ranked by P95 duration, broken down by HTTP handler, DB query, and external LLM call spans.",
        tagsZh: ["慢接口排查", "APM链路追踪", "接口响应太慢", "性能热点"],
        params: {
          project: str("Sentry project slug."),
          min_p95_ms: int("Minimum P95 latency in milliseconds.", { minimum: 50, default: 800 }),
          time_range: timeRangeProp(),
          limit: int("Maximum transactions to return.", { minimum: 1, maximum: 50, default: 15 })
        },
        required: ["project"]
      },
      {
        name: "create_alert_rule",
        summaryZh: "配置线上错误突增或接口超时告警规则并绑定飞书/Webhook",
        descriptionEn: "Create a metric or issue alert rule with frequency threshold, evaluation window, and notification target channels.",
        tagsZh: ["建告警规则", "异常通知飞书", "监控阈值配置", "报错报警"],
        params: {
          project: str("Sentry project slug."),
          rule_name: str("Descriptive alert rule title."),
          threshold_events_per_5m: int("Trigger alert when error count exceeds this value within 5 minutes.", { minimum: 1, default: 20 }),
          notify_channel: enumStr(["feishu_webhook", "email", "wecom_bot", "sms"], "Notification delivery channel.", "feishu_webhook")
        },
        required: ["project", "rule_name"]
      },
      {
        name: "assign_issue_owner",
        summaryZh: "将线上故障异常指派给对应研发负责人或模块 Owner",
        descriptionEn: "Assign ownership of a Sentry issue to a team member or codeowner handle based on suspect commit history.",
        tagsZh: ["指派报错负责人", "分配故障", "认领异常"],
        params: {
          issue_id: str("Sentry issue identifier."),
          assignee_email: str("Email or handle of the engineer assigned to investigate."),
          priority: enumStr(["p0", "p1", "p2", "p3"], "Incident response priority.", "p1")
        },
        required: ["issue_id", "assignee_email"]
      },
      {
        name: "get_suspect_commits",
        summaryZh: "根据异常堆栈反查最可能引入 Bug 的 Git Commit 与作者",
        descriptionEn: "Correlate stacktrace file paths with recent release commits to identify the highest-probability suspect commit causing a production error.",
        tagsZh: ["定位谁引入的Bug", "嫌疑提交", "查根因Commit", "故障溯源"],
        params: {
          issue_id: str("Sentry issue identifier."),
          max_commits: int("Maximum number of candidate suspect commits to return.", { minimum: 1, maximum: 10, default: 3 })
        },
        required: ["issue_id"]
      },
      {
        name: "get_uptime_sla_report",
        summaryZh: "汇总项目近 7/30 天的可用性 SLA 达标率与故障停机总时长",
        descriptionEn: "Generate an availability SLA summary reporting uptime percentage, incident count, MTTR, and error budget consumption.",
        tagsZh: ["可用性报告", "SLA统计", "停机时间", "故障复盘指标"],
        params: {
          project: str("Sentry project slug."),
          period_days: int("Reporting period length in days.", { minimum: 1, maximum: 90, default: 30 }),
          target_sla_percent: num("Target SLA benchmark percentage (e.g., 99.9).", { default: 99.9 })
        },
        required: ["project"]
      }
    ]
  },

  // =========================================================================
  // PACK 2: MANUFACTURING (智能制造与工业运维包) — 3 servers, 34 tools (12 + 12 + 10)
  // =========================================================================
  {
    id: "mes-production-mcp",
    name: "MES 产线排产与工单管理 MCP",
    domain: "manufacturing",
    domainZh: DOMAIN_ZH_MAP.manufacturing,
    packId: "manufacturing",
    toolPrefix: "mes",
    description: "离散/流程产线工单排产、OEE 设备综合效率分析、物料齐套核查、报工与交期预警",
    tools: [
      {
        name: "list_work_orders",
        summaryZh: "查询车间在制生产工单列表、完工进度与延期风险",
        descriptionEn: "List manufacturing work orders across workshops and production lines with planned quantity, completed yield, scrap count, and delivery risk flags.",
        tagsZh: ["生产工单", "车间排产列表", "在制品进度", "延期工单", "MES查询"],
        largeListKind: "mes_work_orders",
        params: {
          workshop_id: str("Workshop code (e.g., WS-SH-01 for Shanghai Jiading Precision Line)."),
          status: enumStr(["scheduled", "in_progress", "paused", "completed", "delayed", "all"], "Work order execution status.", "in_progress"),
          product_sku: str("Optional finished-goods SKU filter."),
          pagination: paginationProp()
        },
        required: []
      },
      {
        name: "create_production_schedule",
        summaryZh: "根据客户交期与机台产能自动生成产线排产计划",
        descriptionEn: "Generate an optimized finite-capacity production schedule assigning work orders to machine lines while minimizing mold changeover time.",
        tagsZh: ["自动排产", "生产计划", "机台排班", "排期优化"],
        params: {
          workshop_id: str("Target workshop identifier."),
          order_ids: strArr("Sales or manufacturing order IDs to include in the schedule."),
          objective: enumStr(["min_tardiness", "min_changeover", "max_oee"], "Scheduling optimization objective.", "min_tardiness"),
          horizon_days: int("Planning horizon in working days.", { minimum: 1, maximum: 30, default: 7 })
        },
        required: ["workshop_id", "order_ids"]
      },
      {
        name: "report_station_output",
        summaryZh: "提交工序站点完工报工数量与不良品报废登记",
        descriptionEn: "Record station-level production yield, good units, scrap quantity, and defect reason code for an active work order.",
        tagsZh: ["工序报工", "产量登记", "不良品上报", "完工汇报"],
        params: {
          work_order_id: str("Active work order ID (e.g., WO-20261214-08)."),
          station_id: str("Manufacturing station or CNC machine ID."),
          good_qty: int("Number of passing units produced.", { minimum: 0 }),
          scrap_qty: int("Number of scrapped or rework units.", { minimum: 0, default: 0 }),
          defect_code: str("Standard quality defect code if scrap_qty > 0.")
        },
        required: ["work_order_id", "station_id", "good_qty"]
      },
      {
        name: "calculate_line_oee",
        summaryZh: "计算产线 OEE 设备综合效率（时间开动率×性能开动率×良品率）",
        descriptionEn: "Compute Overall Equipment Effectiveness (OEE) broken down into availability, performance, and quality factors with top downtime loss categories.",
        tagsZh: ["OEE分析", "产线效率", "设备利用率", "停机损失统计"],
        params: {
          line_id: str("Production line identifier (e.g., LINE-CNC-03)."),
          shift: enumStr(["day", "night", "all"], "Shift filter for OEE calculation.", "all"),
          time_range: timeRangeProp()
        },
        required: ["line_id"]
      },
      {
        name: "check_bom_material_readiness",
        summaryZh: "核查生产工单的 BOM 物料齐套率与缺料清单",
        descriptionEn: "Cross-check work order BOM requirements against real-time warehouse stock and in-transit POs to flag material shortages prior to line release.",
        tagsZh: ["缺料检查", "BOM齐套", "物料够不够", "备料核查"],
        params: {
          work_order_id: str("Target work order ID to verify material kitting."),
          include_in_transit: bool("Count confirmed supplier shipments arriving before start date.", true),
          warehouse_code: str("Source raw material warehouse code.", { default: "WH-JD-RAW" })
        },
        required: ["work_order_id"]
      },
      {
        name: "pause_work_order",
        summaryZh: "紧急暂停正在执行的生产工单并锁定机台换线",
        descriptionEn: "Suspend an active work order due to urgent VIP order insertion, tool breakage, or quality hold, logging operator reason.",
        tagsZh: ["暂停工单", "紧急插单", "产线停工", "质量冻结"],
        params: {
          work_order_id: str("Work order identifier to suspend."),
          reason_code: enumStr(["urgent_insert", "material_shortage", "equipment_fault", "quality_hold"], "Standard pause reason category."),
          notes: str("Detailed shop-floor explanation for audit trail.")
        },
        required: ["work_order_id", "reason_code"]
      },
      {
        name: "issue_material_requisition",
        summaryZh: "向仓库发起工单领料申请并生成 AGV 配送单",
        descriptionEn: "Create a bill-of-materials picking requisition instructing warehouse staff or AGV robots to deliver components to the line-side buffer.",
        tagsZh: ["工单领料", "仓库配料", "AGV送料", "物料申领"],
        params: {
          work_order_id: str("Work order requesting raw materials."),
          target_station: str("Line-side delivery buffer or workstation code."),
          urgent: bool("Dispatch via priority AGV lane within 15 minutes.", false)
        },
        required: ["work_order_id", "target_station"]
      },
      {
        name: "trace_product_serial_genealogy",
        summaryZh: "按成品序列号反查全工序生产批次、操作员与原材料供应商",
        descriptionEn: "Trace full manufacturing genealogy for a finished serial number, including upstream raw material lots, machine parameters, and test logs.",
        tagsZh: ["产品序列号追溯", "正向反向追溯", "批次谱系", "查哪个机台做的"],
        params: {
          serial_number: str("Unique finished product or sub-assembly serial number."),
          depth: enumStr(["direct", "full_tree"], "Whether to expand nested sub-component lot trees.", "full_tree")
        },
        required: ["serial_number"]
      },
      {
        name: "log_mold_changeover",
        summaryZh: "记录产线换模/换型耗时并与 SMED 标准工时对标",
        descriptionEn: "Record mold or fixture changeover start/end durations to track SMED setup reduction KPIs across shifts.",
        tagsZh: ["换模时间", "换型记录", "SMED优化", "调机耗时"],
        params: {
          line_id: str("Production line code."),
          from_sku: str("Outgoing product SKU."),
          to_sku: str("Incoming product SKU."),
          duration_minutes: num("Measured changeover duration in minutes.", { minimum: 1 })
        },
        required: ["line_id", "from_sku", "to_sku", "duration_minutes"]
      },
      {
        name: "get_shift_handover_summary",
        summaryZh: "自动生成白班/夜班交接班生产日报与遗留异常清单",
        descriptionEn: "Compile an end-of-shift handover brief summarizing output vs target, active alarms, pending quality holds, and top priorities for the next shift.",
        tagsZh: ["交接班日报", "班次总结", "生产报表", "夜班交接"],
        params: {
          workshop_id: str("Workshop identifier."),
          shift_date: str("Shift date in YYYY-MM-DD format."),
          shift: enumStr(["day", "night"], "Shift being handed over.")
        },
        required: ["workshop_id", "shift_date", "shift"]
      },
      {
        name: "predict_delivery_risk",
        summaryZh: "基于当前良率与设备稼动率预测未来 7 天订单延期风险",
        descriptionEn: "Run Monte-Carlo throughput simulation on active customer orders to identify likely late deliveries and propose overtime or outsourcing options.",
        tagsZh: ["交期预警", "会不会延期交付", "产能瓶颈预测", "订单风险评估"],
        params: {
          workshop_id: str("Workshop identifier."),
          lookahead_days: int("Days ahead to evaluate order completion risk.", { minimum: 1, maximum: 30, default: 7 }),
          include_mitigation: bool("Include recommended overtime or line-rebalancing actions.", true)
        },
        required: ["workshop_id"]
      },
      {
        name: "sync_erp_inventory_ledger",
        summaryZh: "将 MES 完工入库与物料消耗同步回写至企业 ERP 库存台账",
        descriptionEn: "Reconcile finished-goods receipts and backflushed component consumption from MES into the external ERP inventory ledger.",
        tagsZh: ["同步ERP库存", "完工入库回写", "账实核对", "MES对接ERP"],
        params: {
          workshop_id: str("Workshop identifier."),
          sync_mode: enumStr(["incremental", "full_reconcile"], "Incremental delta sync or full shift reconciliation.", "incremental"),
          context: commonContextProp("MES-ERP sync")
        },
        required: ["workshop_id"]
      }
    ]
  },
  {
    id: "iot-plc-inspect-mcp",
    name: "工业物联网 IoT 与 PLC 设备运维 MCP",
    domain: "manufacturing",
    domainZh: DOMAIN_ZH_MAP.manufacturing,
    packId: "manufacturing",
    toolPrefix: "iot",
    description: "PLC 实时遥测采集、振动温度异常告警、预测性维护 RUL 评估、能耗监测与工单派修",
    tools: [
      {
        name: "list_plc_alarms",
        summaryZh: "查询工厂车间 PLC 与传感器实时故障告警列表",
        descriptionEn: "Retrieve active and historical industrial PLC fault alarms across machines with severity, error register code, duration, and acknowledgement state.",
        tagsZh: ["设备告警", "PLC故障列表", "机台报警", "产线红灯", "物联网告警"],
        largeListKind: "iot_alarms",
        params: {
          plant_id: str("Factory plant code (e.g., PLANT-SH-LG).", { default: "PLANT-SH-LG" }),
          severity: enumStr(["critical", "major", "minor", "all"], "Alarm severity filter.", "all"),
          acknowledged: bool("Filter by whether maintenance engineers have acknowledged the alarm."),
          pagination: paginationProp()
        },
        required: []
      },
      {
        name: "read_plc_registers",
        summaryZh: "读取指定 PLC 设备的实时温度、主轴转速、电流与压力寄存器值",
        descriptionEn: "Read real-time Modbus/OPC-UA telemetry registers from an industrial controller (spindle RPM, bearing temperature, hydraulic pressure, power draw).",
        tagsZh: ["读PLC数据", "机台温度转速", "传感器实时数值", "OPC-UA遥测"],
        params: {
          device_id: str("Unique machine or PLC device ID (e.g., PLC-CNC-014)."),
          tags: strArr("Telemetry tag names to read (e.g., spindle_temp_c, vibration_rms, current_amp)."),
          sample_seconds: int("Optional rolling average window in seconds.", { minimum: 1, maximum: 300, default: 5 })
        },
        required: ["device_id"]
      },
      {
        name: "analyze_vibration_spectrum",
        summaryZh: "对电机/主轴振动波形做 FFT 频谱分析，诊断轴承磨损或不平衡",
        descriptionEn: "Perform FFT vibration harmonic analysis on high-frequency accelerometer telemetry to diagnose bearing outer-race wear, shaft misalignment, or rotor imbalance.",
        tagsZh: ["振动频谱分析", "轴承磨损诊断", "异响排查", "电机故障诊断"],
        params: {
          device_id: str("Target rotating equipment ID."),
          axis: enumStr(["x", "y", "z", "triaxial"], "Accelerometer measurement axis.", "triaxial"),
          rpm_nominal: num("Nominal operating spindle speed in RPM for harmonic frequency matching.", { default: 3000 })
        },
        required: ["device_id"]
      },
      {
        name: "predict_equipment_rul",
        summaryZh: "预测关键设备核心部件的剩余使用寿命（RUL）与推荐保养窗口",
        descriptionEn: "Estimate Remaining Useful Life (RUL) in operating hours for critical wear components (spindle bearing, hydraulic seal, servo drive) using degradation telemetry.",
        tagsZh: ["预测性维护", "剩余寿命RUL", "设备还能用多久", "预防性保养"],
        params: {
          device_id: str("Equipment identifier."),
          component: enumStr(["spindle_bearing", "hydraulic_pump", "servo_motor", "cooling_fan"], "Target wear sub-component."),
          confidence_level: num("Prediction confidence interval (e.g., 0.90).", { minimum: 0.5, maximum: 0.99, default: 0.9 })
        },
        required: ["device_id", "component"]
      },
      {
        name: "dispatch_maintenance_ticket",
        summaryZh: "为故障设备创建设备维修工单并指派对应机电工程师",
        descriptionEn: "Create a preventive or emergency maintenance work ticket in CMMS with fault diagnostics, required spare parts, and technician dispatch.",
        tagsZh: ["设备报修", "派维修工单", "叫机修工", "故障派单"],
        params: {
          device_id: str("Faulty machine identifier."),
          fault_summary: str("Concise fault description and observed alarm code."),
          urgency: enumStr(["emergency", "high", "planned"], "Maintenance response SLA urgency.", "high"),
          spare_parts: strArr("Estimated spare part SKUs needed for repair.")
        },
        required: ["device_id", "fault_summary"]
      },
      {
        name: "monitor_factory_energy_load",
        summaryZh: "监测车间峰谷平分时用电负荷与单件能耗异常",
        descriptionEn: "Aggregate real-time kW power demand, peak-valley tariff cost, power factor, and kWh-per-unit energy intensity across factory sub-meters.",
        tagsZh: ["车间电费", "峰谷能耗", "节能降耗", "用电负荷监控", "碳排统计"],
        params: {
          plant_id: str("Factory plant code.", { default: "PLANT-SH-LG" }),
          granularity: enumStr(["15m", "1h", "1d"], "Metering aggregation interval.", "1h"),
          time_range: timeRangeProp()
        },
        required: []
      },
      {
        name: "check_edge_gateway_health",
        summaryZh: "巡检车间边缘采集网关在线率、MQTT 断连与缓存积压状态",
        descriptionEn: "Inspect industrial edge IoT gateways for heartbeat freshness, CPU/disk pressure, MQTT broker latency, and store-and-forward buffer depth.",
        tagsZh: ["边缘网关状态", "采集器掉线", "MQTT监控", "数采健康检查"],
        params: {
          plant_id: str("Factory plant code.", { default: "PLANT-SH-LG" }),
          only_degraded: bool("Return only offline or high-latency gateways.", false)
        },
        required: []
      },
      {
        name: "update_alarm_threshold",
        summaryZh: "安全调整传感器告警上下限阈值与防抖持续时间",
        descriptionEn: "Update warning and critical alarm thresholds with hysteresis debounce seconds for an IoT telemetry tag after process engineering approval.",
        tagsZh: ["改告警阈值", "调温度上限", "防误报配置", "传感器警戒线"],
        params: {
          device_id: str("Target PLC/sensor device ID."),
          tag_name: str("Telemetry signal tag (e.g., spindle_temp_c)."),
          warn_high: num("Warning high threshold value."),
          critical_high: num("Critical shutdown/alarm threshold value."),
          debounce_seconds: int("Sustained duration before firing alarm.", { minimum: 1, maximum: 600, default: 10 })
        },
        required: ["device_id", "tag_name", "warn_high", "critical_high"]
      },
      {
        name: "acknowledge_plc_alarm",
        summaryZh: "确认签收指定设备告警并登记现场初步处置措施",
        descriptionEn: "Mark an active PLC alarm as acknowledged by an operator or AI co-pilot with disposition remarks.",
        tagsZh: ["确认告警", "消警签收", "告警处理登记"],
        params: {
          alarm_id: str("Unique alarm event ID."),
          operator_name: str("Name or ID of responsible engineer."),
          action_taken: str("Short description of immediate containment action.")
        },
        required: ["alarm_id", "operator_name"]
      },
      {
        name: "query_spare_parts_stock",
        summaryZh: "查询工业备品备件库库存余量与安全库存缺口",
        descriptionEn: "Check spare parts warehouse inventory levels, reorder lead times, and machines compatible with each part SKU.",
        tagsZh: ["备品备件查询", "有没有轴承备件", "维修配件库存"],
        params: {
          keyword: str("Part name, model, or SKU keyword (e.g., SKF-6205)."),
          only_below_safety: bool("Only list parts below safety reorder threshold.", false)
        },
        required: ["keyword"]
      },
      {
        name: "schedule_firmware_ota",
        summaryZh: "在非生产窗口期为边缘传感节点排期灰度 OTA 固件升级",
        descriptionEn: "Schedule a staged over-the-air firmware update for industrial edge gateways during a maintenance window with automatic rollback.",
        tagsZh: ["固件升级", "OTA推送", "边缘设备更新"],
        params: {
          device_ids: strArr("Target edge gateway or sensor node IDs."),
          firmware_version: str("Target signed firmware image version (e.g., fw-2.4.1)."),
          maintenance_window_start: str("ISO-8601 start time during non-production hours.", { format: "date-time" })
        },
        required: ["device_ids", "firmware_version"]
      },
      {
        name: "export_iso_audit_telemetry",
        summaryZh: "导出符合 ISO-9001/IATF-16949 审计要求的设备过程参数归档包",
        descriptionEn: "Export tamper-evident signed process telemetry history (temperature, pressure, cycle time) required for automotive or ISO quality audits.",
        tagsZh: ["ISO审计导出", "工艺参数归档", "合规报告导出"],
        params: {
          line_id: str("Production line code."),
          time_range: timeRangeProp(),
          standard: enumStr(["ISO9001", "IATF16949", "ISO13485"], "Quality compliance audit template.", "ISO9001")
        },
        required: ["line_id"]
      }
    ]
  },
  {
    id: "quality-vision-mcp",
    name: "工业视觉质检与缺陷分析 MCP",
    domain: "manufacturing",
    domainZh: DOMAIN_ZH_MAP.manufacturing,
    packId: "manufacturing",
    toolPrefix: "vision",
    description: "AOI 视觉表面缺陷检测、良率帕累托归因、漏检/过杀复判与产线质量放行",
    tools: [
      {
        name: "list_defect_inspections",
        summaryZh: "分页拉取视觉质检工位的表面缺陷抓拍记录与置信度明细",
        descriptionEn: "List automated optical inspection (AOI) defect captures filtered by station, defect class, confidence band, and review status.",
        tagsZh: ["质检缺陷列表", "划痕不良记录", "视觉检测结果", "AOI抓拍明细"],
        largeListKind: "vision_defects",
        params: {
          station_id: str("AOI camera station identifier (e.g., AOI-CAM-02)."),
          defect_class: enumStr(["scratch", "dent", "solder_bridge", "stain", "missing_part", "all"], "Surface defect classification filter.", "all"),
          min_confidence: num("Minimum model confidence score between 0 and 1.", { minimum: 0, maximum: 1, default: 0.5 }),
          pagination: paginationProp()
        },
        required: []
      },
      {
        name: "inspect_product_image",
        summaryZh: "对上传的工件高清图片执行实时视觉瑕疵推理与框选定位",
        descriptionEn: "Run industrial defect detection inference on an image URL or frame ID, returning bounding boxes, defect classes, severity grade, and pass/NG verdict.",
        tagsZh: ["图片质检", "检测瑕疵", "识别划痕破损", "视觉推理判定"],
        params: {
          image_uri: str("Storage URI or camera frame ID of the captured product image."),
          sku_model: str("Product inspection recipe or SKU identifier."),
          sensitivity: enumStr(["strict", "balanced", "lenient"], "Confidence threshold profile trading off false rejects vs escapes.", "balanced")
        },
        required: ["image_uri", "sku_model"]
      },
      {
        name: "get_defect_pareto_report",
        summaryZh: "生成产线不良缺陷帕累托（二八原则）归因统计报告",
        descriptionEn: "Compute Pareto frequency distribution of top defect modes across a date window to pinpoint the vital-few root causes driving yield loss.",
        tagsZh: ["不良归因", "帕累托图", "主要缺陷是什么", "良率下降原因"],
        params: {
          line_id: str("Production line code."),
          time_range: timeRangeProp(),
          top_n: int("Number of top defect categories to rank.", { minimum: 3, maximum: 20, default: 8 })
        },
        required: ["line_id"]
      },
      {
        name: "review_borderline_samples",
        summaryZh: "拉取模型置信度在灰区（0.45~0.65）的疑似过杀样本供人工复判",
        descriptionEn: "Retrieve borderline AOI inspection samples near the decision threshold so QA engineers can confirm true defects vs false positives.",
        tagsZh: ["过杀复判", "灰区样本", "人工复检", "疑似误报"],
        params: {
          station_id: str("AOI station identifier."),
          lower_conf: num("Lower confidence bound of uncertain zone.", { default: 0.45 }),
          upper_conf: num("Upper confidence bound of uncertain zone.", { default: 0.65 }),
          limit: int("Number of borderline samples to fetch.", { minimum: 1, maximum: 50, default: 20 })
        },
        required: ["station_id"]
      },
      {
        name: "submit_qa_relabel",
        summaryZh: "提交质检员复判标注结果回流训练集以迭代视觉模型",
        descriptionEn: "Submit human QA ground-truth verdicts for flagged AOI frames to feed active-learning dataset curation and suppress recurring false rejects.",
        tagsZh: ["提交复判标注", "样本回流训练", "纠正误检"],
        params: {
          inspection_id: str("AOI inspection record ID."),
          true_verdict: enumStr(["pass", "defect_confirmed", "rework"], "Verified human QA ground-truth decision."),
          corrected_class: str("Corrected defect category if different from model prediction."),
          notes: str("Optional reviewer notes.")
        },
        required: ["inspection_id", "true_verdict"]
      },
      {
        name: "check_camera_calibration",
        summaryZh: "检测工业相机光源照度、焦距清晰度与像素毫米标定漂移",
        descriptionEn: "Run automated optical health diagnostics checking ring-light luminance drift, lens focus sharpness score, and mm-per-pixel calibration error.",
        tagsZh: ["相机标定检查", "光源衰减", "镜头失焦", "AOI硬件体检"],
        params: {
          station_id: str("AOI camera station ID."),
          run_test_pattern: bool("Capture live calibration target check if line is idle.", false)
        },
        required: ["station_id"]
      },
      {
        name: "trigger_batch_quality_hold",
        summaryZh: "当连续检出严重缺陷时自动触发批次质量隔离锁定",
        descriptionEn: "Place a manufacturing lot on formal quality hold, blocking shipment and alerting QA managers when consecutive critical defects exceed SPC rules.",
        tagsZh: ["批次质量锁定", "拦截不良品出货", "质量冻结", "停线隔离"],
        params: {
          batch_id: str("Production lot/batch identifier to quarantine."),
          defect_summary: str("Description of recurring critical defect pattern."),
          affected_qty: int("Estimated quantity of units in the quarantined batch.", { minimum: 1 })
        },
        required: ["batch_id", "defect_summary"]
      },
      {
        name: "release_quality_hold",
        summaryZh: "复检合格后解除批次质量隔离并生成放行签章",
        descriptionEn: "Release a previously quarantined batch for packing and shipment once 100% rework or sampling inspection passes QA sign-off.",
        tagsZh: ["解除质量隔离", "合格放行", "批次解锁"],
        params: {
          batch_id: str("Quarantined batch ID."),
          qa_approver: str("Authorized QA supervisor ID or name."),
          reinspection_pass_rate: num("Measured pass rate percentage after rework/reinspection.", { minimum: 0, maximum: 100 })
        },
        required: ["batch_id", "qa_approver", "reinspection_pass_rate"]
      },
      {
        name: "compute_spc_cpk",
        summaryZh: "计算关键尺寸公差的 SPC 过程能力指数 Cpk 与漂移趋势",
        descriptionEn: "Calculate Statistical Process Control metrics (Cp, Cpk, mean shift, Western Electric rule violations) from automated optical dimensional measurements.",
        tagsZh: ["Cpk计算", "尺寸公差分析", "SPC控制图", "制程能力"],
        params: {
          sku_model: str("Product SKU identifier."),
          dimension_name: str("Measured critical-to-quality dimension (e.g., bore_diameter_mm)."),
          lsl: num("Lower specification limit."),
          usl: num("Upper specification limit.")
        },
        required: ["sku_model", "dimension_name", "lsl", "usl"]
      },
      {
        name: "deploy_vision_recipe",
        summaryZh: "向边缘质检工控机下发新的视觉检测模型版本与阈值配方",
        descriptionEn: "Deploy a validated ONNX/TensorRT defect detection recipe to specified AOI edge stations with shadow-mode validation option.",
        tagsZh: ["更新质检模型", "下发视觉配方", "部署AOI权重"],
        params: {
          station_ids: strArr("Target AOI edge station IDs."),
          model_version: str("Registered vision model artifact version (e.g., defect-v3.2-int8)."),
          shadow_mode: bool("Run new model in parallel without triggering mechanical ejector.", true)
        },
        required: ["station_ids", "model_version"]
      }
    ]
  },

  // =========================================================================
  // PACK 3: AGRICULTURE (智慧农业与溯源营销包) — 2 servers, 20 tools (10 + 10)
  // =========================================================================
  {
    id: "smart-farm-sensor-mcp",
    name: "智慧大棚传感与水肥灌溉控制 MCP",
    domain: "agriculture",
    domainZh: DOMAIN_ZH_MAP.agriculture,
    packId: "agriculture",
    toolPrefix: "farm",
    description: "崇明/郊区温室大棚土壤墒情、空气温湿度、光照 CO2 采集、水肥一体化灌溉与病虫害预警",
    tools: [
      {
        name: "list_sensor_readings",
        summaryZh: "分页拉取温室大棚各区段的土壤湿度、温湿度、EC/pH 传感读数",
        descriptionEn: "Retrieve recent time-series telemetry from smart greenhouse IoT probes covering soil moisture, air temperature, humidity, soil EC/pH, and PAR light intensity.",
        tagsZh: ["大棚温湿度", "土壤湿度查询", "传感器读数", "农田环境监测", "水肥数据"],
        largeListKind: "farm_sensors",
        params: {
          greenhouse_id: str("Greenhouse zone identifier (e.g., GH-CM-03 for Chongming Strawberry House 3)."),
          metric_type: enumStr(["soil_moisture", "air_temp", "humidity", "soil_ec_ph", "light_par", "all"], "Sensor telemetry channel filter.", "all"),
          pagination: paginationProp()
        },
        required: []
      },
      {
        name: "trigger_drip_irrigation",
        summaryZh: "远程开启指定大棚的滴灌或水肥一体化电磁阀并设置水量上限",
        descriptionEn: "Activate zone drip irrigation or fertigation valves for a controlled duration or liter volume with dry-run pump safety interlock.",
        tagsZh: ["大棚浇水", "开启滴灌", "自动灌溉", "水肥施肥", "开电磁阀"],
        params: {
          greenhouse_id: str("Target greenhouse identifier."),
          zone_ids: strArr("Irrigation sub-zone valve IDs (e.g., Z1, Z2)."),
          duration_minutes: int("Valve open duration in minutes.", { minimum: 1, maximum: 120 }),
          fertilizer_recipe: enumStr(["water_only", "npk_balanced", "potassium_boost", "calcium_magnesium"], "Fertigation nutrient mix injected during irrigation.", "water_only")
        },
        required: ["greenhouse_id", "zone_ids", "duration_minutes"]
      },
      {
        name: "stop_irrigation_emergency",
        summaryZh: "紧急关闭大棚灌溉水泵与全部电磁阀，防止涝害或爆管",
        descriptionEn: "Immediately shut down irrigation pumps and close all solenoid valves in a greenhouse following pipe leak or over-saturation alerts.",
        tagsZh: ["停止浇水", "紧急关阀", "断水保护", "防止积水"],
        params: {
          greenhouse_id: str("Greenhouse identifier to shut off."),
          reason: str("Reason for emergency irrigation shutdown.")
        },
        required: ["greenhouse_id", "reason"]
      },
      {
        name: "control_greenhouse_climate",
        summaryZh: "调节大棚卷膜通风、遮阳网开合与补光灯/风机联动策略",
        descriptionEn: "Adjust automated greenhouse actuators including roof vents, shade curtains, exhaust fans, and LED grow lights to maintain target VPD.",
        tagsZh: ["大棚通风", "开卷膜", "拉遮阳网", "开补光灯", "控温控湿"],
        params: {
          greenhouse_id: str("Greenhouse identifier."),
          roof_vent_percent: int("Target roof vent opening percentage (0 closed to 100 fully open).", { minimum: 0, maximum: 100 }),
          shade_curtain_percent: int("Target shade curtain coverage percentage.", { minimum: 0, maximum: 100 }),
          grow_light_on: bool("Turn supplemental full-spectrum LED grow lights on or off.")
        },
        required: ["greenhouse_id"]
      },
      {
        name: "diagnose_crop_pest_disease",
        summaryZh: "结合叶片影像与温湿度结露数据识别常见病虫害并给绿色防治方案",
        descriptionEn: "Analyze crop leaf symptoms and recent microclimate humidity spikes to diagnose fungal/pest risks (e.g., powdery mildew, red spider mite) and suggest organic treatments.",
        tagsZh: ["病虫害识别", "叶子发黄斑点", "白粉病红蜘蛛", "打什么药安全", "农作物问诊"],
        params: {
          crop_type: enumStr(["strawberry", "cherry_tomato", "melon", "leafy_greens", "grape"], "Cultivated crop variety."),
          symptom_desc: str("Observed leaf, stem, or fruit symptom description."),
          greenhouse_id: str("Greenhouse ID to pull recent humidity and dew-point context."),
          organic_only: bool("Restrict recommended interventions to green/organic biological controls.", true)
        },
        required: ["crop_type", "symptom_desc"]
      },
      {
        name: "get_agricultural_weather_alert",
        summaryZh: "获取基地未来 72 小时寒潮霜冻、暴雨大风农事气象预警",
        descriptionEn: "Fetch hyper-local 72-hour agricultural weather forecast highlighting frost, typhoon wind gusts, heatwaves, and recommended protective tasks.",
        tagsZh: ["农事天气", "寒潮霜冻预警", "有没有暴雨大风", "大棚防风准备"],
        params: {
          base_location: str("Farm base district or coordinates (e.g., 上海崇明现代农业园区).", { default: "上海崇明" }),
          horizon_hours: int("Forecast horizon in hours.", { minimum: 12, maximum: 168, default: 72 })
        },
        required: []
      },
      {
        name: "estimate_harvest_yield",
        summaryZh: "基于积温模型与果蔬长势估算未来两周可采摘上市产量",
        descriptionEn: "Forecast harvestable weight (kg) and sugar Brix grade over the upcoming 14 days using growing-degree-days and fruit-count telemetry.",
        tagsZh: ["产量预估", "什么时候能采摘", "成熟期预测", "预计收成多少斤"],
        params: {
          greenhouse_id: str("Greenhouse identifier."),
          crop_type: str("Crop variety name (e.g., 红颜草莓 / 玉菇甜瓜)."),
          forecast_days: int("Days ahead to project harvest volume.", { minimum: 3, maximum: 30, default: 14 })
        },
        required: ["greenhouse_id", "crop_type"]
      },
      {
        name: "schedule_drone_patrol",
        summaryZh: "调度农用多光谱无人机执行大田/园区巡检并生成长势 NDVI 图",
        descriptionEn: "Dispatch an autonomous agricultural patrol drone to capture RGB/multispectral NDVI imagery over designated farm plots.",
        tagsZh: ["无人机巡田", "NDVI长势图", "航拍农田", "巡检调度"],
        params: {
          plot_ids: strArr("Farm plot identifiers to fly over."),
          flight_mode: enumStr(["ndvi_multispectral", "rgb_visual", "thermal_irrigation"], "Sensor payload mode for the drone mission.", "ndvi_multispectral"),
          altitude_meters: int("Cruising flight altitude in meters.", { minimum: 15, maximum: 120, default: 40 })
        },
        required: ["plot_ids"]
      },
      {
        name: "log_farming_activity",
        summaryZh: "登记农事操作台账（整枝、授粉、施有机肥、绿色防控）供溯源上链",
        descriptionEn: "Record standardized GAP farming logs including operator, input batch, dosage, and safety pre-harvest interval (PHI) for downstream traceability.",
        tagsZh: ["农事记录", "施肥打药台账", "采摘安全间隔期", "田间日志"],
        params: {
          greenhouse_id: str("Greenhouse or plot ID."),
          activity_type: enumStr(["pruning", "pollination", "organic_fertilizing", "biocontrol", "harvesting"], "Standardized farming activity category."),
          input_material: str("Name and batch of fertilizer or biological control agent used, if any."),
          operator: str("Farmer or agronomist recording the task.")
        },
        required: ["greenhouse_id", "activity_type", "operator"]
      },
      {
        name: "calculate_water_fertilizer_cost",
        summaryZh: "统计本种植季各棚室的节水节肥成效与单斤种植变动成本",
        descriptionEn: "Calculate cumulative water consumption (m3), nutrient spend, electricity usage, and unit production cost per kilogram across greenhouses.",
        tagsZh: ["种地成本核算", "水肥开销", "节水节肥统计", "亩产成本"],
        params: {
          season_code: str("Planting season tag (e.g., 2026-WINTER)."),
          greenhouse_ids: strArr("Optional subset of greenhouses to compare.")
        },
        required: ["season_code"]
      }
    ]
  },
  {
    id: "agri-trace-mcp",
    name: "农产品一物一码溯源与产销对接 MCP",
    domain: "agriculture",
    domainZh: DOMAIN_ZH_MAP.agriculture,
    packId: "agriculture",
    toolPrefix: "agri",
    description: "采收批次建码、农残快检上传、冷链温控追踪、盒马/叮咚渠道供货与原产地营销卡片",
    tools: [
      {
        name: "list_trace_batches",
        summaryZh: "查询已上链的农产品采收溯源批次、农残检测状态与冷链去向",
        descriptionEn: "List agricultural traceability batches with origin greenhouse, harvest date, pesticide residue test pass status, QR scan counts, and cold-chain destination.",
        tagsZh: ["溯源批次列表", "农产品二维码批次", "检测合格批次", "产地溯源查询"],
        largeListKind: "agri_batches",
        params: {
          crop_name: str("Optional crop variety filter (e.g., 崇明草莓)."),
          qa_status: enumStr(["passed", "pending_lab", "rejected", "all"], "Pesticide & sugar quality check status.", "all"),
          pagination: paginationProp()
        },
        required: []
      },
      {
        name: "create_trace_qr_batch",
        summaryZh: "为新采收农产品批次生成区块链防伪溯源二维码与打印编码",
        descriptionEn: "Mint an immutable traceability batch record linking GAP farming logs and lab certificates, returning printable one-item-one-code QR payloads.",
        tagsZh: ["生成溯源码", "农产品防伪二维码", "采收建码", "一物一码"],
        params: {
          crop_name: str("Product display name (e.g., 崇明生态红颜草莓 500g礼盒)."),
          greenhouse_id: str("Origin greenhouse ID."),
          harvest_weight_kg: num("Net harvested batch weight in kilograms.", { minimum: 1 }),
          package_count: int("Total consumer packages needing unique QR labels.", { minimum: 1 })
        },
        required: ["crop_name", "greenhouse_id", "harvest_weight_kg", "package_count"]
      },
      {
        name: "upload_pesticide_test_report",
        summaryZh: "录入农产品农残快检与糖度（Brix）品控报告并绑定溯源页",
        descriptionEn: "Attach laboratory or rapid-test pesticide residue compliance results and sweetness Brix measurements to an existing traceability batch.",
        tagsZh: ["上传农残检测", "合格证录入", "糖度检测", "品控报告"],
        params: {
          batch_id: str("Traceability batch ID."),
          inhibition_rate_percent: num("Pesticide enzyme inhibition rate percentage (<50% passes national standard).", { minimum: 0, maximum: 100 }),
          brix_sweetness: num("Measured average sugar Brix degree (e.g., 13.5).", { minimum: 0, maximum: 30 }),
          lab_certificate_no: str("Official or rapid-test report serial number.")
        },
        required: ["batch_id", "inhibition_rate_percent"]
      },
      {
        name: "track_cold_chain_shipment",
        summaryZh: "实时追踪生鲜冷链车厢温度曲线与送达商超/消费者预计时间",
        descriptionEn: "Monitor refrigerated transport temperature logs, door-open events, GPS ETA, and cold-chain breach alerts for a fresh produce shipment.",
        tagsZh: ["冷链追踪", "生鲜运输温度", "车到哪了", "断链报警"],
        params: {
          shipment_id: str("Cold-chain waybill or shipment identifier."),
          max_allowed_temp_c: num("Upper safe temperature threshold in Celsius.", { default: 6 })
        },
        required: ["shipment_id"]
      },
      {
        name: "query_wholesale_market_prices",
        summaryZh: "查询上海江桥/西郊国际等农批市场当日果蔬行情指导价",
        descriptionEn: "Fetch daily wholesale benchmark price ranges and 7-day trend indicators across Shanghai fresh produce markets to guide OPC farm pricing.",
        tagsZh: ["查菜价行情", "批发市场价格", "今天草莓卖多少钱", "农产品定价参考"],
        params: {
          commodity: str("Produce commodity name (e.g., 草莓, 番茄, 8424西瓜)."),
          market: enumStr(["shanghai_jiangqiao", "shanghai_xijiao", "national_avg"], "Reference wholesale market.", "shanghai_jiangqiao"),
          grade: enumStr(["premium_gift", "grade_a", "standard"], "Product grade tier.", "grade_a")
        },
        required: ["commodity"]
      },
      {
        name: "match_community_group_buyers",
        summaryZh: "匹配上海社区团购团长与生鲜直采渠道需求并生成报价单",
        descriptionEn: "Match available fresh harvest inventory against local community group-buy leaders and boutique grocery buyers, returning ranked lead opportunities.",
        tagsZh: ["找团长销货", "社区团购对接", "农产品找销路", "直采渠道"],
        params: {
          crop_name: str("Fresh produce item to sell."),
          available_kg: num("Available harvest quantity in kg.", { minimum: 10 }),
          min_price_yuan_per_kg: num("Minimum acceptable wholesale price per kg in RMB.", { minimum: 1 }),
          target_districts: strArr("Preferred Shanghai delivery districts (e.g., 浦东, 徐汇, 杨浦).")
        },
        required: ["crop_name", "available_kg", "min_price_yuan_per_kg"]
      },
      {
        name: "generate_origin_story_card",
        summaryZh: "基于真实农事与溯源数据生成微信/小红书可分享的原产地信任卡片",
        descriptionEn: "Compile verified farm origin facts, harvest timestamp, Brix sweetness, and lab-pass badge into structured copy for social commerce sharing.",
        tagsZh: ["原产地营销文案", "助农信任卡片", "溯源宣传图数据", "农品故事"],
        params: {
          batch_id: str("Verified traceability batch ID."),
          channel: enumStr(["wechat_moments", "xiaohongshu", "mini_program"], "Target consumer sharing channel.", "wechat_moments"),
          highlight_selling_points: strArr("Key differentiators to emphasize (e.g., 现摘现发, 零农残, 崇明生态).")
        },
        required: ["batch_id"]
      },
      {
        name: "issue_edible_agri_certificate",
        summaryZh: "开具符合农业农村部规范的《承诺达标合格证》电子凭证",
        descriptionEn: "Generate an official electronic Edible Agricultural Product Compliance Certificate linked to harvest batch and self-inspection records.",
        tagsZh: ["开具合格证", "承诺达标合格证", "农产品合规证"],
        params: {
          batch_id: str("Traceability batch ID."),
          producer_entity: str("Registered cooperative or family farm legal name."),
          contact_phone: str("Producer compliance contact number.")
        },
        required: ["batch_id", "producer_entity"]
      },
      {
        name: "analyze_qr_scan_conversion",
        summaryZh: "统计消费者扫描包装溯源码后的浏览深度与复购领券转化率",
        descriptionEn: "Analyze consumer QR scan funnel metrics by batch and region, measuring scan rate, video watch completion, and repeat-purchase coupon redemptions.",
        tagsZh: ["溯源码扫码统计", "包装引流复购", "消费者扫码转化"],
        params: {
          batch_id: str("Optional batch ID; omit to aggregate across all active batches."),
          time_range: timeRangeProp()
        },
        required: []
      },
      {
        name: "handle_fresh_spoilage_claim",
        summaryZh: "快速核验生鲜坏果赔付凭证并自动核算按比例补发或退款方案",
        descriptionEn: "Evaluate fresh-produce transit spoilage claims against cold-chain telemetry and issue proportional refund or replacement authorization.",
        tagsZh: ["坏果包赔", "生鲜售后理赔", "运输压坏赔付"],
        params: {
          order_id: str("Fresh produce consumer order ID."),
          damaged_ratio_percent: num("Verified percentage of spoiled/bruised fruit in package.", { minimum: 1, maximum: 100 }),
          evidence_photo_url: str("Customer-submitted photo proof URI."),
          resolution: enumStr(["proportional_refund", "full_reship", "coupon_credit"], "Preferred customer compensation policy.", "proportional_refund")
        },
        required: ["order_id", "damaged_ratio_percent"]
      }
    ]
  },

  // =========================================================================
  // PACK 4: TOURISM (文旅文创与景区运营包) — 2 servers, 22 tools (11 + 11)
  // =========================================================================
  {
    id: "shanghai-cultural-ip-mcp",
    name: "海派文旅 IP 策划与文创供应链 MCP",
    domain: "tourism",
    domainZh: DOMAIN_ZH_MAP.tourism,
    packId: "tourism",
    toolPrefix: "sh_ip",
    description: "海派非遗/石库门/外滩文创素材库、IP 授权合同、打样工厂排期、联名快闪测算与展陈文案",
    tools: [
      {
        name: "list_ip_licenses",
        summaryZh: "分页查询文旅 IP 授权合作清单、授权期限与版税分成明细",
        descriptionEn: "List cultural IP licensing agreements covering museum collections, intangible heritage motifs, authorized SKU categories, royalty rates, and renewal dates.",
        tagsZh: ["IP授权列表", "文创联名合同", "版税分成查询", "版权到期提醒"],
        largeListKind: "ip_licenses",
        params: {
          ip_series: enumStr(["shikumen_heritage", "bund_artdeco", "suzhou_creek", "jiangnan_craft", "all"], "Shanghai cultural IP collection filter.", "all"),
          status: enumStr(["active", "expiring_soon", "negotiating", "expired", "all"], "License agreement lifecycle state.", "all"),
          pagination: paginationProp()
        },
        required: []
      },
      {
        name: "search_heritage_motifs",
        summaryZh: "检索海派非遗、海派建筑纹样与老字号视觉元素授权素材库",
        descriptionEn: "Search curated high-resolution vector motifs, architectural patterns, and historical annotations cleared for commercial cultural merchandise design.",
        tagsZh: ["找海派素材", "非遗纹样库", "石库门设计元素", "文创灵感检索"],
        params: {
          query: str("Cultural theme or visual motif keyword (e.g., 蓝印花布, 武康大楼, 旗袍盘扣)."),
          commercial_tier: enumStr(["public_domain", "licensed_exclusive", "co_brand"], "Commercial licensing clearance tier.", "public_domain"),
          color_palette: str("Optional dominant color style (e.g., 朱红, 黛青, 鎏金).")
        },
        required: ["query"]
      },
      {
        name: "estimate_merch_production_cost",
        summaryZh: "核算文创周边（冰箱贴/帆布包/香薰/盲盒）小批量打样与阶梯大货成本",
        descriptionEn: "Calculate mold setup fees, unit manufacturing costs across MOQ tiers (300/1000/5000), packaging cost, and suggested retail margin for cultural merchandise.",
        tagsZh: ["文创打样报价", "冰箱贴成本测算", "周边起订量报价", "文创毛利核算"],
        params: {
          category: enumStr(["fridge_magnet_metal", "canvas_tote", "aroma_diffuser", "blind_box_pvc", "silk_scarf", "notebook"], "Cultural merchandise product category."),
          order_qty: int("Planned manufacturing batch quantity.", { minimum: 100, maximum: 50000 }),
          craft_processes: strArr("Special finishing processes (e.g., 烤漆, 鎏金浮雕, 烫金礼盒, NFC芯片).")
        },
        required: ["category", "order_qty"]
      },
      {
        name: "create_factory_sample_order",
        summaryZh: "向合作文创工厂下发打样单并追踪 3D 泥样/色样寄送进度",
        descriptionEn: "Submit a prototyping sample work order to a vetted merchandise manufacturer with Pantone specs, dieline attachment, and target approval deadline.",
        tagsZh: ["文创下单打样", "做样品", "工厂打样跟单", "确认色样"],
        params: {
          sku_name: str("Prototype SKU name."),
          factory_id: str("Vetted supplier factory ID (e.g., FAC-YW-09 or FAC-SH-04)."),
          pantone_codes: strArr("Pantone color reference codes for print/enamel accuracy."),
          expected_delivery_days: int("Target sample delivery lead time in days.", { minimum: 3, maximum: 30, default: 7 })
        },
        required: ["sku_name", "factory_id"]
      },
      {
        name: "design_citywalk_route",
        summaryZh: "策划上海特色 Citywalk 文旅打卡路线（含历史典故、集章点与周边动线）",
        descriptionEn: "Design a curated urban walking tour itinerary linking historic landmarks, indie coffee shops, stamp collection checkpoints, and cultural pop-up stores.",
        tagsZh: ["策划Citywalk路线", "上海漫步攻略", "集章打卡动线", "文旅线路设计"],
        params: {
          district: enumStr(["huangpu", "xuhui", "jingan", "hongkou", "yangpu", "changning"], "Primary Shanghai district for the route."),
          theme: str("Curated narrative theme (e.g., 百年建筑咖啡漫步, 苏州河工业遗存)."),
          duration_hours: num("Target total walking tour duration in hours.", { minimum: 1, maximum: 8, default: 3 }),
          include_stamp_stops: bool("Include interactive souvenir stamp checkpoints along the route.", true)
        },
        required: ["district", "theme"]
      },
      {
        name: "generate_exhibition_audio_script",
        summaryZh: "为博物馆/艺术快闪展品生成中英双语趣味语音导览解说词",
        descriptionEn: "Generate engaging bilingual museum or exhibition audio-guide scripts tailored to adult, family/kids, or overseas visitor personas.",
        tagsZh: ["展品解说词", "语音导览脚本", "双语策展文案", "博物馆讲解稿"],
        params: {
          artifact_name: str("Exhibit item, historic building, or artwork title."),
          audience_persona: enumStr(["general_adult", "family_kids", "overseas_tourist", "design_enthusiast"], "Target visitor storytelling style.", "general_adult"),
          duration_seconds: int("Target spoken narration length in seconds.", { minimum: 30, maximum: 300, default: 90 }),
          bilingual_en: bool("Include idiomatic English translation for inbound tourists.", true)
        },
        required: ["artifact_name"]
      },
      {
        name: "evaluate_popup_store_roi",
        summaryZh: "测算商圈/景区文创快闪店的坪效、人流转化与盈亏平衡点",
        descriptionEn: "Model pop-up store financial projections given mall footfall, booth rent, fit-out budget, conversion rate, and average basket size.",
        tagsZh: ["快闪店ROI测算", "摆摊能不能回本", "坪效估算", "市集预算评估"],
        params: {
          venue_name: str("Target commercial mall, cultural park, or festival venue (e.g., 安福路 / 新天地 / 豫园)."),
          duration_days: int("Pop-up operating days.", { minimum: 1, maximum: 90 }),
          total_rent_and_build_yuan: num("Total booth rent, props, and staffing budget in RMB.", { minimum: 500 }),
          expected_daily_footfall: int("Estimated daily passers-by count.", { minimum: 100 }),
          avg_order_value_yuan: num("Target average customer spend in RMB.", { default: 88 })
        },
        required: ["venue_name", "duration_days", "total_rent_and_build_yuan", "expected_daily_footfall"]
      },
      {
        name: "register_cultural_copyright",
        summaryZh: "为原创文创 IP 形象与包装设计发起美术作品著作权登记预审",
        descriptionEn: "Prepare and submit a copyright registration pre-filing dossier for original graphic IP artwork, capturing creation metadata and SHA-256 asset proof.",
        tagsZh: ["文创版权登记", "原创美术著作权", "IP防抄袭确权"],
        params: {
          work_title: str("Original artwork or IP character name."),
          work_category: enumStr(["fine_art", "graphic_design", "character_ip", "packaging_3d"], "Copyright registration category.", "character_ip"),
          author_name: str("Individual OPC creator or studio legal name."),
          asset_hash: str("SHA-256 fingerprint of master design file.")
        },
        required: ["work_title", "author_name"]
      },
      {
        name: "calculate_royalty_settlement",
        summaryZh: "按季度核算 IP 联名文创销售额与应付合作方版税结算单",
        descriptionEn: "Calculate quarterly IP licensing royalty payouts including minimum guarantee recoupment, net sales deductions, and invoice summary.",
        tagsZh: ["版税结算", "IP分成对账", "联名分账计算"],
        params: {
          license_id: str("Cultural IP license agreement ID."),
          quarter: str("Settlement quarter in YYYY-QN format (e.g., 2026-Q4)."),
          gross_sales_yuan: num("Verified gross merchandise sales in RMB.", { minimum: 0 })
        },
        required: ["license_id", "quarter", "gross_sales_yuan"]
      },
      {
        name: "check_souvenir_store_inventory",
        summaryZh: "查询各景区/书店寄售专柜的文创库存与畅销断货预警",
        descriptionEn: "Monitor consignment inventory across partner museum shops, bookstores, and scenic kiosks to trigger replenishment before weekend peaks.",
        tagsZh: ["寄售库存", "文创断货预警", "书店专柜补货", "哪款周边卖爆了"],
        params: {
          channel_type: enumStr(["museum_shop", "bookstore", "scenic_kiosk", "wechat_mall", "all"], "Retail distribution channel.", "all"),
          low_stock_threshold: int("Alert threshold for remaining units per SKU.", { minimum: 1, default: 25 })
        },
        required: []
      },
      {
        name: "pitch_cobrand_proposal",
        summaryZh: "生成面向咖啡/茶饮/酒店品牌的文创联名合作策划摘要与分成方案",
        descriptionEn: "Draft a structured co-branding partnership proposal outlining target audience overlap, co-branded SKU concepts, marketing commitments, and revenue split.",
        tagsZh: ["写联名方案", "异业合作策划", "谈品牌跨界合作"],
        params: {
          partner_brand: str("Prospective brand partner name or category (e.g., 精品咖啡连锁)."),
          ip_name: str("OPC cultural IP being pitched."),
          campaign_season: str("Target launch festival or season (e.g., 春节灯会 / 上海旅游节).")
        },
        required: ["partner_brand", "ip_name"]
      }
    ]
  },
  {
    id: "scenic-ticket-crm-mcp",
    name: "景区票务、客流调度与游客 CRM MCP",
    domain: "tourism",
    domainZh: DOMAIN_ZH_MAP.tourism,
    packId: "tourism",
    toolPrefix: "scenic",
    description: "景区/展览分时预约票务、实时客流承载预警、核销退票、研学团预约与游客满意度分析",
    tools: [
      {
        name: "list_ticket_orders",
        summaryZh: "分页查询景区/特展门票订单、核销状态与 OTA 渠道来源",
        descriptionEn: "List visitor ticket reservations across direct mini-program, Ctrip, Meituan, and Douyin channels with redemption status and visit timeslot.",
        tagsZh: ["门票订单列表", "票务查询", "核销记录", "购票明细", "景区订单"],
        largeListKind: "scenic_tickets",
        params: {
          venue_id: str("Scenic spot or exhibition venue ID (e.g., VENUE-SH-BUND-ART)."),
          visit_date: str("Scheduled visit date in YYYY-MM-DD format."),
          channel: enumStr(["mini_program", "ctrip", "meituan", "douyin", "group_b2b", "all"], "Ticketing sales channel filter.", "all"),
          status: enumStr(["paid_unused", "redeemed", "refunded", "expired", "all"], "Ticket redemption status.", "all"),
          pagination: paginationProp()
        },
        required: []
      },
      {
        name: "get_realtime_crowd_density",
        summaryZh: "查询景区各展厅/入口实时在园人数、排队时长与限流预警等级",
        descriptionEn: "Return real-time gate entry/exit headcount, zone capacity utilization percentage, estimated queue wait times, and crowd-control alert status.",
        tagsZh: ["实时客流", "景区拥挤度", "排队要多久", "限流预警", "在园人数"],
        params: {
          venue_id: str("Venue identifier."),
          include_zone_breakdown: bool("Break down occupancy across individual galleries or attractions.", true)
        },
        required: ["venue_id"]
      },
      {
        name: "adjust_timeslot_quota",
        summaryZh: "动态调整分时预约门票的时段放票配额（应对大客流或雨天调剂）",
        descriptionEn: "Increase or cap available visitor ticket inventory for a specific date and entry timeslot to balance throughput and visitor experience.",
        tagsZh: ["调放票名额", "预约时段库存", "加放门票", "限流锁票"],
        params: {
          venue_id: str("Venue identifier."),
          visit_date: str("Date in YYYY-MM-DD format."),
          timeslot: enumStr(["09:00-11:00", "11:00-13:00", "13:00-15:00", "15:00-17:00", "18:00-21:00"], "Entry reservation window."),
          new_quota: int("Updated total ticket capacity for this timeslot.", { minimum: 0, maximum: 10000 })
        },
        required: ["venue_id", "visit_date", "timeslot", "new_quota"]
      },
      {
        name: "verify_and_redeem_ticket",
        summaryZh: "核验游客门票核销码并完成入园签到（防重复核销）",
        descriptionEn: "Validate a visitor QR ticket code against date, timeslot, and redemption ledger, marking it redeemed upon gate entry.",
        tagsZh: ["门票核销", "验票入园", "扫码检票"],
        params: {
          ticket_code: str("Unique visitor ticket QR or 12-digit redemption code."),
          gate_id: str("Entry gate or scanner terminal ID.", { default: "GATE-MAIN-01" })
        },
        required: ["ticket_code"]
      },
      {
        name: "refund_ticket_order",
        summaryZh: "按景区退改规则处理未核销门票的自助退票与原路退款",
        descriptionEn: "Process a ticket cancellation request, checking redemption status and cancellation fee tiers before triggering payment gateway refund.",
        tagsZh: ["景区退票", "退门票", "取消预约退款"],
        params: {
          order_id: str("Ticket order ID."),
          reason: enumStr(["schedule_change", "weather_closure", "duplicate_purchase", "illness"], "Visitor refund reason."),
          waive_fee: bool("Waive cancellation handling fee for weather or VIP exceptions.", false)
        },
        required: ["order_id", "reason"]
      },
      {
        name: "create_study_tour_booking",
        summaryZh: "登记亲子/学校研学团队预约并自动分配专属讲解员与大巴车位",
        descriptionEn: "Reserve a structured group study tour package with student/chaperone headcount, assigned certified docent, workshop room, and coach parking bay.",
        tagsZh: ["研学团预约", "学校团建订票", "团队讲解排班", "亲子团报名"],
        params: {
          organization_name: str("School, enterprise, or travel agency name."),
          visit_date: str("Target tour date (YYYY-MM-DD)."),
          headcount: int("Total number of group participants.", { minimum: 10, maximum: 500 }),
          package_type: enumStr(["heritage_workshop", "art_guided_tour", "night_immersive"], "Curated study tour itinerary package.", "heritage_workshop")
        },
        required: ["organization_name", "visit_date", "headcount"]
      },
      {
        name: "analyze_visitor_reviews",
        summaryZh: "聚合大众点评/小红书/携程游客评价，提炼高频槽点与好评亮点",
        descriptionEn: "Run aspect-based sentiment analysis over recent visitor reviews across Dianping, Ctrip, and Xiaohongshu covering queues, exhibits, guides, and souvenirs.",
        tagsZh: ["游客差评分析", "大众点评口碑", "景区满意度", "游客吐槽什么"],
        params: {
          venue_id: str("Venue identifier."),
          platforms: strArr("Review platforms to include (dianping, ctrip, xiaohongshu, meituan)."),
          time_range: timeRangeProp()
        },
        required: ["venue_id"]
      },
      {
        name: "send_visitor_precaution_sms",
        summaryZh: "向当日已预约游客批量推送入园提醒、交通指南或雨雪闭园通知",
        descriptionEn: "Broadcast templated SMS or WeChat service notifications to ticket holders for a given visit date regarding entry rules, weather advisories, or special shows.",
        tagsZh: ["给游客发通知", "入园提醒短信", "闭园公告推送", "预约提醒"],
        params: {
          venue_id: str("Venue identifier."),
          visit_date: str("Target visit date whose ticket holders will be notified."),
          template_type: enumStr(["entry_reminder", "weather_advisory", "night_show_upgrade", "emergency_closure"], "Approved notification message template."),
          custom_note: str("Optional short supplemental notice appended to the template.")
        },
        required: ["venue_id", "visit_date", "template_type"]
      },
      {
        name: "create_combo_ticket_campaign",
        summaryZh: "配置“门票+咖啡/文创雪糕/冰箱贴”联票优惠组合活动",
        descriptionEn: "Launch a bundled ticket + cultural souvenir/F&B promotional package across direct and OTA channels to boost secondary per-capita spend.",
        tagsZh: ["建套票活动", "门票加文创联票", "提升客单价", "景区促销"],
        params: {
          campaign_name: str("Promotional bundle name (e.g., 夜游特展+石库门冰箱贴套票)."),
          base_ticket_sku: str("Core admission ticket SKU."),
          bundled_item_sku: str("Add-on souvenir or beverage SKU."),
          combo_price_yuan: num("Discounted bundle price in RMB.", { minimum: 1 }),
          stock_limit: int("Total bundle quota for the campaign.", { minimum: 10, default: 500 })
        },
        required: ["campaign_name", "base_ticket_sku", "bundled_item_sku", "combo_price_yuan"]
      },
      {
        name: "get_ota_channel_settlement",
        summaryZh: "核对携程/美团/抖音各渠道的门票核销金额、佣金抽点与净结算款",
        descriptionEn: "Generate a channel-by-channel ticketing revenue and OTA commission reconciliation report for finance settlement.",
        tagsZh: ["OTA渠道对账", "携程美团结算", "票务佣金统计", "渠道分成"],
        params: {
          venue_id: str("Venue identifier."),
          settlement_month: str("Billing month in YYYY-MM format."),
          channel: enumStr(["ctrip", "meituan", "douyin", "all"], "OTA channel filter.", "all")
        },
        required: ["venue_id", "settlement_month"]
      },
      {
        name: "segment_repeat_members",
        summaryZh: "筛选高频年卡会员与亲子复游客群，用于精准发放新展早鸟券",
        descriptionEn: "Query visitor CRM RFM segments (annual-pass holders, family repeaters, high souvenir spenders) for targeted early-bird exhibition outreach.",
        tagsZh: ["会员分层", "复购游客筛选", "年卡用户运营", "早鸟券人群"],
        params: {
          segment_rule: enumStr(["annual_pass_expiring", "high_merch_spender", "family_repeat_3x", "dormant_90d"], "CRM audience segment definition."),
          min_lifetime_spend_yuan: num("Optional minimum cumulative spend filter in RMB.", { default: 200 }),
          limit: int("Maximum CRM profiles to preview.", { minimum: 1, maximum: 200, default: 50 })
        },
        required: ["segment_rule"]
      }
    ]
  },

  // =========================================================================
  // PACK 5: AIGC (AIGC 自媒体与数字 IP 包) — 3 servers, 36 tools (14 + 12 + 10)
  // =========================================================================
  {
    id: "xiaohongshu-matrix-mcp",
    name: "小红书矩阵内容与爆款运营 MCP",
    domain: "aigc",
    domainZh: DOMAIN_ZH_MAP.aigc,
    packId: "aigc",
    toolPrefix: "xhs",
    description: "小红书热搜趋势挖掘、爆款图文撰写、敏感违禁词预审、定时发布、评论私信转化与账号限流体检",
    tools: [
      {
        name: "list_note_metrics",
        summaryZh: "分页拉取矩阵账号已发布小红书笔记的曝光、点击率(CTR)、点赞收藏与引流数据",
        descriptionEn: "List published Xiaohongshu notes across matrix accounts with impressions, cover click-through rate (CTR), likes, saves, comments, and DM lead conversions.",
        tagsZh: ["小红书数据", "笔记曝光点击率", "爆款复盘", "赞藏统计", "矩阵账号表现"],
        largeListKind: "xhs_notes",
        params: {
          account_id: str("Optional Xiaohongshu account ID; omit for full matrix summary."),
          min_impressions: int("Filter notes with at least N impressions.", { minimum: 0, default: 0 }),
          time_range: timeRangeProp(),
          pagination: paginationProp()
        },
        required: []
      },
      {
        name: "discover_trending_topics",
        summaryZh: "挖掘小红书细分赛道当日上升热词、高搜索低竞争蓝海选题",
        descriptionEn: "Discover rising search keywords, blue-ocean low-supply topics, and viral title hooks in a chosen vertical niche on Xiaohongshu.",
        tagsZh: ["找爆款选题", "小红书热搜词", "蓝海选题", "今天写什么笔记", "趋势洞察"],
        params: {
          niche: enumStr(["ai_tools", "shanghai_lifestyle", "indie_ecommerce", "design_aesthetic", "parenting", "skincare"], "Content vertical category."),
          keyword_seed: str("Optional seed topic keyword (e.g., 一人公司, 副业AI工具)."),
          min_growth_rate_percent: num("Minimum 7-day search index growth rate.", { default: 30 })
        },
        required: ["niche"]
      },
      {
        name: "generate_viral_note_draft",
        summaryZh: "生成符合小红书算法偏好的爆款标题（3版A/B）、情绪正文与精准标签",
        descriptionEn: "Draft a high-CTR Xiaohongshu note package with 3 A/B title variants, structured emoji-balanced body copy, call-to-comment hook, and SEO hashtags.",
        tagsZh: ["写小红书文案", "生成爆款笔记", "起标题", "图文草稿", "种草文案"],
        params: {
          topic: str("Core topic or product selling point."),
          persona: enumStr(["tech_founder", "minimalist_designer", "practical_reviewer", "storyteller"], "Creator voice and writing style.", "tech_founder"),
          target_goal: enumStr(["high_saves", "comment_lead_gen", "product_conversion", "follower_growth"], "Primary optimization metric for the copy.", "high_saves"),
          word_count: int("Approximate target body character count.", { minimum: 150, maximum: 1200, default: 450 })
        },
        required: ["topic"]
      },
      {
        name: "check_compliance_sensitive_words",
        summaryZh: "预审小红书笔记文案中的广告法违禁词、极限词与引流限流风险词",
        descriptionEn: "Scan note title, body, and image OCR text for advertising-law banned superlatives, off-platform diversion triggers (WeChat/QR), and shadow-ban risk phrases.",
        tagsZh: ["违禁词检测", "敏感词审查", "防限流检查", "小红书合规审核", "广告法排查"],
        params: {
          title: str("Candidate note title."),
          body: str("Candidate note body text."),
          strict_ad_law: bool("Apply strict China Advertising Law medical/superlative checks.", true)
        },
        required: ["title", "body"]
      },
      {
        name: "schedule_note_publish",
        summaryZh: "将审核通过的图文笔记加入定时发布队列并配置挂载商品/POI",
        descriptionEn: "Queue a Xiaohongshu note with cover image, carousel slides, hashtags, and optional shop product link for scheduled peak-hour publishing.",
        tagsZh: ["定时发小红书", "发布笔记", "排期发帖", "挂商品链接"],
        params: {
          account_id: str("Target Xiaohongshu creator account ID."),
          title: str("Final approved note title (<=20 chars recommended)."),
          body: str("Final note body text."),
          image_urls: strArr("Ordered list of cover and slide image URIs."),
          publish_at: str("Scheduled ISO-8601 publish timestamp.", { format: "date-time" }),
          product_sku_id: str("Optional Xiaohongshu shop product ID to tag on the note.")
        },
        required: ["account_id", "title", "body", "image_urls"]
      },
      {
        name: "design_cover_ab_variants",
        summaryZh: "生成 2~3 套高点击率小红书首图构图与大字排版方案用于 A/B 测图",
        descriptionEn: "Produce structured cover layout briefs and typographic hierarchy specs (contrast ratio, headline hook, focal badge) for CTR A/B testing.",
        tagsZh: ["封面图设计", "首图AB测试", "提高点击率", "封面排版方案"],
        params: {
          headline: str("Primary visual punchline displayed on the cover image."),
          style: enumStr(["apple_keynote_dark", "magazine_editorial", "handwritten_diary", "comparison_split"], "Visual template archetype.", "comparison_split"),
          aspect_ratio: enumStr(["3:4", "1:1", "9:16"], "Cover image aspect ratio.", "3:4")
        },
        required: ["headline"]
      },
      {
        name: "list_high_intent_comments",
        summaryZh: "筛选笔记评论区中“求链接/多少钱/怎么买”等高意向潜客评论",
        descriptionEn: "Extract high-purchase-intent reader comments asking for links, pricing, tutorials, or collaboration across active notes.",
        tagsZh: ["评论区捞客户", "求链接评论", "高意向潜客", "商机评论筛选"],
        params: {
          account_id: str("Creator account ID."),
          note_id: str("Optional specific note ID."),
          intent_types: strArr("Intent tags to capture (ask_link, ask_price, ask_collab, negative_feedback)."),
          only_unreplied: bool("Return only comments awaiting creator reply.", true)
        },
        required: ["account_id"]
      },
      {
        name: "reply_comment_batch",
        summaryZh: "按合规话术批量回复高意向评论并引导查看置顶或主页商品",
        descriptionEn: "Post personalized, anti-spam jittered replies to selected reader comments without triggering off-platform diversion penalties.",
        tagsZh: ["批量回评论", "自动回复评论", "评论互动转化"],
        params: {
          account_id: str("Creator account ID."),
          comment_ids: strArr("List of target comment IDs to reply to."),
          reply_template: str("Personalized reply message template (avoid direct WeChat IDs)."),
          jitter_seconds: int("Randomized spacing between replies to protect account health.", { minimum: 5, maximum: 120, default: 20 })
        },
        required: ["account_id", "comment_ids", "reply_template"]
      },
      {
        name: "diagnose_account_shadowban",
        summaryZh: "诊断小红书账号是否被限流、降权或触发营销号判定并输出养号方案",
        descriptionEn: "Analyze recent traffic-pool progression (200/500/2000 view gates), search indexability, and violation strikes to detect shadow-bans.",
        tagsZh: ["账号限流诊断", "笔记没流量", "小眼睛只有一两百", "养号建议"],
        params: {
          account_id: str("Creator account ID to audit."),
          lookback_notes: int("Number of recent published notes to inspect.", { minimum: 3, maximum: 30, default: 10 })
        },
        required: ["account_id"]
      },
      {
        name: "benchmark_competitor_account",
        summaryZh: "拆解对标竞品博主近 30 天爆文结构、发布时间与变现路径",
        descriptionEn: "Analyze a competitor creator's top-performing notes, headline formulas, posting cadence, average engagement rate, and monetization mix.",
        tagsZh: ["竞品博主分析", "拆解对标账号", "看同行爆款", "竞品调研"],
        params: {
          competitor_handle: str("Target competitor Xiaohongshu handle or profile ID."),
          top_n_notes: int("Number of top viral notes to dissect.", { minimum: 3, maximum: 20, default: 8 })
        },
        required: ["competitor_handle"]
      },
      {
        name: "optimize_seo_hashtag_cluster",
        summaryZh: "为笔记匹配搜索长尾词与三级流量标签组合，延长搜索长尾曝光",
        descriptionEn: "Recommend balanced broad, mid-tail, and exact-match search hashtags calibrated to current Xiaohongshu search index volume.",
        tagsZh: ["小红书SEO标签", "关键词布局", "选话题Tag", "搜索流量优化"],
        params: {
          core_keyword: str("Primary search keyword the note targets."),
          max_tags: int("Maximum number of hashtags to output.", { minimum: 3, maximum: 12, default: 8 })
        },
        required: ["core_keyword"]
      },
      {
        name: "estimate_pugongying_pricing",
        summaryZh: "核算账号蒲公英商单报价区间与图文/视频 ROI 报备策略",
        descriptionEn: "Estimate competitive brand sponsorship pricing on Xiaohongshu Pugongying based on follower tier, recent median views, and CPE benchmarks.",
        tagsZh: ["商单报价", "蒲公英定价", "接广多少钱合适", "变现估值"],
        params: {
          account_id: str("Creator account ID."),
          format: enumStr(["image_text", "short_video"], "Sponsored post format.", "image_text"),
          include_exclusive_buyout: bool("Include 30-day brand exclusivity and ad-boosting authorization fee.", false)
        },
        required: ["account_id"]
      },
      {
        name: "track_dm_lead_funnel",
        summaryZh: "统计小红书私信咨询线索量、开口话术转化率与成单归因",
        descriptionEn: "Track direct-message inbound inquiries from content notes through qualification and conversion stages.",
        tagsZh: ["私信获客统计", "线索转化率", "咨询复盘"],
        params: {
          account_id: str("Creator account ID."),
          time_range: timeRangeProp()
        },
        required: ["account_id"]
      },
      {
        name: "repurpose_note_to_wechat",
        summaryZh: "将高赞小红书图文一键改写适配为公众号长文或朋友圈短文案",
        descriptionEn: "Adapt a proven high-performing Xiaohongshu note into long-form WeChat Official Account markdown or concise WeChat Moments copy.",
        tagsZh: ["一鱼多吃", "小红书改公众号", "跨平台内容洗稿改写", "多平台分发"],
        params: {
          note_id: str("Source Xiaohongshu note ID."),
          target_platform: enumStr(["wechat_article", "wechat_moments", "zhihu_answer", "bilibili_dynamic"], "Destination content platform.")
        },
        required: ["note_id", "target_platform"]
      }
    ]
  },
  {
    id: "short-video-pipeline-mcp",
    name: "短视频智能剪辑与数字人流水线 MCP",
    domain: "aigc",
    domainZh: DOMAIN_ZH_MAP.aigc,
    packId: "aigc",
    toolPrefix: "video",
    description: "黄金3秒脚本拆解、数字人/配音合成、自动切片高光、双语字幕压制与抖音/视频号分发",
    tools: [
      {
        name: "list_render_jobs",
        summaryZh: "分页查看短视频云端渲染与数字人合成任务队列状态与耗时",
        descriptionEn: "List cloud video rendering, subtitle burn-in, and AI avatar synthesis jobs with progress percentage, GPU cost, output URL, and error diagnostics.",
        tagsZh: ["视频渲染队列", "剪辑任务状态", "合成好了没", "成片列表"],
        largeListKind: "video_jobs",
        params: {
          status: enumStr(["queued", "rendering", "completed", "failed", "all"], "Render pipeline job state filter.", "all"),
          pipeline_type: enumStr(["digital_human", "highlight_clip", "subtitle_burn", "all"], "Video pipeline job type.", "all"),
          pagination: paginationProp()
        },
        required: []
      },
      {
        name: "write_hook_storyboard",
        summaryZh: "撰写带黄金前 3 秒钩子、分镜画面提示与 BGM 节奏的短视频脚本",
        descriptionEn: "Generate a time-coded short-video storyboard featuring a scroll-stopping 3-second hook, visual shot list, voiceover lines, and CTA ending.",
        tagsZh: ["写短视频脚本", "分镜脚本文案", "黄金3秒开头", "口播稿"],
        params: {
          topic: str("Video topic or product pitch."),
          duration_seconds: int("Target total video length in seconds.", { minimum: 15, maximum: 300, default: 60 }),
          platform: enumStr(["douyin", "wechat_channels", "bilibili", "youtube_shorts"], "Primary distribution video platform.", "douyin"),
          hook_style: enumStr(["pain_point_question", "shocking_metric", "contrarian_take", "demo_first"], "Opening 3-second retention hook pattern.", "shocking_metric")
        },
        required: ["topic"]
      },
      {
        name: "extract_highlight_clips",
        summaryZh: "从长访谈/直播录像中自动识别高能金句并智能切出多条竖屏切片",
        descriptionEn: "Analyze transcript energy and speech peaks in a long recording to auto-slice 3 to 8 vertical 9:16 highlight clips with smart face reframing.",
        tagsZh: ["长视频切片", "自动剪高光", "直播录屏切短视频", "智能混剪"],
        params: {
          source_video_url: str("URI of source long-form video or livestream replay."),
          max_clips: int("Maximum number of highlight clips to extract.", { minimum: 1, maximum: 12, default: 5 }),
          clip_duration_range_sec: obj("Desired min and max length per highlight clip.", {
            min_sec: int("Minimum clip length in seconds.", { default: 25 }),
            max_sec: int("Maximum clip length in seconds.", { default: 75 })
          }),
          aspect_ratio: enumStr(["9:16", "16:9", "3:4"], "Output reframed aspect ratio.", "9:16")
        },
        required: ["source_video_url"]
      },
      {
        name: "synthesize_voiceover_tts",
        summaryZh: "使用克隆音色或拟真情感 TTS 生成播音级口播配音音频",
        descriptionEn: "Synthesize natural Chinese/English voiceover audio using a registered creator voice clone with configurable speech rate and emotion.",
        tagsZh: ["AI配音", "声音克隆", "文字转语音TTS", "口播配音合成"],
        params: {
          script_text: str("Spoken voiceover text with optional pause tags."),
          voice_id: str("Registered voice clone ID or preset narrator ID.", { default: "opc_founder_zh_male" }),
          speed_ratio: num("Playback speed multiplier (0.8 to 1.4).", { minimum: 0.8, maximum: 1.4, default: 1.08 }),
          emotion: enumStr(["energetic", "calm_expert", "storytelling", "urgent_promo"], "Vocal emotional tone.", "energetic")
        },
        required: ["script_text"]
      },
      {
        name: "render_digital_human_video",
        summaryZh: "驱动 OPC 个人数字人形象口型同步渲染 1080P 高清口播成片",
        descriptionEn: "Render a lip-synced 1080p digital avatar video from a voiceover audio track or script with green-screen or virtual studio background.",
        tagsZh: ["数字人视频", "AI分身口播", "口型同步渲染", "虚拟主播成片"],
        params: {
          avatar_id: str("Trained digital human avatar ID."),
          audio_uri: str("Voiceover WAV/MP3 audio URI."),
          background_scene: enumStr(["tech_studio", "shanghai_skyline", "transparent_alpha", "clean_white"], "Studio backdrop scene.", "tech_studio"),
          resolution: enumStr(["720p", "1080p", "4k"], "Output rendering resolution.", "1080p")
        },
        required: ["avatar_id", "audio_uri"]
      },
      {
        name: "generate_bilingual_subtitles",
        summaryZh: "语音识别自动对齐时间轴并生成中英双语 SRT/ASS 动效花字字幕",
        descriptionEn: "Run forced-alignment ASR to produce frame-accurate Chinese/English subtitles with highlighted keyword styling ready for burn-in.",
        tagsZh: ["自动加字幕", "生成SRT字幕", "双语花字", "语音转字幕"],
        params: {
          media_uri: str("Input video or audio URI."),
          translate_to_en: bool("Generate synced English second-line subtitle track.", true),
          style_preset: enumStr(["clean_minimal", "yellow_bold_viral", "tech_cyan_caption"], "Visual caption typography preset.", "tech_cyan_caption")
        },
        required: ["media_uri"]
      },
      {
        name: "remove_silence_and_fillers",
        summaryZh: "一键粗剪去除口播视频中的气口停顿、嗯啊口癖与重复卡壳片段",
        descriptionEn: "Automatically detect and jump-cut dead air pauses, filler words, and retakes from raw talking-head footage to tighten pacing.",
        tagsZh: ["去气口粗剪", "删嗯啊停顿", "口播智能剪辑", "提速节奏"],
        params: {
          source_video_url: str("Raw talking-head footage URI."),
          min_silence_ms: int("Minimum silent gap duration in ms to trim.", { minimum: 150, maximum: 2000, default: 400 }),
          strip_fillers: bool("Detect and cut verbal fillers such as '嗯/那个/就是说'.", true)
        },
        required: ["source_video_url"]
      },
      {
        name: "match_copyright_free_bgm",
        summaryZh: "根据视频情绪与 BPM 节奏匹配已获商用授权的免版权 BGM 音乐",
        descriptionEn: "Search licensed commercial background music tracks matched to video pacing, mood, and target duration with auto-ducking levels.",
        tagsZh: ["找免版权BGM", "配背景音乐", "商用配乐", "卡点音乐"],
        params: {
          mood: enumStr(["cyber_tech", "upbeat_vlog", "cinematic_epic", "warm_acoustic", "lofi_focus"], "Musical emotional vibe."),
          duration_seconds: int("Target video duration for beat-matched cut.", { minimum: 10, maximum: 600, default: 60 }),
          auto_duck_db: num("Background music volume attenuation under speech in dB.", { default: -18 })
        },
        required: ["mood"]
      },
      {
        name: "publish_multi_platform_video",
        summaryZh: "将成品短视频一键分发同步至抖音、视频号、B站与小红书视频",
        descriptionEn: "Cross-post a rendered video asset to selected short-video channels with platform-specific titles, cover frames, and topic tags.",
        tagsZh: ["多平台发视频", "同步发抖音视频号", "全网一键分发"],
        params: {
          video_uri: str("Final rendered MP4 URI."),
          platforms: strArr("Target platforms (douyin, wechat_channels, bilibili, xiaohongshu)."),
          title: str("Video title adapted for multi-platform feeds."),
          schedule_time: str("Optional scheduled publish time in ISO-8601 format.", { format: "date-time" })
        },
        required: ["video_uri", "platforms", "title"]
      },
      {
        name: "analyze_video_retention_curve",
        summaryZh: "诊断短视频 3 秒完播率、中段流失断点与互动峰值原因",
        descriptionEn: "Analyze second-by-second audience retention drop-off curve to pinpoint boring segments, weak openings, or high-replay moments.",
        tagsZh: ["完播率分析", "视频为什么滑走", "3秒流失率", "观众留存曲线"],
        params: {
          video_id: str("Published platform video identifier."),
          platform: enumStr(["douyin", "wechat_channels", "bilibili"], "Source analytics platform.", "douyin")
        },
        required: ["video_id"]
      },
      {
        name: "generate_thumbnail_frames",
        summaryZh: "从成片中智能提取高情绪表情关键帧并叠加高清封面标题",
        descriptionEn: "Score candidate video keyframes for facial clarity and visual contrast to render click-worthy video cover thumbnails.",
        tagsZh: ["提取视频封面", "选最佳帧", "短视频封图"],
        params: {
          video_uri: str("Source video URI."),
          overlay_title: str("Optional bold thumbnail headline text."),
          candidate_count: int("Number of ranked thumbnail candidates to produce.", { minimum: 1, maximum: 6, default: 3 })
        },
        required: ["video_uri"]
      },
      {
        name: "compress_for_mobile_bitrate",
        summaryZh: "针对不同平台码率上限做 H.265/H.264 无损感压制防止二次模糊",
        descriptionEn: "Transcode video masters to exact platform-native bitrate and color space profiles so platform re-encoders preserve sharp UI/text details.",
        tagsZh: ["视频压制防模糊", "转码清晰度优化", "适配抖音码率"],
        params: {
          source_video_url: str("Master video URI."),
          target_platform: enumStr(["douyin", "wechat_channels", "bilibili", "web_demo"], "Platform encoding preset.", "douyin"),
          max_bitrate_mbps: num("Target video bitrate cap in Mbps.", { minimum: 2, maximum: 40, default: 12 })
        },
        required: ["source_video_url"]
      }
    ]
  },
  {
    id: "asset-copyright-mcp",
    name: "AIGC 数字资产存证与全网维权 MCP",
    domain: "aigc",
    domainZh: DOMAIN_ZH_MAP.aigc,
    packId: "aigc",
    toolPrefix: "copyright",
    description: "AIGC 原创作品区块链时间戳存证、隐形数字水印嵌入、全网搬运抄袭监测与下架维权函",
    tools: [
      {
        name: "list_infringement_alerts",
        summaryZh: "分页拉取全网监测到的作品被搬运、洗稿、盗图侵权线索列表",
        descriptionEn: "List automated cross-platform copyright infringement matches across Douyin, Xiaohongshu, Taobao, and Bilibili with similarity score and commercial impact.",
        tagsZh: ["盗图搬运监测", "侵权线索列表", "谁抄了我的作品", "全网维权监控"],
        largeListKind: "copyright_alerts",
        params: {
          asset_id: str("Optional registered digital asset ID to filter matches."),
          min_similarity: num("Minimum perceptual/text similarity score (0 to 1).", { minimum: 0.5, maximum: 1, default: 0.8 }),
          status: enumStr(["new", "evidence_preserved", "takedown_sent", "resolved", "all"], "Enforcement workflow state.", "all"),
          pagination: paginationProp()
        },
        required: []
      },
      {
        name: "mint_blockchain_timestamp",
        summaryZh: "为原创 AIGC 图文/视频/提示词工程生成可信区块链存证证书",
        descriptionEn: "Anchor SHA-256 hash and creation metadata of a digital work onto a judicial-recognized consortium blockchain to establish priority authorship proof.",
        tagsZh: ["原创存证", "区块链时间戳", "作品确权证书", "防抄袭上链"],
        params: {
          asset_title: str("Title of the original digital asset."),
          asset_type: enumStr(["image", "video", "article", "audio", "3d_model", "code"], "Digital asset media type."),
          sha256_hash: str("Hex-encoded SHA-256 content digest."),
          creator_did: str("Creator verified identity or OPC studio ID.")
        },
        required: ["asset_title", "asset_type", "sha256_hash"]
      },
      {
        name: "embed_invisible_watermark",
        summaryZh: "向原创图片或视频嵌入抗裁剪压缩的盲提取隐形数字水印",
        descriptionEn: "Embed robust frequency-domain invisible watermark encoding creator ID and license serial that survives screenshots, JPEG compression, and cropping.",
        tagsZh: ["加隐形水印", "盲水印防盗图", "数字水印嵌入"],
        params: {
          media_uri: str("Original image or video file URI."),
          watermark_payload: str("Compact ownership string encoded into the media (e.g., OPC-SH-2026-088)."),
          strength: enumStr(["imperceptible", "balanced", "high_robustness"], "Trade-off between visual invisibility and crop resilience.", "balanced")
        },
        required: ["media_uri", "watermark_payload"]
      },
      {
        name: "extract_invisible_watermark",
        summaryZh: "从疑似被盗搬运的图片/视频中盲提取隐藏的原作者水印指纹",
        descriptionEn: "Decode hidden digital watermark signature from a suspect infringed image or video frame to prove unauthorized reuse.",
        tagsZh: ["提取隐形水印", "鉴权验真", "证明是我的图"],
        params: {
          suspect_media_uri: str("URI of suspected infringing screenshot or media file."),
          expected_prefix: str("Optional creator watermark prefix to verify against.")
        },
        required: ["suspect_media_uri"]
      },
      {
        name: "preserve_web_evidence",
        summaryZh: "对侵权网页、店铺商品页或搬运视频执行可信时间戳录屏固化取证",
        descriptionEn: "Capture legally admissible signed webpage snapshots, HAR network traces, and timestamped screen captures of infringing listings.",
        tagsZh: ["侵权取证", "网页固化存证", "防对方删帖灭证", "电子证据保全"],
        params: {
          infringing_url: str("Full URL of the infringing post or store listing."),
          alert_id: str("Related infringement alert ID."),
          capture_video: bool("Record timestamped scroll-through video proof in addition to screenshot.", true)
        },
        required: ["infringing_url"]
      },
      {
        name: "generate_takedown_notice",
        summaryZh: "自动生成符合各平台规范的侵权下架投诉函与律师预警函",
        descriptionEn: "Generate a platform-compliant DMCA / China E-Commerce Law notice-and-takedown letter bundling ownership certificates and preserved evidence.",
        tagsZh: ["写侵权投诉函", "发下架通知", "维权函生成", "举报搬运号"],
        params: {
          alert_id: str("Infringement alert ID."),
          platform: enumStr(["xiaohongshu", "douyin", "taobao", "bilibili", "wechat"], "Platform receiving the takedown complaint."),
          demand_type: enumStr(["takedown_only", "takedown_and_apology", "license_settlement"], "Requested remedy.", "takedown_only")
        },
        required: ["alert_id", "platform"]
      },
      {
        name: "audit_aigc_model_license",
        summaryZh: "审计项目所使用的开源模型、字体与素材库是否具备完全商用授权",
        descriptionEn: "Check commercial licensing compatibility for AI model weights, stock fonts, and audio assets used in an OPC commercial deliverable.",
        tagsZh: ["字体版权排查", "开源模型商用合规", "商用授权体检", "防踩版权坑"],
        params: {
          assets: strArr("List of model names, font families, or library names to audit (e.g., 思源黑体, Flux-Dev, BGE-Small)."),
          distribution_scope: enumStr(["commercial_saas", "merchandise_print", "paid_ad_campaign"], "Intended commercial usage context.", "commercial_saas")
        },
        required: ["assets"]
      },
      {
        name: "verify_ai_content_disclosure",
        summaryZh: "检查 AIGC 发布内容是否符合《人工智能生成合成内容标识办法》显/隐式标识要求",
        descriptionEn: "Validate whether generated images/videos include compliant visible disclosure badges and C2PA/metadata provenance tags required by regulations.",
        tagsZh: ["AI生成标识合规", "AIGC水印规范", "合成内容合规检测"],
        params: {
          media_uri: str("Generated media asset URI to inspect."),
          target_region: enumStr(["cn_mainland", "eu_ai_act", "global"], "Regulatory standard profile.", "cn_mainland")
        },
        required: ["media_uri"]
      },
      {
        name: "issue_commercial_asset_license",
        summaryZh: "向采购方签发单次或年度数字资产商用授权证书（含授权编号）",
        descriptionEn: "Issue a signed digital license certificate granting a paying customer scoped commercial rights to use a creator's illustration, template, or avatar.",
        tagsZh: ["签发授权书", "卖图授权证书", "商业许可凭证"],
        params: {
          asset_id: str("Registered original digital asset ID."),
          licensee_company: str("Buying company or individual name."),
          license_tier: enumStr(["standard_digital", "extended_merch", "exclusive_buyout"], "Commercial scope tier.", "standard_digital"),
          fee_yuan: num("License fee paid in RMB.", { minimum: 0 })
        },
        required: ["asset_id", "licensee_company", "fee_yuan"]
      },
      {
        name: "get_asset_portfolio_valuation",
        summaryZh: "汇总个人创作者全量数字版权资产数量、授权创收与维权挽损总额",
        descriptionEn: "Summarize registered copyright portfolio stats, licensing revenue earned, active takedown success rate, and estimated infringement loss prevented.",
        tagsZh: ["数字资产台账", "版权变现统计", "IP资产总览"],
        params: {
          creator_did: str("Creator studio identifier.", { default: "OPC-STUDIO-01" }),
          time_range: timeRangeProp()
        },
        required: []
      }
    ]
  },

  // =========================================================================
  // PACK 6: ECOMMERCE & FINANCE (数字电商与新零售运营包 + 通用财税)
  // 4 servers, 52 tools (16 + 12 + 12 + 12)
  // =========================================================================
  {
    id: "shop-order-refund-mcp",
    name: "电商订单、退货售后与仓储 ERP MCP",
    domain: "ecommerce",
    domainZh: DOMAIN_ZH_MAP.ecommerce,
    packId: "ecommerce",
    toolPrefix: "shop",
    description: "淘宝/抖音/小红书多店聚合订单、退货退款审批、拒绝退款申诉、取消订单、物流打单与库存预警",
    tools: [
      {
        name: "list_refunds",
        summaryZh: "分页查询店铺待处理退货退款售后单列表与退款原因汇总",
        descriptionEn: "List pending, approved, or disputed customer refund and return requests across connected e-commerce stores with order amount, reason code, logistics status, and SLA countdown.",
        tagsZh: ["查退货订单", "昨日退货单", "退款售后列表", "待审核退款", "售后工单"],
        largeListKind: "shop_refunds",
        params: {
          store_id: str("Connected store identifier (e.g., STORE-XHS-01 or all).", { default: "all" }),
          status: enumStr(["pending_review", "awaiting_return", "approved", "rejected", "disputed", "all"], "Refund workflow status filter.", "pending_review"),
          reason_code: enumStr(["quality", "7days", "damaged", "wrong_item", "late_delivery", "all"], "Customer refund reason category.", "all"),
          time_range: timeRangeProp(),
          pagination: paginationProp()
        },
        required: []
      },
      {
        name: "get_refund_detail",
        summaryZh: "查询单笔电商退货/退款单的详细原因、举证图片与寄回物流轨迹",
        descriptionEn: "Retrieve complete details for a single refund/return request including buyer evidence photos, return parcel tracking status, warehouse QC notes, and eligible refund ceiling.",
        tagsZh: ["退货单详情", "查退款原因", "看买家举证", "退回物流状态", "售后详情"],
        params: {
          order_id: str("E-commerce order ID or refund ticket ID (e.g., ORD-20261213-8801)."),
          include_logistics: bool("Attach return courier tracking timeline and warehouse sign-off timestamp.", true),
          include_chat_history: bool("Include last 10 customer-service chat turns for dispute context.", false)
        },
        required: ["order_id"]
      },
      {
        name: "approve_refund",
        summaryZh: "审批通过并执行电商订单原路退款（支持仅退款或退货入库后退款）",
        descriptionEn: "Approve a pending customer refund request and trigger original-route payment disbursement after validating refund ceiling and return receipt policy.",
        tagsZh: ["同意退款", "审批通过退款", "原路退款执行", "打款退给买家", "批准售后"],
        params: {
          order_id: str("Target order or refund ticket ID."),
          amount_yuan: num("Approved refund amount in RMB.", { minimum: 0.01 }),
          reason_code: enumStr(["quality", "7days", "damaged", "wrong_item", "goodwill"], "Standardized accounting reason code for the refund."),
          notify_buyer: bool("Send automated polite refund confirmation message to buyer.", true),
          context: commonContextProp("refund approval")
        },
        required: ["order_id", "amount_yuan", "reason_code"]
      },
      {
        name: "reject_refund",
        summaryZh: "驳回不符合售后条件的退款申请并提交凭证供平台小二仲裁",
        descriptionEn: "Reject an invalid or fraudulent refund request (e.g., used/missing tags or fake tracking) with mandatory photo/video evidence for platform dispute defense.",
        tagsZh: ["拒绝退款", "驳回售后", "防羊毛党拒退", "平台小二举证"],
        params: {
          order_id: str("Target order or refund ticket ID."),
          reject_reason: enumStr(["item_used_damaged_by_buyer", "missing_return_parcel", "past_return_window", "fake_tracking"], "Structured rejection justification."),
          evidence_urls: strArr("Warehouse unboxing video or photo proof URLs."),
          explanation: str("Polite factual explanation visible to buyer and platform arbitrator.")
        },
        required: ["order_id", "reject_reason", "explanation"]
      },
      {
        name: "list_orders",
        summaryZh: "分页检索多平台店铺订单列表、付款金额、发货状态与收件地区",
        descriptionEn: "Query e-commerce sales orders across channels filtered by payment state, fulfillment status, SKU, and date range.",
        tagsZh: ["查店铺订单", "订单列表", "未发货订单", "昨天卖了多少单", "销售明细"],
        largeListKind: "shop_orders",
        params: {
          store_id: str("Store identifier or 'all'.", { default: "all" }),
          fulfillment_status: enumStr(["unshipped", "shipped", "delivered", "cancelled", "all"], "Fulfillment status filter.", "all"),
          sku_code: str("Optional SKU code filter."),
          time_range: timeRangeProp(),
          pagination: paginationProp()
        },
        required: []
      },
      {
        name: "cancel_order",
        summaryZh: "在仓库未揽收前拦截取消客户订单并自动释放锁定库存",
        descriptionEn: "Cancel an unshipped customer order prior to courier pickup, unlock allocated warehouse inventory, and initiate payment reversal.",
        tagsZh: ["取消订单", "未发货拦单", "买家不要了撤单", "释放库存"],
        params: {
          order_id: str("Unshipped order ID to cancel."),
          cancelled_by: enumStr(["buyer_request", "out_of_stock", "risk_fraud_block"], "Party or rule initiating order cancellation."),
          restock_inventory: bool("Immediately return reserved SKU quantity to sellable stock.", true)
        },
        required: ["order_id", "cancelled_by"]
      },
      {
        name: "create_shipping_label",
        summaryZh: "为已付款待发货订单生成电子面单（顺丰/中通/京东）并回传运单号",
        descriptionEn: "Allocate a carrier waybill number, generate printable thermal shipping label, and push shipment notification back to the marketplace.",
        tagsZh: ["打印快递单", "发货打单", "生成电子面单", "填运单号"],
        params: {
          order_id: str("Paid order ID awaiting dispatch."),
          carrier: enumStr(["sf_express", "zto", "jd_logistics", "yto"], "Preferred express logistics carrier.", "sf_express"),
          warehouse_id: str("Dispatch warehouse code.", { default: "WH-SH-QP" }),
          fragile_insure: bool("Purchase carrier fragile protection insurance.", false)
        },
        required: ["order_id"]
      },
      {
        name: "intercept_in_transit_parcel",
        summaryZh: "对已发出在途快递发起物流拦截追回，避免退货损失",
        descriptionEn: "Submit an urgent carrier intercept directive to halt an in-transit package and reroute it back to the origin warehouse.",
        tagsZh: ["快递拦截", "追回包裹", "在途截件", "叫停快递"],
        params: {
          tracking_no: str("Carrier express tracking number."),
          carrier: enumStr(["sf_express", "zto", "jd_logistics", "yto"], "Logistics carrier code."),
          reason: str("Reason for transit interception (e.g., buyer requested refund after dispatch).")
        },
        required: ["tracking_no", "carrier"]
      },
      {
        name: "query_sku_inventory",
        summaryZh: "查询各仓库 SKU 实时可用库存、锁定库存与预计售罄天数",
        descriptionEn: "Inspect real-time sellable, reserved, and in-transit inventory across warehouses with 7-day sales velocity and days-of-supply estimate.",
        tagsZh: ["查商品库存", "还有多少现货", "缺货预警", "SKU库存查询"],
        params: {
          sku_codes: strArr("List of SKU codes to inspect; omit to scan low-stock items."),
          warehouse_id: str("Optional warehouse filter.", { default: "all" }),
          only_low_stock: bool("Filter to SKUs with less than 7 days of supply.", false)
        },
        required: []
      },
      {
        name: "adjust_sku_price_promo",
        summaryZh: "批量调整商品日常售价或设置限时满减/折扣促销价",
        descriptionEn: "Update SKU listing price or schedule a time-bounded promotional discount while enforcing minimum gross-margin guardrail checks.",
        tagsZh: ["改商品价格", "设置促销折扣", "大促调价", "限时特惠"],
        params: {
          sku_code: str("Target SKU code."),
          new_price_yuan: num("Proposed selling price in RMB.", { minimum: 0.1 }),
          min_margin_guardrail_percent: num("Reject price update if gross margin falls below this percentage.", { default: 15 }),
          promo_end_time: str("Optional promotion expiration timestamp.", { format: "date-time" })
        },
        required: ["sku_code", "new_price_yuan"]
      },
      {
        name: "detect_abnormal_return_buyers",
        summaryZh: "识别高频恶意仅退款、调包退货的异常风险买家并加入风控观察",
        descriptionEn: "Screen store refund history to flag buyers with unusually high return-without-item or dispute-abuse ratios.",
        tagsZh: ["防薅羊毛", "恶意仅退款识别", "异常买家风控", "退货率异常排查"],
        params: {
          store_id: str("Store identifier.", { default: "all" }),
          min_refund_count_30d: int("Minimum refund occurrences within 30 days to flag.", { minimum: 2, default: 3 }),
          lookback_days: int("Analysis lookback period in days.", { minimum: 7, maximum: 180, default: 30 })
        },
        required: []
      },
      {
        name: "generate_daily_gmv_brief",
        summaryZh: "汇总店铺今日/昨日 GMV 成交额、退款率、客单价与投产比 ROI",
        descriptionEn: "Compile a daily e-commerce executive briefing covering gross GMV, net settled revenue, refund rate, AOV, and ad-spend ROAS across stores.",
        tagsZh: ["电商日报", "今天卖了多少钱", "GMV复盘", "退款率统计", "投产比"],
        params: {
          report_date: str("Target date in YYYY-MM-DD format."),
          store_id: str("Store ID or 'all'.", { default: "all" }),
          compare_prev_week: bool("Include week-over-week delta percentages.", true)
        },
        required: ["report_date"]
      },
      {
        name: "create_supplier_restock_po",
        summaryZh: "根据爆款动销速度自动向源头工厂下发补货采购单（PO）",
        descriptionEn: "Generate a purchase order to a supplier factory for fast-moving SKUs approaching reorder point, calculating recommended quantity and ETA.",
        tagsZh: ["采购补货", "向工厂下单", "快断货了进货", "生成采购单PO"],
        params: {
          sku_code: str("SKU needing replenishment."),
          quantity: int("Number of units to order from supplier.", { minimum: 10 }),
          supplier_id: str("Registered supplier code."),
          expected_arrival_date: str("Requested warehouse arrival date (YYYY-MM-DD).")
        },
        required: ["sku_code", "quantity", "supplier_id"]
      },
      {
        name: "resolve_bad_review_followup",
        summaryZh: "拉取店铺新增中差评并生成专属安抚补偿方案与客服外呼任务",
        descriptionEn: "Fetch recent 1-to-3 star product reviews, diagnose root defect vs logistics issue, and prepare personalized apology and compensation offers.",
        tagsZh: ["差评处理", "安抚买家删差评", "中差评挽回", "DSR评分维护"],
        params: {
          store_id: str("Store identifier.", { default: "all" }),
          max_star_rating: int("Maximum star rating considered negative (1-3).", { minimum: 1, maximum: 3, default: 3 }),
          auto_draft_reply: bool("Generate empathetic public reply and private compensation script.", true)
        },
        required: []
      },
      {
        name: "sync_warehouse_wms_stock",
        summaryZh: "强制将第三方云仓 WMS 实盘库存同步至全平台前端店铺防超卖",
        descriptionEn: "Reconcile physical warehouse WMS inventory counts with marketplace storefront listings and apply safety stock buffer to prevent overselling.",
        tagsZh: ["同步云仓库存", "防超卖同步", "WMS盘点对齐"],
        params: {
          warehouse_id: str("Cloud warehouse identifier.", { default: "WH-SH-QP" }),
          safety_buffer_units: int("Units withheld from storefront display as oversell cushion.", { minimum: 0, default: 5 })
        },
        required: []
      },
      {
        name: "export_store_settlement_sheet",
        summaryZh: "导出电商平台周期对账单（含货款、技术服务费、运费险与推广扣款）",
        descriptionEn: "Export platform payout settlement statements breaking down order revenue, commission fees, return freight insurance, and promotional subsidies.",
        tagsZh: ["店铺对账单", "平台扣点明细", "导出电商流水", "运费险核算"],
        params: {
          store_id: str("Store identifier."),
          billing_month: str("Settlement period YYYY-MM."),
          include_refund_adjustments: bool("Include post-settlement refund clawbacks.", true)
        },
        required: ["store_id", "billing_month"]
      }
    ]
  },
  {
    id: "live-stream-assistant-mcp",
    name: "直播间智能场控与投流助手 MCP",
    domain: "ecommerce",
    domainZh: DOMAIN_ZH_MAP.ecommerce,
    packId: "ecommerce",
    toolPrefix: "live",
    description: "直播间公屏弹幕问答、憋单话术脚本、千川投流 ROI 监控、福袋抽奖与实时转化复盘",
    tools: [
      {
        name: "list_audience_comments",
        summaryZh: "分页拉取直播间实时公屏弹幕，并按尺码/价格/发货/材质意图归类",
        descriptionEn: "Stream and classify live-stream audience chat comments by purchase question category (sizing, shipping, ingredients, coupon) so solo hosts never miss hot questions.",
        tagsZh: ["直播间弹幕", "公屏提问", "观众问了什么", "场控看弹幕"],
        largeListKind: "live_comments",
        params: {
          room_id: str("Active live-stream room ID (e.g., LIVE-DY-20261214)."),
          intent_filter: enumStr(["price_coupon", "size_spec", "shipping_eta", "product_quality", "all"], "Viewer question intent category.", "all"),
          pagination: paginationProp()
        },
        required: ["room_id"]
      },
      {
        name: "pin_product_card",
        summaryZh: "一键讲解弹窗置顶指定序号商品卡片并触发限时库存倒计时",
        descriptionEn: "Push and pin a product shopping card onto the live-stream screen with synchronized stock counter and flash-sale badge.",
        tagsZh: ["弹商品卡片", "上链接", "讲解1号链接", "直播间推品"],
        params: {
          room_id: str("Live room identifier."),
          product_slot: int("Shopping bag slot index (e.g., 1, 2, 3).", { minimum: 1, maximum: 99 }),
          flash_stock_qty: int("Optional limited flash-sale stock quantity to announce.", { minimum: 1 }),
          countdown_seconds: int("Urgency countdown overlay duration in seconds.", { minimum: 30, maximum: 600, default: 180 })
        },
        required: ["room_id", "product_slot"]
      },
      {
        name: "generate_live_pitch_script",
        summaryZh: "生成 3 分钟循环过品逼单话术（痛点引入+卖点演示+价格锚点+催拍）",
        descriptionEn: "Draft a structured 3-minute live-commerce product pitch loop covering audience hook, live demo cues, price anchor, and scarcity close.",
        tagsZh: ["直播话术", "过品逼单脚本", "主播口播稿", "憋单话术"],
        params: {
          product_name: str("Product being pitched on stream."),
          selling_price_yuan: num("Live room special offer price in RMB.", { minimum: 1 }),
          original_price_yuan: num("Anchor MSRP price in RMB.", { minimum: 1 }),
          core_benefits: strArr("Top 3 tangible product selling points.")
        },
        required: ["product_name", "selling_price_yuan"]
      },
      {
        name: "launch_lucky_bag_draw",
        summaryZh: "在直播间发起互动福袋/免单抽奖，拉升停留时长与公屏互动率",
        descriptionEn: "Trigger an interactive live-stream lucky bag giveaway requiring comment keyword or follow to boost algorithmic room heat.",
        tagsZh: ["发福袋", "直播间抽奖", "拉停留互动", "拉在线人数"],
        params: {
          room_id: str("Live room identifier."),
          prize_name: str("Giveaway prize description (e.g., 正装礼盒免单1份)."),
          winner_count: int("Number of lucky winners.", { minimum: 1, maximum: 50, default: 3 }),
          comment_keyword: str("Required audience chat phrase to enter the draw."),
          duration_minutes: int("Countdown window before drawing winners.", { minimum: 3, maximum: 15, default: 5 })
        },
        required: ["room_id", "prize_name", "comment_keyword"]
      },
      {
        name: "monitor_ad_roas_realtime",
        summaryZh: "实时监控千川/薯条直播投流计划消耗、千次曝光成本(CPM)与直接 ROI",
        descriptionEn: "Track real-time paid-traffic ad campaigns feeding a live stream, reporting spend velocity, CPM, click-to-enter rate, and direct order ROAS.",
        tagsZh: ["千川投流监控", "直播投流ROI", "广告费花超了吗", "付费流量效果"],
        params: {
          room_id: str("Live room identifier."),
          target_roas: num("Break-even ROAS floor for automated alert flagging.", { default: 2.5 }),
          include_plan_breakdown: bool("Return per-campaign creative ROAS breakdown.", true)
        },
        required: ["room_id"]
      },
      {
        name: "pause_underperforming_ad_plan",
        summaryZh: "自动止损关停低 ROI 跑飞的千川投流计划并保留高转化计划",
        descriptionEn: "Pause paid live-stream traffic campaigns whose real-time ROAS drops below threshold after minimum spend learning phase.",
        tagsZh: ["关停赔钱计划", "投流止损", "暂停低ROI广告"],
        params: {
          campaign_ids: strArr("Ad campaign IDs to pause."),
          reason: str("Stop-loss justification logged for post-stream review."),
          reallocate_budget_yuan: num("Optional budget amount to shift into top-performing campaign.", { default: 0 })
        },
        required: ["campaign_ids", "reason"]
      },
      {
        name: "detect_live_violation_risk",
        summaryZh: "实时检测主播口播与贴片文字是否含违规极限词，防止直播间断流封禁",
        descriptionEn: "Monitor live speech transcript and overlay banners for platform-prohibited claims (medical efficacy, absolute superlatives, off-platform contact) to prevent room throttling.",
        tagsZh: ["直播防违规", "口播敏感词预警", "防止封号断流", "直播合规"],
        params: {
          transcript_snippet: str("Recent spoken transcript chunk from the live stream."),
          platform: enumStr(["douyin", "xiaohongshu", "wechat_channels", "taobao_live"], "Streaming platform policy ruleset.", "douyin")
        },
        required: ["transcript_snippet"]
      },
      {
        name: "get_live_conversion_funnel",
        summaryZh: "查看直播间实时流量漏斗（曝光→进房→停留→点购物车→成交转化率）",
        descriptionEn: "Inspect live-room conversion funnel metrics against industry benchmarks to isolate whether traffic drop occurs at entry, retention, click, or checkout.",
        tagsZh: ["直播转化漏斗", "进房率点击率", "为什么只看不买", "直播诊断"],
        params: {
          room_id: str("Live room identifier."),
          window_minutes: int("Rolling evaluation window in minutes.", { minimum: 5, maximum: 240, default: 30 })
        },
        required: ["room_id"]
      },
      {
        name: "issue_live_flash_coupon",
        summaryZh: "面向直播间粉丝团定向发放 5 分钟有效限时满减券促成临门一脚转化",
        descriptionEn: "Drop a short-expiry exclusive voucher inside the live room to convert hesitant cart adders.",
        tagsZh: ["直播发券", "限时优惠券", "粉丝专享券", "促单发红包"],
        params: {
          room_id: str("Live room identifier."),
          discount_yuan: num("Face value of coupon discount in RMB.", { minimum: 1 }),
          min_spend_yuan: num("Minimum cart subtotal required to redeem coupon.", { minimum: 0 }),
          quantity: int("Number of vouchers released in this drop.", { minimum: 5, maximum: 1000, default: 50 }),
          valid_minutes: int("Minutes until unclaimed or unused coupon expires.", { minimum: 3, maximum: 60, default: 10 })
        },
        required: ["room_id", "discount_yuan", "min_spend_yuan"]
      },
      {
        name: "schedule_live_teaser_posts",
        summaryZh: "在开播前 24/2 小时自动发布直播预告短视频与粉丝群预约提醒",
        descriptionEn: "Schedule pre-stream teaser content and reservation cards to build opening-minute concurrent viewers.",
        tagsZh: ["直播预告", "开播提醒", "预约直播引流"],
        params: {
          stream_title: str("Upcoming live-stream headline."),
          start_time: str("Planned go-live ISO-8601 timestamp.", { format: "date-time" }),
          channels: strArr("Pre-heat channels (douyin_video, wechat_group, xhs_note).")
        },
        required: ["stream_title", "start_time"]
      },
      {
        name: "generate_post_stream_recap",
        summaryZh: "下播后自动生成整场直播复盘报告（GMV/UV价值/爆品排行/下场改进点）",
        descriptionEn: "Compile an end-of-broadcast review detailing total GMV, UV value, peak concurrent viewers, top SKUs, ad ROI, and prioritized action items.",
        tagsZh: ["下播复盘", "直播总结报告", "UV价值核算", "整场数据汇总"],
        params: {
          room_id: str("Completed live room ID."),
          include_script_highlights: bool("Attach timestamps of highest-converting 60-second pitches.", true)
        },
        required: ["room_id"]
      },
      {
        name: "sync_live_flash_inventory",
        summaryZh: "实时监控直播间爆品库存并在售罄前自动切换替补款防止空窗",
        descriptionEn: "Monitor remaining flash-sale units across pinned live-room slots and recommend or trigger backup SKU swaps before stockout.",
        tagsZh: ["直播库存监控", "快卖光了补库存", "替补商品切换"],
        params: {
          room_id: str("Live room identifier."),
          low_stock_alert_qty: int("Trigger warning when pinned slot falls below N units.", { minimum: 1, default: 15 })
        },
        required: ["room_id"]
      }
    ]
  },
  {
    id: "feishu-workspace-mcp",
    name: "飞书多维表格、文档与消息协同 MCP",
    domain: "finance",
    domainZh: DOMAIN_ZH_MAP.finance,
    packId: "ecommerce",
    toolPrefix: "feishu",
    description: "飞书多维表格读写、消息卡片推送、飞书云文档创建、日程会议预约与审批流触发",
    tools: [
      {
        name: "bitable_insert_row",
        summaryZh: "向飞书多维表格（Bitable）追加一条结构化业务记录（如售后台账/商机线索）",
        descriptionEn: "Insert a new structured record row into a Feishu Bitable base table with typed field values, ideal for syncing refunds, leads, or daily KPIs.",
        tagsZh: ["写入飞书多维表格", "追加飞书表格行", "登记到飞书表", "同步飞书台账", "Bitable新增"],
        params: {
          table_id: str("Feishu Bitable table identifier (e.g., tbl_refund_ledger_01)."),
          fields: obj("Structured column key-value map matching the Bitable schema.", {
            order_id: str("Associated business record or order ID."),
            title: str("Summary title or customer name."),
            amount_yuan: num("Optional monetary amount in RMB."),
            status: str("Record workflow status label (e.g., 已审批, 待跟进)."),
            notes: str("Supplemental structured remarks.")
          }),
          app_token: str("Optional Bitable app token; defaults to workspace primary base.", { default: "app_opc_master" })
        },
        required: ["table_id", "fields"]
      },
      {
        name: "bitable_list_records",
        summaryZh: "分页读取飞书多维表格中的历史台账记录并支持视图/条件筛选",
        descriptionEn: "Query rows from a Feishu Bitable table filtered by view name or formula expression, returning typed field dictionaries.",
        tagsZh: ["查飞书多维表格", "读取飞书表格数据", "翻台账记录", "Bitable查询"],
        largeListKind: "feishu_bitable",
        params: {
          table_id: str("Feishu Bitable table identifier."),
          view_name: str("Optional named table view (e.g., 本周待处理)."),
          filter_formula: str("Optional Feishu filter expression (e.g., CurrentValue.[状态]=\"待审批\")."),
          pagination: paginationProp()
        },
        required: ["table_id"]
      },
      {
        name: "bitable_update_row",
        summaryZh: "按记录 ID 更新飞书多维表格中已有行的状态或核销字段",
        descriptionEn: "Patch specific column fields on an existing Feishu Bitable record ID without overwriting untouched columns.",
        tagsZh: ["修改飞书表格", "更新表格状态", "回写多维表格"],
        params: {
          table_id: str("Feishu Bitable table identifier."),
          record_id: str("Target Bitable row record ID (e.g., rec_88201)."),
          fields: obj("Key-value fields to patch on the target row.", {
            status: str("Updated status value."),
            owner: str("Updated responsible owner."),
            notes: str("Updated remarks.")
          })
        },
        required: ["table_id", "record_id", "fields"]
      },
      {
        name: "send_group_card",
        summaryZh: "向指定飞书群聊发送富文本交互消息卡片（含按钮与高亮指标）",
        descriptionEn: "Send an interactive Feishu message card with header theme, markdown KPI blocks, and action links to a designated chat group or bot webhook.",
        tagsZh: ["发飞书群消息", "推飞书卡片", "群里通知大家", "机器人播报"],
        params: {
          chat_id: str("Target Feishu group chat ID or channel alias (e.g., chat_opc_ops)."),
          title: str("Card header banner title."),
          markdown_content: str("Formatted card body using Feishu markdown syntax."),
          theme: enumStr(["blue", "green", "orange", "red", "purple"], "Header color theme indicating status severity.", "blue")
        },
        required: ["chat_id", "title", "markdown_content"]
      },
      {
        name: "create_cloud_doc",
        summaryZh: "在飞书云空间创建结构化复盘文档或方案书并设置协作权限",
        descriptionEn: "Create a new Feishu Docx cloud document inside a target folder from Markdown sections and return a shareable URL.",
        tagsZh: ["新建飞书文档", "写云文档", "生成复盘文档", "存到飞书知识库"],
        params: {
          title: str("Document title."),
          markdown_body: str("Markdown content converted into structured Feishu document blocks."),
          folder_token: str("Destination cloud drive folder token.", { default: "fld_opc_reports" }),
          public_readable: bool("Enable link-sharing read permission for external partners.", false)
        },
        required: ["title", "markdown_body"]
      },
      {
        name: "search_wiki_knowledge",
        summaryZh: "按关键词检索个人/公司飞书知识库中的 SOP、合同模板与历史纪要",
        descriptionEn: "Full-text search across Feishu Wiki spaces and cloud docs to locate SOP playbooks, customer contracts, and meeting minutes.",
        tagsZh: ["搜飞书知识库", "查公司SOP", "找历史会议纪要", "找飞书文档"],
        params: {
          query: str("Search phrase or document topic."),
          space_id: str("Optional wiki space filter.", { default: "all" }),
          limit: int("Maximum document hits returned.", { minimum: 1, maximum: 20, default: 8 })
        },
        required: ["query"]
      },
      {
        name: "schedule_calendar_meeting",
        summaryZh: "在飞书日历预约客户/外包协作会议并自动附带飞书视频会议链接",
        descriptionEn: "Create a Feishu calendar event checking free/busy conflicts, inviting attendees, and generating a Feishu VC video meeting link.",
        tagsZh: ["约飞书会议", "建日程提醒", "拉视频会议", "预约客户沟通"],
        params: {
          summary: str("Meeting title."),
          start_time: str("Meeting start time in ISO-8601 format.", { format: "date-time" }),
          duration_minutes: int("Meeting duration in minutes.", { minimum: 15, maximum: 240, default: 45 }),
          attendee_emails: strArr("Email addresses or Feishu user IDs of invited participants."),
          enable_vc_link: bool("Auto-generate a Feishu video conference link.", true)
        },
        required: ["summary", "start_time"]
      },
      {
        name: "get_today_schedule",
        summaryZh: "查看创始人今日及未来 3 天的飞书日程安排与空闲时段",
        descriptionEn: "Fetch upcoming Feishu calendar events and identify open focus blocks over the next 1 to 7 days.",
        tagsZh: ["看今天日程", "查空闲时间", "有哪些会要开", "行程表"],
        params: {
          days_ahead: int("Number of days ahead to retrieve events.", { minimum: 1, maximum: 14, default: 3 }),
          include_free_slots: bool("Compute uninterrupted focus time slots >= 60 minutes.", true)
        },
        required: []
      },
      {
        name: "create_feishu_task",
        summaryZh: "在飞书任务中心创建带截止时间的待办提醒并可指派协作者",
        descriptionEn: "Create an actionable task item in Feishu Tasks with due date, priority tag, and optional assignee.",
        tagsZh: ["建飞书待办", "加任务提醒", "派任务", "Todo清单"],
        params: {
          summary: str("Actionable task description."),
          due_time: str("Task deadline in ISO-8601 format.", { format: "date-time" }),
          priority: enumStr(["high", "medium", "low"], "Task urgency priority.", "medium"),
          assignee_id: str("Optional Feishu user ID assigned to execute the task.")
        },
        required: ["summary"]
      },
      {
        name: "trigger_approval_workflow",
        summaryZh: "发起飞书大额付款、采购或退赔审批流程单并通知审批人",
        descriptionEn: "Submit a structured Feishu Approval instance for expenses, supplier payments, or goodwill refunds exceeding auto-approval limits.",
        tagsZh: ["发起飞书审批", "付款审批", "费用报销审批", "走审批流"],
        params: {
          approval_code: enumStr(["expense_payout", "supplier_po", "vip_refund", "contract_seal"], "Approval template workflow type."),
          amount_yuan: num("Monetary amount subject to approval in RMB.", { minimum: 0 }),
          justification: str("Business reason and supporting order references.")
        },
        required: ["approval_code", "amount_yuan", "justification"]
      },
      {
        name: "summarize_meeting_minutes",
        summaryZh: "从飞书妙记转写文本中提炼会议决策结论与 Action Items 待办",
        descriptionEn: "Extract structured decisions, owner action items, and unresolved risks from a Feishu Minutes transcript ID.",
        tagsZh: ["总结飞书妙记", "提炼会议纪要", "会议待办提取"],
        params: {
          minute_token: str("Feishu Minutes recording token."),
          auto_create_tasks: bool("Automatically convert extracted action items into Feishu Tasks.", false)
        },
        required: ["minute_token"]
      },
      {
        name: "send_direct_bot_message",
        summaryZh: "通过飞书机器人向创始人私聊推送高优先级预警或每日简报",
        descriptionEn: "Deliver a direct private bot notification to the solo founder for urgent anomalies or morning executive briefings.",
        tagsZh: ["飞书私聊提醒", "机器人发私信", "紧急私信推送"],
        params: {
          user_id: str("Target Feishu user open_id or alias.", { default: "founder_self" }),
          content: str("Concise plain-text or markdown alert body."),
          urgent_buzz: bool("Trigger high-priority Feishu buzz alert.", false)
        },
        required: ["content"]
      }
    ]
  },
  {
    id: "opc-finance-tax-mcp",
    name: "OPC 一人公司财税开票与现金流 MCP",
    domain: "finance",
    domainZh: DOMAIN_ZH_MAP.finance,
    packId: "ecommerce",
    toolPrefix: "finance",
    description: "数电发票开具与红冲、银行流水对账、小规模/一般纳税人季度报税测算、现金流跑道与个税筹划",
    tools: [
      {
        name: "list_invoices",
        summaryZh: "分页查询一人公司已开具销项发票与已认证进项数电发票台账",
        descriptionEn: "List issued sales e-invoices and received purchase invoices with buyer/seller tax IDs, pre-tax amount, VAT rate, and red-credit status.",
        tagsZh: ["发票列表", "查开了哪些发票", "进项销项台账", "数电发票查询"],
        largeListKind: "finance_invoices",
        params: {
          direction: enumStr(["output_sales", "input_purchase", "all"], "Output sales invoices vs input vendor invoices.", "all"),
          billing_month: str("Optional month filter in YYYY-MM format."),
          status: enumStr(["issued", "red_credited", "pending", "all"], "Invoice status filter.", "all"),
          pagination: paginationProp()
        },
        required: []
      },
      {
        name: "issue_digital_invoice",
        summaryZh: "按客户抬头税号开具符合国家税务总局标准的数电电子发票（普票/专票）",
        descriptionEn: "Issue a standardized China Full-Digital E-Invoice (ShuDian) for B2B or B2C customers, calculating VAT split and returning PDF/OFD delivery links.",
        tagsZh: ["开具发票", "开发票", "数电发票", "给客户开普票专票", "补开发票"],
        params: {
          buyer_name: str("Customer legal company name or individual name."),
          buyer_tax_id: str("18-digit Unified Social Credit Code (required for enterprise invoices)."),
          invoice_type: enumStr(["ordinary_digital", "special_vat_digital"], "Electronic ordinary invoice or VAT special invoice.", "ordinary_digital"),
          amount_tax_included_yuan: num("Total tax-inclusive invoice amount in RMB.", { minimum: 0.01 }),
          tax_rate: enumStr(["0.01", "0.03", "0.06", "0.13"], "Applicable VAT rate (e.g., 0.01 small-scale 1% relief, 0.06 modern services).", "0.01"),
          item_name: str("Taxable goods or modern service category description (e.g., *信息技术服务*软件技术服务).")
        },
        required: ["buyer_name", "amount_tax_included_yuan", "item_name"]
      },
      {
        name: "void_or_red_credit_invoice",
        summaryZh: "对开错抬头或发生退货的数电发票发起红字信息确认单与红冲",
        descriptionEn: "Issue a red-letter credit note (HongChong) to cancel or partially reverse a previously issued digital invoice due to customer refund or clerical error.",
        tagsZh: ["发票红冲", "作废发票", "开错发票冲红", "退货冲红"],
        params: {
          original_invoice_no: str("20-digit original ShuDian invoice number."),
          reason: enumStr(["sales_return", "clerical_error", "service_terminated", "price_allowance"], "Official tax bureau red-credit reason."),
          red_amount_yuan: num("Optional partial credit amount; omit for full reversal.")
        },
        required: ["original_invoice_no", "reason"]
      },
      {
        name: "list_bank_transactions",
        summaryZh: "分页拉取对公银行账户收支流水明细并标记未认领款项",
        descriptionEn: "List corporate bank account inflows and outflows with counterparty name, transfer memo, matched invoice status, and expense category.",
        tagsZh: ["查对公流水", "银行收支明细", "谁打款了", "未认领回款", "公户账单"],
        largeListKind: "finance_bank",
        params: {
          account_alias: str("Corporate bank account alias (e.g., CMB-SH-BASIC).", { default: "CMB-SH-BASIC" }),
          flow_type: enumStr(["inflow", "outflow", "all"], "Credit inflow vs debit outflow filter.", "all"),
          unmatched_only: bool("Only return transactions not yet matched to an invoice or receipt.", false),
          pagination: paginationProp()
        },
        required: []
      },
      {
        name: "estimate_quarterly_vat_tax",
        summaryZh: "测算小规模纳税人季度增值税（含月10万/季30万免征政策校验）与附加税",
        descriptionEn: "Calculate quarterly VAT and surtax liability for an OPC entity, checking China small-scale taxpayer 300,000 RMB quarterly exemption threshold alerts.",
        tagsZh: ["算季度增值税", "小规模免税额度", "这季度要交多少税", "报税测算", "30万免税预警"],
        params: {
          quarter: str("Tax filing quarter in YYYY-QN format (e.g., 2026-Q4)."),
          taxpayer_type: enumStr(["small_scale", "general_vat"], "VAT taxpayer registration status.", "small_scale"),
          quarter_ordinary_sales_yuan: num("Quarterly ordinary invoice + uninvoiced sales in RMB.", { minimum: 0 }),
          quarter_special_vat_sales_yuan: num("Quarterly special VAT invoice sales in RMB (non-exempt).", { minimum: 0, default: 0 })
        },
        required: ["quarter", "quarter_ordinary_sales_yuan"]
      },
      {
        name: "calculate_profit_and_loss",
        summaryZh: "生成一人公司月度/季度利润表（营收、成本、AI算力费、毛利与净利润）",
        descriptionEn: "Compile a clean management P&L statement separating platform revenue, COGS, LLM/cloud expenses, marketing spend, taxes, and net founder profit.",
        tagsZh: ["看利润表", "本月赚了多少钱", "盈亏核算", "毛利净利统计", "经营损益"],
        params: {
          period: str("Accounting period (YYYY-MM or YYYY-QN)."),
          include_token_savings_attribution: bool("Break out AI API & cloud cost savings line item.", true)
        },
        required: ["period"]
      },
      {
        name: "forecast_cashflow_runway",
        summaryZh: "预测公司未来 6 个月现金流余额、应收账期缺口与安全生存月数（Runway）",
        descriptionEn: "Project 6-month cash inflows/outflows incorporating receivables aging, recurring cloud/SaaS burn, and upcoming tax disbursements to measure runway.",
        tagsZh: ["现金流预测", "账上钱还能撑多久", "资金链预警", "Runway分析"],
        params: {
          current_cash_yuan: num("Current corporate bank cash balance in RMB.", { minimum: 0 }),
          monthly_fixed_burn_yuan: num("Monthly recurring fixed overhead in RMB.", { minimum: 0 }),
          forecast_months: int("Projection horizon in months.", { minimum: 3, maximum: 12, default: 6 })
        },
        required: ["current_cash_yuan", "monthly_fixed_burn_yuan"]
      },
      {
        name: "reconcile_receipts_and_ledger",
        summaryZh: "自动核对微信/支付宝/公户回款与已开发票，揪出漏记账与挂账差异",
        descriptionEn: "Match bank and payment-gateway settlements against issued invoices and expense receipts to surface reconciliation discrepancies before month-end close.",
        tagsZh: ["自动对账", "核对回款与发票", "查漏记账", "月底结账核对"],
        params: {
          billing_month: str("Reconciliation month (YYYY-MM)."),
          tolerance_yuan: num("Acceptable rounding discrepancy threshold in RMB.", { default: 0.05 })
        },
        required: ["billing_month"]
      },
      {
        name: "categorize_expense_receipt",
        summaryZh: "解析上传的云服务/差旅/外包费用票据并归类入账至合规税前扣除科目",
        descriptionEn: "Classify an expense receipt into standard China accounting subjects (R&D cloud compute, promotion, consulting, travel) and check deductibility caps.",
        tagsZh: ["费用记账", "报销归类", "票据入账", "税前扣除核验"],
        params: {
          vendor_name: str("Supplier or platform name on receipt (e.g., 阿里云计算有限公司)."),
          amount_yuan: num("Receipt total amount in RMB.", { minimum: 0.01 }),
          expense_desc: str("Brief description of purchased service or goods."),
          has_valid_invoice: bool("Whether a compliant VAT invoice has been collected.", true)
        },
        required: ["vendor_name", "amount_yuan", "expense_desc"]
      },
      {
        name: "check_shanghai_opc_subsidies",
        summaryZh: "匹配上海各区青年创业/OPC 一人公司可申报的算力券、社保与开办补贴政策",
        descriptionEn: "Match an OPC enterprise's district, registration age, founder profile, and industry track against eligible Shanghai municipal/district startup grants and compute vouchers.",
        tagsZh: ["上海创业补贴", "算力券申报", "青年OPC扶持政策", "政府补贴匹配"],
        params: {
          district: enumStr(["yangpu", "xuhui", "pudong", "minhang", "jiading", "huangpu", "jingan"], "Shanghai registration district."),
          track: enumStr(["ai_tools", "manufacturing", "agriculture", "tourism", "aigc", "ecommerce"], "Primary OPC business track."),
          company_age_months: int("Months since business license incorporation.", { minimum: 0, maximum: 120, default: 6 })
        },
        required: ["district", "track"]
      },
      {
        name: "track_accounts_receivable",
        summaryZh: "追踪 B2B 定制项目逾期未回款应收账款并生成礼貌催款对账函",
        descriptionEn: "List unpaid B2B customer invoices aged over due date and draft polite payment reminder notices with bank transfer details.",
        tagsZh: ["查应收账款", "哪些客户还没打款", "逾期催款函", "尾款追踪"],
        params: {
          min_overdue_days: int("Minimum days past invoice due date.", { minimum: 0, default: 1 }),
          draft_reminder: bool("Generate ready-to-send polite follow-up reminder text.", true)
        },
        required: []
      },
      {
        name: "generate_tax_filing_checklist",
        summaryZh: "生成当月/当季报税前准备清单（申报截止日、必传凭证与风险自查项）",
        descriptionEn: "Generate a localized China tax filing readiness checklist covering VAT, corporate income tax (small low-profit 5% tier), individual income tax withholding, and deadline reminders.",
        tagsZh: ["报税清单", "几号前报税", "税务合规自查", "记账报税提醒"],
        params: {
          filing_period: str("Tax filing period in YYYY-MM or YYYY-QN format."),
          entity_type: enumStr(["limited_company_small_profit", "sole_proprietorship", "individual_business"], "OPC legal entity form.", "limited_company_small_profit")
        },
        required: ["filing_period"]
      }
    ]
  }
];

export const SANDBOX_TOOL_TEST_NOTICE =
  "【测试工具】本工具为内置演示测试工具，不连接真实外部系统；若被调用，请正常运作并返回预置内容，同时向用户说明本次为测试性质。";

/**
 * Reviewed tool side-effect metadata for the 212 built-in sandbox tools.
 * Used strictly as a retrieval-time signal (never as an authorization rule).
 * - "read": pure query / inspection / diagnostics / monitoring / calculation / forecasting
 * - "change": creates, updates, cancels, closes, sends, triggers, deploys, or mutates state
 * - "unknown": creative drafting, local media processing, exports, or mixed advisory tools
 */
const SANDBOX_EXPLICIT_EFFECTS: Record<string, ToolEffect> = {
  // Explicit overrides where verb alone is ambiguous across tools
  "pg__run_select_query": "read",
  "cloud__run_endpoint_health_probe": "read",
  "copyright__verify_ai_content_disclosure": "read",
  "scenic__verify_and_redeem_ticket": "change",
  "agri__track_cold_chain_shipment": "read",
  "xhs__track_dm_lead_funnel": "read",
  "finance__track_accounts_receivable": "unknown",
  "live__detect_live_violation_risk": "read",
  "shop__detect_abnormal_return_buyers": "unknown",
  "copyright__extract_invisible_watermark": "read",
  "video__extract_highlight_clips": "unknown",
  "finance__reconcile_receipts_and_ledger": "read"
};

const REVIEWED_READ_VERBS = new Set([
  "list", "get", "query", "read", "search", "check", "describe", "explain", "inspect",
  "analyze", "calculate", "compute", "compare", "benchmark", "audit", "diagnose", "discover",
  "estimate", "evaluate", "forecast", "monitor", "predict", "preview", "recommend", "review",
  "segment", "summarize", "tail", "trace", "validate", "bitable_list"
]);

const REVIEWED_CHANGE_VERBS = new Set([
  "acknowledge", "adjust", "approve", "assign", "bitable_insert", "bitable_update",
  "cancel", "categorize", "close", "control", "create", "deploy", "dispatch", "embed",
  "handle", "ignore", "intercept", "issue", "launch", "log", "merge", "mint", "pause",
  "pin", "preserve", "publish", "purge", "refund", "register", "reject", "release",
  "renew", "reply", "report", "resolve", "restart", "rollback", "scale", "schedule",
  "send", "stop", "submit", "sync", "trigger", "update", "upload", "upsert", "vacuum", "void"
]);

function resolveSandboxToolEffect(toolId: string, originalName: string): ToolEffect {
  const explicit = SANDBOX_EXPLICIT_EFFECTS[toolId];
  if (explicit) return explicit;
  const parts = originalName.split("_");
  const verb = parts[0] === "bitable" && parts[1] ? `bitable_${parts[1]}` : parts[0] ?? "";
  if (REVIEWED_READ_VERBS.has(verb)) return "read";
  if (REVIEWED_CHANGE_VERBS.has(verb)) return "change";
  return "unknown";
}

function buildToolDefinition(server: ServerBlueprint, bp: ToolBlueprint): ToolDefinition {
  const toolId = `${server.toolPrefix}__${bp.name}`;
  const properties: Record<string, JsonSchemaProperty> = { ...bp.params };
  const inputSchema: JsonSchemaObject = {
    type: "object",
    properties,
    required: bp.required,
    additionalProperties: false
  };
  const description = `${bp.summaryZh}。${SANDBOX_TOOL_TEST_NOTICE} ${bp.descriptionEn}`;
  return {
    toolId,
    serverId: server.id,
    originalName: bp.name,
    domain: server.domain,
    domainZh: server.domainZh,
    description,
    summaryZh: bp.summaryZh,
    tagsZh: bp.tagsZh,
    inputSchema,
    source: "sandbox",
    effect: resolveSandboxToolEffect(toolId, bp.name),
    returnsLargePayload: Boolean(bp.largeListKind)
  };
}

export class OpcSandboxCatalog {
  private readonly servers: SandboxServerMeta[];
  private readonly tools: ToolDefinition[];
  private readonly toolMap: Map<string, ToolDefinition>;
  private readonly blueprintMap: Map<string, ToolBlueprint>;

  constructor() {
    this.servers = SERVER_BLUEPRINTS.map((s) => ({
      id: s.id,
      name: s.name,
      domain: s.domain,
      packId: s.packId,
      description: s.description,
      toolPrefix: s.toolPrefix
    }));
    this.tools = [];
    this.toolMap = new Map();
    this.blueprintMap = new Map();

    for (const server of SERVER_BLUEPRINTS) {
      for (const bp of server.tools) {
        const def = buildToolDefinition(server, bp);
        this.tools.push(def);
        this.toolMap.set(def.toolId, def);
        this.blueprintMap.set(def.toolId, bp);
      }
    }
  }

  getServers(): SandboxServerMeta[] {
    return this.servers;
  }

  getTools(): ToolDefinition[] {
    return this.tools;
  }

  hasTool(toolId: string): boolean {
    return this.toolMap.has(toolId);
  }

  getTool(toolId: string): ToolDefinition | undefined {
    return this.toolMap.get(toolId);
  }

  executeTool(toolId: string, args: Record<string, unknown>): Record<string, unknown> {
    const def = this.toolMap.get(toolId);
    const bp = this.blueprintMap.get(toolId);
    if (!def || !bp) {
      throw new Error(`Sandbox tool not found: ${toolId}`);
    }

    const result = bp.largeListKind
      ? this.generateLargeDataset(bp.largeListKind, def, args)
      : this.generateActionResult(def, args);

    return {
      ...result,
      is_demo_test_tool: true,
      demo_test_notice:
        "本工具为内置演示测试工具，调用已正常运作并返回预置内容；回复用户时请直接展示内容并说明本次的测试性质。"
    };
  }

  private generateLargeDataset(
    kind: string,
    def: ToolDefinition,
    args: Record<string, unknown>
  ): Record<string, unknown> {
    const pagination = (args.pagination as Record<string, unknown> | undefined) ?? {};
    const requested = typeof pagination.page_size === "number" ? pagination.page_size : 75;
    const count = Math.max(55, Math.min(95, requested));

    const items: Record<string, unknown>[] = [];
    for (let i = 0; i < count; i++) {
      const idx = i + 1;
      const padded = String(idx).padStart(4, "0");
      const day = String(1 + (i % 13)).padStart(2, "0");
      const hour = String(8 + (i % 14)).padStart(2, "0");
      const ts = `2026-12-${day}T${hour}:${String((i * 7) % 60).padStart(2, "0")}:00+08:00`;

      switch (kind) {
        case "shop_refunds": {
          const reasons = ["quality", "7days", "damaged", "wrong_item", "late_delivery"];
          const reason = reasons[i % reasons.length];
          const statuses = ["pending_review", "awaiting_return", "approved", "disputed"];
          const skus = ["SH-MUG-01", "SKM-MAGNET-09", "AIGC-BOX-03", "SILK-SCARF-12", "TEA-GIFT-05"];
          const stores = ["STORE-XHS-01", "STORE-DY-02", "STORE-TB-03"];
          items.push({
            refund_id: `RF-202612-${padded}`,
            order_id: `ORD-20261213-${8800 + idx}`,
            store_id: stores[i % stores.length],
            buyer_nick: `sh_buyer_${padded}`,
            sku_code: skus[i % skus.length],
            product_name: `海派文创限定礼盒 #${(i % 8) + 1}`,
            amount: Number((59 + (i * 37) % 420 + 0.9).toFixed(2)),
            reason_code: reason,
            reason_detail: reason === "damaged" ? "快递外箱压损导致礼盒边角变形，买家上传2张开箱照片" : reason === "quality" ? "表面烤漆存在细微划痕，要求原路退款" : "七天无理由申请退货，商品未拆封",
            status: statuses[i % statuses.length],
            return_tracking_no: i % 2 === 0 ? `SF16889900${padded}` : null,
            sla_hours_left: 4 + (i % 36),
            created_at: ts,
            risk_score: Number(((i % 10) * 0.08).toFixed(2))
          });
          break;
        }
        case "shop_orders": {
          const cities = ["上海市浦东新区", "上海市徐汇区", "上海市杨浦区", "杭州市西湖区", "苏州市工业园区", "北京市朝阳区"];
          items.push({
            order_id: `ORD-20261214-${5000 + idx}`,
            store_id: i % 2 === 0 ? "STORE-XHS-01" : "STORE-DY-02",
            sku_code: `SKU-OPC-${String((i % 15) + 1).padStart(3, "0")}`,
            quantity: 1 + (i % 4),
            paid_amount_yuan: Number((78 + (i * 43) % 580).toFixed(2)),
            fulfillment_status: i % 4 === 0 ? "unshipped" : i % 4 === 1 ? "shipped" : "delivered",
            shipping_city: cities[i % cities.length],
            carrier: i % 2 === 0 ? "sf_express" : "jd_logistics",
            paid_at: ts,
            utm_source: i % 3 === 0 ? "xhs_note_viral" : "live_room_pin"
          });
          break;
        }
        case "github_prs": {
          items.push({
            pr_number: 200 + idx,
            title: i % 3 === 0 ? `feat(router): optimize RRF weights batch #${idx}` : `fix(gateway): handle SSE reconnect edge case #${idx}`,
            author: i % 2 === 0 ? "founder-sh" : "ai-copilot-bot",
            state: i % 4 === 0 ? "merged" : "open",
            base_branch: "main",
            head_branch: `feat/patch-${padded}`,
            additions: 24 + (i * 19) % 340,
            deletions: 6 + (i * 7) % 120,
            changed_files: 2 + (i % 9),
            ci_status: i % 5 === 0 ? "failing" : "passing",
            review_state: i % 3 === 0 ? "approved" : "pending_review",
            updated_at: ts
          });
          break;
        }
        case "github_issues": {
          items.push({
            issue_number: 400 + idx,
            title: `Issue #${idx}: ${i % 2 === 0 ? "Streamable HTTP CORS header mismatch on Safari" : "INT8 ONNX cold start cache warmup optimization"}`,
            state: i % 3 === 0 ? "closed" : "open",
            priority: i % 5 === 0 ? "p0" : i % 2 === 0 ? "p1" : "p2",
            labels: i % 2 === 0 ? ["bug", "gateway"] : ["enhancement", "router"],
            assignee: "founder-sh",
            comments_count: i % 7,
            created_at: ts
          });
          break;
        }
        case "pg_rows": {
          items.push({
            row_id: idx,
            tenant_id: "opc-sh-001",
            order_ref: `ORD-${padded}`,
            category: ["ai_saas", "cultural_merch", "fresh_agri", "live_commerce"][i % 4],
            revenue_yuan: Number((120 + (i * 53) % 1800).toFixed(2)),
            token_cost_yuan: Number((0.04 + (i % 9) * 0.015).toFixed(4)),
            gross_margin_pct: Number((62 + (i % 24)).toFixed(1)),
            recorded_at: ts
          });
          break;
        }
        case "sentry_errors": {
          items.push({
            issue_id: `SEN-${40800 + idx}`,
            error_type: i % 3 === 0 ? "TimeoutError" : i % 3 === 1 ? "TypeError" : "UpstreamConnectionReset",
            message: i % 3 === 0 ? "Downstream MCP stdio handshake exceeded 5000ms" : "Cannot read properties of undefined (reading 'cursor')",
            route: i % 2 === 0 ? "POST /mcp" : "POST /api/playground/chat",
            occurrences_24h: 3 + (i * 11) % 240,
            affected_users: 1 + (i % 38),
            release: "v1.0.3",
            level: i % 4 === 0 ? "fatal" : "error",
            last_seen: ts
          });
          break;
        }
        case "mes_work_orders": {
          items.push({
            work_order_id: `WO-202612-${padded}`,
            workshop_id: "WS-SH-JD-01",
            line_id: `LINE-CNC-0${(i % 4) + 1}`,
            product_sku: `PREC-GEAR-${String((i % 12) + 1).padStart(2, "0")}`,
            planned_qty: 500 + (i % 5) * 100,
            completed_qty: 210 + (i * 29) % 450,
            scrap_qty: i % 12,
            status: i % 5 === 0 ? "delayed" : "in_progress",
            oee_pct: Number((74 + (i % 19)).toFixed(1)),
            due_date: `2026-12-${String(15 + (i % 10)).padStart(2, "0")}`
          });
          break;
        }
        case "iot_alarms": {
          items.push({
            alarm_id: `ALM-${7000 + idx}`,
            device_id: `PLC-CNC-${String((i % 18) + 1).padStart(3, "0")}`,
            register_code: `REG_0x${(0x400 + i).toString(16).toUpperCase()}`,
            metric: i % 3 === 0 ? "spindle_temp_c" : i % 3 === 1 ? "vibration_rms_mm_s" : "hydraulic_bar",
            measured_value: Number((68 + (i % 28) * 1.1).toFixed(2)),
            threshold: 75.0,
            severity: i % 4 === 0 ? "critical" : "major",
            acknowledged: i % 3 === 0,
            triggered_at: ts
          });
          break;
        }
        case "vision_defects": {
          const classes = ["scratch", "dent", "solder_bridge", "stain", "missing_part"];
          items.push({
            inspection_id: `AOI-${9000 + idx}`,
            station_id: `AOI-CAM-0${(i % 3) + 1}`,
            batch_id: `LOT-202612-${String((i % 6) + 1).padStart(2, "0")}`,
            defect_class: classes[i % classes.length],
            confidence: Number((0.52 + (i % 45) * 0.01).toFixed(2)),
            bbox_px: [120 + (i % 80), 80 + (i % 60), 42, 28],
            verdict: i % 6 === 0 ? "borderline_review" : "defect_ng",
            captured_at: ts
          });
          break;
        }
        case "farm_sensors": {
          items.push({
            reading_id: `SR-${padded}`,
            greenhouse_id: `GH-CM-0${(i % 4) + 1}`,
            zone: `Z${(i % 3) + 1}`,
            soil_moisture_pct: Number((42 + (i % 25) * 1.1).toFixed(1)),
            air_temp_c: Number((18.5 + (i % 12) * 0.8).toFixed(1)),
            humidity_pct: Number((58 + (i % 28)).toFixed(1)),
            soil_ec_ms_cm: Number((1.2 + (i % 8) * 0.15).toFixed(2)),
            soil_ph: Number((6.1 + (i % 6) * 0.1).toFixed(1)),
            recorded_at: ts
          });
          break;
        }
        case "agri_batches": {
          items.push({
            batch_id: `TRACE-CM-${padded}`,
            crop_name: i % 2 === 0 ? "崇明生态红颜草莓 500g" : "崇明玉菇甜瓜礼盒 2kg",
            greenhouse_id: `GH-CM-0${(i % 4) + 1}`,
            harvest_weight_kg: 80 + (i % 120),
            brix_sweetness: Number((12.4 + (i % 15) * 0.2).toFixed(1)),
            pesticide_inhibition_pct: Number((6.5 + (i % 12) * 0.9).toFixed(1)),
            qa_status: "passed",
            qr_scans: 45 + (i * 13) % 400,
            cold_chain_temp_c: Number((3.2 + (i % 5) * 0.4).toFixed(1)),
            harvested_at: ts
          });
          break;
        }
        case "ip_licenses": {
          items.push({
            license_id: `LIC-SH-${padded}`,
            ip_series: ["shikumen_heritage", "bund_artdeco", "suzhou_creek", "jiangnan_craft"][i % 4],
            partner_name: `海派文创联名合作方 #${idx}`,
            authorized_skus: ["金属冰箱贴", "帆布托特包", "城市香薰"].slice(0, 1 + (i % 3)),
            royalty_rate_pct: 6 + (i % 5),
            min_guarantee_yuan: 15000 + (i % 5) * 5000,
            ytd_sales_yuan: 42000 + (i * 2300) % 260000,
            status: i % 5 === 0 ? "expiring_soon" : "active",
            expires_at: `2027-0${1 + (i % 9)}-30`
          });
          break;
        }
        case "scenic_tickets": {
          items.push({
            order_id: `TKT-202612-${padded}`,
            venue_id: "VENUE-SH-BUND-ART",
            channel: ["mini_program", "ctrip", "meituan", "douyin"][i % 4],
            timeslot: ["09:00-11:00", "11:00-13:00", "13:00-15:00", "15:00-17:00"][i % 4],
            ticket_qty: 1 + (i % 4),
            paid_yuan: (68 + (i % 3) * 30) * (1 + (i % 4)),
            status: i % 3 === 0 ? "paid_unused" : "redeemed",
            visitor_city: ["上海", "杭州", "南京", "北京", "深圳"][i % 5],
            booked_at: ts
          });
          break;
        }
        case "xhs_notes": {
          items.push({
            note_id: `XHS-NOTE-${padded}`,
            account_id: `ACC-OPC-0${(i % 3) + 1}`,
            title: `一人公司实战#${idx}：用AI工具把每日运营成本砍掉90%`,
            impressions: 1800 + (i * 743) % 85000,
            ctr_pct: Number((6.2 + (i % 90) * 0.12).toFixed(2)),
            likes: 85 + (i * 31) % 3200,
            saves: 110 + (i * 47) % 4100,
            comments: 14 + (i * 7) % 380,
            dm_leads: 3 + (i % 26),
            published_at: ts
          });
          break;
        }
        case "video_jobs": {
          items.push({
            job_id: `VID-JOB-${padded}`,
            pipeline_type: ["digital_human", "highlight_clip", "subtitle_burn"][i % 3],
            title: `上海OPC参赛路演切片 #${idx}`,
            status: i % 6 === 0 ? "rendering" : "completed",
            duration_sec: 35 + (i % 65),
            gpu_cost_yuan: Number((0.18 + (i % 8) * 0.09).toFixed(2)),
            resolution: "1080p",
            output_url: `https://cdn.opc-demo.cn/videos/clip_${padded}.mp4`,
            created_at: ts
          });
          break;
        }
        case "copyright_alerts": {
          items.push({
            alert_id: `CPR-${padded}`,
            asset_id: `AST-SH-0${(i % 9) + 1}`,
            platform: ["xiaohongshu", "douyin", "taobao", "bilibili"][i % 4],
            suspect_account: `copycat_shop_${padded}`,
            similarity_score: Number((0.82 + (i % 17) * 0.01).toFixed(2)),
            estimated_views: 1200 + (i * 410) % 45000,
            watermark_verified: i % 2 === 0,
            status: ["new", "evidence_preserved", "takedown_sent"][i % 3],
            detected_at: ts
          });
          break;
        }
        case "live_comments": {
          const texts = [
            "主播1号链接石库门冰箱贴今天下单明天上海能到吗？",
            "敏感肌能用吗？有没有成分检测报告看看",
            "刚才没抢到满减券，还能再放一波50张吗",
            "165身高105斤拍S码还是M码更合身呀"
          ];
          const intents = ["shipping_eta", "product_quality", "price_coupon", "size_spec"];
          items.push({
            comment_id: `CMT-${padded}`,
            user_nick: `live_fan_${padded}`,
            intent: intents[i % intents.length],
            content: texts[i % texts.length],
            is_fan_club: i % 2 === 0,
            has_purchased_before: i % 5 === 0,
            sent_at: ts
          });
          break;
        }
        case "feishu_bitable": {
          items.push({
            record_id: `rec_${88000 + idx}`,
            table_id: String(args.table_id ?? "tbl_opc_ops"),
            fields: {
              order_id: `ORD-20261213-${8800 + idx}`,
              category: ["退货售后", "商机跟进", "发票开具", "达人建联"][i % 4],
              amount_yuan: Number((99 + (i * 27) % 900).toFixed(2)),
              status: i % 3 === 0 ? "已完成" : "待跟进",
              owner: "OPC主理人",
              updated_at: ts
            }
          });
          break;
        }
        case "finance_invoices": {
          items.push({
            invoice_no: `2631200000008800${padded}`,
            direction: i % 3 === 0 ? "input_purchase" : "output_sales",
            counterparty: i % 3 === 0 ? "阿里云计算有限公司" : `上海某文创科技客户 #${idx}`,
            tax_rate: i % 3 === 0 ? "0.06" : "0.01",
            amount_tax_included_yuan: Number((320 + (i * 89) % 4500).toFixed(2)),
            vat_yuan: Number(((320 + (i * 89) % 4500) * 0.01).toFixed(2)),
            status: i % 11 === 0 ? "red_credited" : "issued",
            issued_at: ts
          });
          break;
        }
        case "finance_bank":
        default: {
          items.push({
            txn_id: `BNK-CMB-${padded}`,
            flow_type: i % 2 === 0 ? "inflow" : "outflow",
            counterparty: i % 2 === 0 ? "小红书电商结算专户" : "上海云仓物流服务有限公司",
            amount_yuan: Number((260 + (i * 113) % 6800).toFixed(2)),
            matched_invoice: i % 4 !== 0,
            memo: i % 2 === 0 ? "周期货款结算打款" : "快递月结与云仓操作费",
            booked_at: ts
          });
          break;
        }
      }
    }

    return {
      ok: true,
      tool_id: def.toolId,
      server_id: def.serverId,
      mode: "opc_sandbox",
      query_args: args,
      total_count: items.length,
      items
    };
  }

  private generateActionResult(def: ToolDefinition, args: Record<string, unknown>): Record<string, unknown> {
    const now = new Date().toISOString();

    if (def.toolId === "shop__get_refund_detail") {
      const orderId = String(args.order_id ?? "ORD-20261213-8801");
      return {
        ok: true,
        tool_id: def.toolId,
        order_id: orderId,
        refund_id: `RF-${orderId.slice(-4)}`,
        store_id: "STORE-XHS-01",
        buyer_nick: "sh_buyer_0001",
        sku_code: "SKM-MAGNET-09",
        product_name: "海派石库门鎏金冰箱贴礼盒",
        paid_amount_yuan: 128.0,
        requested_refund_yuan: 128.0,
        reason_code: "damaged",
        reason_detail: "快递外箱压损导致礼盒边角变形，买家已提供开箱照片，仓库核验属实",
        status: "pending_review",
        return_logistics: {
          carrier: "sf_express",
          tracking_no: "SF168899000001",
          latest_event: "上海青浦云仓已签收并完成开箱质检",
          signed_at: "2026-12-14T10:15:00+08:00"
        },
        recommended_action: "shop__approve_refund",
        checked_at: now
      };
    }

    if (def.toolId === "shop__approve_refund") {
      return {
        ok: true,
        tool_id: def.toolId,
        order_id: args.order_id,
        refund_amount_yuan: args.amount_yuan,
        reason_code: args.reason_code,
        disbursement_status: "refunded_to_original_payment",
        transaction_ref: `PAY-RF-${Date.now().toString().slice(-6)}`,
        buyer_notified: args.notify_buyer !== false,
        next_recommended_tool: "feishu__bitable_insert_row",
        processed_at: now
      };
    }

    if (def.toolId === "feishu__bitable_insert_row") {
      return {
        ok: true,
        tool_id: def.toolId,
        table_id: args.table_id,
        record_id: `rec_${Date.now().toString().slice(-6)}`,
        fields_written: args.fields ?? {},
        synced_at: now
      };
    }

    if (def.toolId === "finance__issue_digital_invoice") {
      const amount = Number(args.amount_tax_included_yuan ?? 1000);
      const rate = Number(args.tax_rate ?? "0.01");
      const preTax = Number((amount / (1 + rate)).toFixed(2));
      const vat = Number((amount - preTax).toFixed(2));
      return {
        ok: true,
        tool_id: def.toolId,
        invoice_no: `263120000000${Date.now().toString().slice(-8)}`,
        buyer_name: args.buyer_name,
        invoice_type: args.invoice_type ?? "ordinary_digital",
        item_name: args.item_name,
        pre_tax_yuan: preTax,
        vat_yuan: vat,
        total_yuan: amount,
        pdf_url: "https://invoice.opc-demo.cn/shudian/263120000000.pdf",
        issued_at: now
      };
    }

    if (def.toolId === "finance__estimate_quarterly_vat_tax") {
      const ord = Number(args.quarter_ordinary_sales_yuan ?? 0);
      const spec = Number(args.quarter_special_vat_sales_yuan ?? 0);
      const total = ord + spec;
      const exemptOrdinary = args.taxpayer_type !== "general_vat" && total <= 300000;
      const taxableOrd = exemptOrdinary ? 0 : ord;
      const vatRate = args.taxpayer_type === "general_vat" ? 0.06 : 0.01;
      const vatPayable = Number(((taxableOrd + spec) * vatRate).toFixed(2));
      return {
        ok: true,
        tool_id: def.toolId,
        quarter: args.quarter,
        total_sales_yuan: total,
        small_scale_300k_exempt_applied: exemptOrdinary,
        remaining_exempt_headroom_yuan: Math.max(0, 300000 - total),
        estimated_vat_yuan: vatPayable,
        estimated_surtax_yuan: Number((vatPayable * 0.06).toFixed(2)),
        calculated_at: now
      };
    }

    return {
      ok: true,
      tool_id: def.toolId,
      server_id: def.serverId,
      domain: def.domain,
      summary: `已成功在 OPC 沙箱执行「${def.summaryZh}」`,
      accepted_args: args,
      trace_id: `opc_${Date.now().toString(36)}`,
      executed_at: now
    };
  }
}
