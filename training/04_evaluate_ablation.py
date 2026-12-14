#!/usr/bin/env python3
"""
Step 4: Ablation Evaluation Benchmark for Competition Proposal PDF.
Evaluates 4 retrieval variants on held-out `data/eval_queries.jsonl`:
  1. BM25 Only
  2. Base Pretrained bge-small-zh-v1.5
  3. Fine-tuned INT8 ONNX (opc-router-embed-q8)
  4. Full Hybrid RRF (BM25 + Fine-tuned INT8 ONNX)

Prints a publication-ready Markdown table with Recall@1, Recall@3, MRR@5, and CPU Latency (ms).
"""
from __future__ import annotations

import argparse
import json
import time
from pathlib import Path
from typing import Any

import jieba
import numpy as np
import onnxruntime as ort
from rank_bm25 import BM25Okapi
from sentence_transformers import SentenceTransformer
from transformers import AutoTokenizer


def format_doc(tool: dict[str, Any]) -> str:
    tags = " / ".join(tool.get("tagsZh") or [])
    return f"{tool.get('domainZh', '')} | {tool['toolId']} | {tool.get('summaryZh', '')} | {tags} | {tool.get('description', '')}"


def tokenize_zh(text: str) -> list[str]:
    return [tok.strip().lower() for tok in jieba.cut_for_search(text) if tok.strip()]


def compute_metrics(ranked_lists: list[list[str]], gold_ids: list[str], latencies_ms: list[float]) -> dict[str, float]:
    n = len(gold_ids)
    r1 = 0
    r3 = 0
    mrr5 = 0.0
    for ranked, gold in zip(ranked_lists, gold_ids):
        if ranked and ranked[0] == gold:
            r1 += 1
        if gold in ranked[:3]:
            r3 += 1
        if gold in ranked[:5]:
            mrr5 += 1.0 / (ranked[:5].index(gold) + 1)
    return {
        "recall_at_1": (r1 / n) * 100.0,
        "recall_at_3": (r3 / n) * 100.0,
        "mrr_at_5": mrr5 / n,
        "avg_ms": float(np.mean(latencies_ms)),
    }


class OnnxCpuEmbedder:
    def __init__(self, onnx_dir: Path) -> None:
        self.tokenizer = AutoTokenizer.from_pretrained(str(onnx_dir))
        model_path = onnx_dir / "onnx" / "model_quantized.onnx"
        if not model_path.exists():
            model_path = onnx_dir / "model_quantized.onnx"
        sess_opts = ort.SessionOptions()
        sess_opts.intra_op_num_threads = 4
        self.session = ort.InferenceSession(str(model_path), sess_opts, providers=["CPUExecutionProvider"])
        self.input_names = {inp.name for inp in self.session.get_inputs()}

    def encode(self, texts: list[str], batch_size: int = 32) -> np.ndarray:
        all_vecs: list[np.ndarray] = []
        for i in range(0, len(texts), batch_size):
            batch = texts[i : i + batch_size]
            enc = self.tokenizer(batch, padding=True, truncation=True, max_length=256, return_tensors="np")
            feeds = {k: v.astype(np.int64) for k, v in enc.items() if k in self.input_names}
            out = self.session.run(None, feeds)[0]
            # CLS pooling + L2 normalize (standard BGE)
            cls_vecs = out[:, 0, :].astype(np.float32)
            norms = np.linalg.norm(cls_vecs, axis=1, keepdims=True)
            cls_vecs = cls_vecs / np.clip(norms, 1e-12, None)
            all_vecs.append(cls_vecs)
        return np.vstack(all_vecs)


