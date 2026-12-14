#!/usr/bin/env python3
"""
Step 1: Generate 12,000+ Chinese colloquial intent + hard-negative sibling tool triplets
from the exported LiteMCP-Router OPC tool catalog (`opc_catalog.json`).

Hard negatives prioritize sibling tools inside the SAME MCP server
(e.g. shop__approve_refund vs shop__reject_refund vs shop__cancel_order)
so the fine-tuned 32MB INT8 ONNX router sharply distinguishes near-synonyms.
"""
from __future__ import annotations

import argparse
import json
import os
import random
from collections import defaultdict
from pathlib import Path
from typing import Any


COLLOQUIAL_PREFIXES = [
    "帮我",
    "麻烦看一下",
    "现在立刻",
    "能不能帮我",
    "老板让我",
    "快速处理一下：",
    "请直接调用工具",
    "急，需要",
    "顺手帮我",
    "想查一下怎么",
    "我们一人公司要",
    "今天运营复盘需要",
    "刚客户反馈了，帮我",
    "系统里帮我操作一下：",
    "",
]

COLLOQUIAL_SUFFIXES = [
    "",
    "一下",
    "给我看个结果",
    "并输出核心字段",
    "，越快越好",
    "，顺便看看有没有异常",
    "，用于今天复盘",
    "吧",
    "谢谢",
    "（只看关键数据）",
]

DOMAIN_CONTEXT_PHRASES = {
    "dev": ["线上生产环境", "我们这个仓库", "后端服务", "数据库集群", "昨晚刚发布的版本"],
    "manufacturing": ["嘉定车间3号线", "CNC主轴机台", "质检AOI工位", "这批精密零件工单", "临港工厂"],
    "agriculture": ["崇明3号草莓大棚", "今天现摘的果蔬批次", "生鲜冷链车", "农残品控环节"],
    "tourism": ["外滩文创特展", "海派石库门联名周边", "周末景区客流", "博物馆快闪店"],
    "aigc": ["小红书矩阵主号", "刚剪完的口播短视频", "原创AIGC封面资产", "抖音和视频号"],
    "ecommerce": ["小红书和抖音店铺", "昨天退货售后单", "今晚直播间场控", "青浦云仓库存"],
    "finance": ["我们上海一人公司", "这季度小规模报税", "飞书多维表格台账", "招行对公账户"],
}


def format_tool_document(tool: dict[str, Any]) -> str:
    schema = tool.get("inputSchema", {})
    req = schema.get("required") or []
    props = list((schema.get("properties") or {}).keys())[:6]
    params_str = ", ".join(req if req else props)
    tags = " / ".join(tool.get("tagsZh") or [])
    return (
        f"{tool.get('domainZh', '')} | {tool['toolId']} | {tool.get('summaryZh', '')} "
        f"| {tags} | {tool.get('description', '')} | params: {params_str}"
    )


def synthesize_queries_for_tool(tool: dict[str, Any], rng: random.Random, per_tool: int) -> list[str]:
    summary = tool.get("summaryZh", "").strip("。")
    tags: list[str] = list(tool.get("tagsZh") or [])
    domain = tool.get("domain", "dev")
    ctx_list = DOMAIN_CONTEXT_PHRASES.get(domain, ["当前业务"])
    props = list((tool.get("inputSchema", {}).get("properties") or {}).keys())

    candidates: list[str] = []

    # 1. Direct summary paraphrases
    for p in COLLOQUIAL_PREFIXES:
        for s in COLLOQUIAL_SUFFIXES[:4]:
            candidates.append(f"{p}{summary}{s}")

    # 2. Colloquial tag-driven queries (zero or low overlap with English toolId)
    for tag in tags:
        for ctx in ctx_list:
            prefix = rng.choice(COLLOQUIAL_PREFIXES)
            suffix = rng.choice(COLLOQUIAL_SUFFIXES)
            candidates.append(f"{prefix}{ctx}{tag}{suffix}")
            candidates.append(f"{ctx}这边想{tag}{suffix}")

    # 3. Pairwise tag combinations + parameter hints
    if len(tags) >= 2:
        for i in range(len(tags)):
            for j in range(i + 1, len(tags)):
                ctx = rng.choice(ctx_list)
                candidates.append(f"{rng.choice(COLLOQUIAL_PREFIXES)}{ctx}关于{tags[i]}和{tags[j]}的操作")
                candidates.append(f"针对{tags[i]}场景做{tags[j]}{rng.choice(COLLOQUIAL_SUFFIXES)}")

    # 4. Bilingual dev/operator mixed phrasing
    if props:
        for param in props[:3]:
            tag = rng.choice(tags) if tags else summary[:10]
            candidates.append(f"按 {param} 参数{tag}，返回核心结果")
            candidates.append(f"{tool['originalName'].replace('_', ' ')} {tag}")

    # Deduplicate and sample exact requested quota
    deduped = list(dict.fromkeys(q.strip() for q in candidates if len(q.strip()) >= 5))
    rng.shuffle(deduped)
    while len(deduped) < per_tool:
        base = rng.choice(tags) if tags else summary
        deduped.append(f"{rng.choice(COLLOQUIAL_PREFIXES)}{rng.choice(ctx_list)}{base}{rng.choice(COLLOQUIAL_SUFFIXES)}")
    return deduped[:per_tool]