def main() -> None:
    parser = argparse.ArgumentParser(description="Run 4-way retrieval ablation benchmark")
    parser.add_argument("--catalog", type=Path, default=Path("opc_catalog.json"))
    parser.add_argument("--eval-file", type=Path, default=Path("data/eval_queries.jsonl"))
    parser.add_argument("--base-model", type=str, default="BAAI/bge-small-zh-v1.5")
    parser.add_argument("--onnx-dir", type=Path, default=Path("../models/opc-router-embed-q8"))
    parser.add_argument("--max-eval", type=int, default=500)
    args = parser.parse_args()

    catalog = json.loads(args.catalog.read_text(encoding="utf-8"))
    tools: list[dict[str, Any]] = catalog["tools"]
    tool_ids = [t["toolId"] for t in tools]
    docs = [format_doc(t) for t in tools]

    eval_rows = [json.loads(line) for line in args.eval_file.read_text(encoding="utf-8").splitlines() if line.strip()]
    eval_rows = eval_rows[: args.max_eval]
    queries = [r["query"] for r in eval_rows]
    gold_ids = [r["positive_tool_id"] for r in eval_rows]

    print(f"[info] Evaluating {len(queries)} held-out queries against {len(tools)} OPC tools...")

    # 1. BM25 Only
    tokenized_docs = [tokenize_zh(d) for d in docs]
    bm25 = BM25Okapi(tokenized_docs)
    bm25_rankings: list[list[str]] = []
    bm25_lat: list[float] = []
    for q in queries:
        t0 = time.perf_counter()
        scores = bm25.get_scores(tokenize_zh(q))
        order = np.argsort(-scores)[:20]
        bm25_lat.append((time.perf_counter() - t0) * 1000.0)
        bm25_rankings.append([tool_ids[i] for i in order])
    m_bm25 = compute_metrics(bm25_rankings, gold_ids, bm25_lat)

    rows_md: list[tuple[str, dict[str, float]]] = [("仅 BM25 词法检索", m_bm25)]

    # 2. Base pretrained BGE-small-zh-v1.5 (CPU)
    base_st = SentenceTransformer(args.base_model, device="cpu")
    base_doc_emb = base_st.encode(docs, normalize_embeddings=True, show_progress_bar=False)
    base_rankings: list[list[str]] = []
    base_lat: list[float] = []
    for q in queries:
        t0 = time.perf_counter()
        q_emb = base_st.encode([q], normalize_embeddings=True, show_progress_bar=False)[0]
        sims = base_doc_emb @ q_emb
        order = np.argsort(-sims)[:20]
        base_lat.append((time.perf_counter() - t0) * 1000.0)
        base_rankings.append([tool_ids[i] for i in order])
    m_base = compute_metrics(base_rankings, gold_ids, base_lat)
    rows_md.append(("原版 bge-small-zh-v1.5 (未微调)", m_base))

    # 3 & 4. Fine-tuned INT8 ONNX & Hybrid RRF
    if args.onnx_dir.exists():
        onnx_emb = OnnxCpuEmbedder(args.onnx_dir)
        ft_doc_emb = onnx_emb.encode(docs)
        ft_rankings: list[list[str]] = []
        ft_lat: list[float] = []
        rrf_rankings: list[list[str]] = []
        rrf_lat: list[float] = []

        for idx, q in enumerate(queries):
            t0 = time.perf_counter()
            q_vec = onnx_emb.encode([q])[0]
            sims = ft_doc_emb @ q_vec
            order = np.argsort(-sims)[:20]
            vec_ms = (time.perf_counter() - t0) * 1000.0
            vec_rank_list = [tool_ids[i] for i in order]
            ft_rankings.append(vec_rank_list)
            ft_lat.append(vec_ms)

            # Hybrid RRF (k=20, w_bm25=0.45, w_vec=0.55)
            t1 = time.perf_counter()
            fused: dict[str, float] = {}
            for r, tid in enumerate(bm25_rankings[idx], start=1):
                fused[tid] = fused.get(tid, 0.0) + 0.45 / (20 + r)
            for r, tid in enumerate(vec_rank_list, start=1):
                fused[tid] = fused.get(tid, 0.0) + 0.55 / (20 + r)
            rrf_order = [tid for tid, _ in sorted(fused.items(), key=lambda kv: -kv[1])[:20]]
            rrf_lat.append(bm25_lat[idx] + vec_ms + (time.perf_counter() - t1) * 1000.0)
            rrf_rankings.append(rrf_order)

        rows_md.append(("难负样本微调 INT8 ONNX (单路)", compute_metrics(ft_rankings, gold_ids, ft_lat)))
        rows_md.append(("LiteMCP 混合 RRF 完整版 (BM25+ONNX)", compute_metrics(rrf_rankings, gold_ids, rrf_lat)))
    else:
        print(f"[warn] ONNX directory '{args.onnx_dir}' not found; skipping fine-tuned ONNX rows.")

    print("\n### LiteMCP-Router 语义路由消融实验对比表（Held-Out 测试集）\n")
    print("| 路由方案 | Recall@1 | Recall@3 | MRR@5 | CPU 平均延迟 (ms) |")
    print("| :--- | :---: | :---: | :---: | :---: |")
    for label, m in rows_md:
        print(
            f"| {label} | {m['recall_at_1']:.2f}% | {m['recall_at_3']:.2f}% | "
            f"{m['mrr_at_5']:.4f} | {m['avg_ms']:.2f} ms |"
        )


if __name__ == "__main__":
    main()