def optional_llm_augment(tools: list[dict[str, Any]], max_samples: int, rng: random.Random) -> list[tuple[str, str]]:
    api_key = os.environ.get("OPENAI_API_KEY", "").strip()
    if not api_key or max_samples <= 0:
        return []
    try:
        from openai import OpenAI
    except ImportError:
        print("[warn] openai package not installed; skipping LLM augmentation")
        return []

    client = OpenAI(
        api_key=api_key,
        base_url=os.environ.get("OPENAI_BASE_URL", "https://api.deepseek.com/v1"),
    )
    model = os.environ.get("LLM_MODEL", "deepseek-chat")
    augmented: list[tuple[str, str]] = []
    sampled = rng.sample(tools, min(len(tools), max(1, max_samples // 4)))

    for tool in sampled:
        prompt = (
            f"请为下面的 MCP 工具生成 4 条高度口语化、尽量不重复英文函数名的中文真实业务指令（每行一条，无编号）：\n"
            f"工具名: {tool['toolId']}\n说明: {tool['summaryZh']}\n关键词: {', '.join(tool.get('tagsZh', []))}"
        )
        try:
            resp = client.chat.completions.create(
                model=model,
                temperature=0.8,
                max_tokens=200,
                messages=[{"role": "user", "content": prompt}],
            )
            text = (resp.choices[0].message.content or "").strip()
            for line in text.splitlines():
                cleaned = line.strip(" -•1234567890.、")
                if len(cleaned) >= 5:
                    augmented.append((cleaned, tool["toolId"]))
        except Exception as exc:
            print(f"[warn] LLM call failed for {tool['toolId']}: {exc}")
            break
    return augmented


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate hard-negative triplets for OPC MCP router embedding")
    parser.add_argument("--catalog", type=Path, default=Path("opc_catalog.json"))
    parser.add_argument("--out-dir", type=Path, default=Path("data"))
    parser.add_argument("--target-count", type=int, default=12500)
    parser.add_argument("--eval-ratio", type=float, default=0.1)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--use-llm", action="store_true")
    parser.add_argument("--llm-samples", type=int, default=400)
    args = parser.parse_args()

    if not args.catalog.exists():
        raise FileNotFoundError(
            f"Catalog file '{args.catalog}' not found. Run `npm run export:catalog` in the project root first."
        )

    rng = random.Random(args.seed)
    raw = json.loads(args.catalog.read_text(encoding="utf-8"))
    tools: list[dict[str, Any]] = raw["tools"]
    tool_by_id = {t["toolId"]: t for t in tools}
    doc_by_id = {t["toolId"]: format_tool_document(t) for t in tools}

    # Index sibling tools inside the same MCP server AND same OPC domain for hard negative mining
    by_server: dict[str, list[str]] = defaultdict(list)
    by_domain: dict[str, list[str]] = defaultdict(list)
    for t in tools:
        by_server[t["serverId"]].append(t["toolId"])
        by_domain[t["domain"]].append(t["toolId"])

    per_tool = max(12, (args.target_count + len(tools) - 1) // len(tools))
    all_pairs: list[tuple[str, str]] = []

    for t in tools:
        qs = synthesize_queries_for_tool(t, rng, per_tool)
        for q in qs:
            all_pairs.append((q, t["toolId"]))

    if args.use_llm:
        llm_pairs = optional_llm_augment(tools, args.llm_samples, rng)
        all_pairs.extend(llm_pairs)
        print(f"[info] Added {len(llm_pairs)} LLM-augmented colloquial queries")

    # Stratified 9:1 train/eval split by toolId
    grouped_queries: dict[str, list[str]] = defaultdict(list)
    for q, tid in all_pairs:
        grouped_queries[tid].append(q)

    train_triplets: list[dict[str, Any]] = []
    eval_queries: list[dict[str, Any]] = []

    for tid, queries in grouped_queries.items():
        rng.shuffle(queries)
        eval_n = max(1, int(len(queries) * args.eval_ratio))
        eval_slice = queries[:eval_n]
        train_slice = queries[eval_n:]

        tool = tool_by_id[tid]
        same_server_sibs = [x for x in by_server[tool["serverId"]] if x != tid]
        same_domain_sibs = [x for x in by_domain[tool["domain"]] if x != tid]
        other_tools = [x for x in tool_by_id.keys() if x != tid]

        for q in eval_slice:
            eval_queries.append(
                {
                    "query": q,
                    "positive_tool_id": tid,
                    "server_id": tool["serverId"],
                    "domain": tool["domain"],
                }
            )

        for idx, q in enumerate(train_slice):
            # 75% same-server hard negative sibling, 20% same-domain, 5% cross-domain
            r = (idx % 20) / 20.0
            if r < 0.75 and same_server_sibs:
                neg_id = rng.choice(same_server_sibs)
                neg_type = "same_server_sibling"
            elif r < 0.95 and same_domain_sibs:
                neg_id = rng.choice(same_domain_sibs)
                neg_type = "same_domain"
            else:
                neg_id = rng.choice(other_tools)
                neg_type = "cross_domain"

            train_triplets.append(
                {
                    "query": q,
                    "positive_tool_id": tid,
                    "negative_tool_id": neg_id,
                    "negative_type": neg_type,
                    "positive": doc_by_id[tid],
                    "negative": doc_by_id[neg_id],
                }
            )

    rng.shuffle(train_triplets)
    rng.shuffle(eval_queries)

    args.out_dir.mkdir(parents=True, exist_ok=True)
    train_path = args.out_dir / "train_triplets.jsonl"
    eval_path = args.out_dir / "eval_queries.jsonl"

    with train_path.open("w", encoding="utf-8") as f:
        for row in train_triplets:
            f.write(json.dumps(row, ensure_ascii=False) + "\n")

    with eval_path.open("w", encoding="utf-8") as f:
        for row in eval_queries:
            f.write(json.dumps(row, ensure_ascii=False) + "\n")

    print(
        f"[done] Generated {len(train_triplets)} training triplets -> {train_path}\n"
        f"[done] Generated {len(eval_queries)} held-out eval queries -> {eval_path} "
        f"(total={len(train_triplets) + len(eval_queries)} across {len(tools)} OPC tools)"
    )


if __name__ == "__main__":
    main()
