#!/usr/bin/env python3
"""
Step 2: Contrastive Fine-Tuning of BAAI/bge-small-zh-v1.5 with MultipleNegativesRankingLoss
and hard negative sibling tools on an L4 / A100 GPU.
"""
from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

import torch
from datasets import Dataset
from sentence_transformers import (
    SentenceTransformer,
    SentenceTransformerTrainer,
    SentenceTransformerTrainingArguments,
)
from sentence_transformers.losses import MultipleNegativesRankingLoss


def load_triplets(path: Path) -> Dataset:
    anchors: list[str] = []
    positives: list[str] = []
    negatives: list[str] = []
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            row = json.loads(line)
            anchors.append(row["query"])
            positives.append(row["positive"])
            negatives.append(row["negative"])
    return Dataset.from_dict({"anchor": anchors, "positive": positives, "negative": negatives})


def main() -> None:
    parser = argparse.ArgumentParser(description="Fine-tune bge-small-zh-v1.5 for OPC MCP semantic routing")
    parser.add_argument("--base-model", type=str, default="BAAI/bge-small-zh-v1.5")
    parser.add_argument("--train-file", type=Path, default=Path("data/train_triplets.jsonl"))
    parser.add_argument("--output-dir", type=Path, default=Path("output/bge-small-opc-finetuned"))
    parser.add_argument("--epochs", type=int, default=3)
    parser.add_argument("--batch-size", type=int, default=64)
    parser.add_argument("--lr", type=float, default=2e-5)
    parser.add_argument("--warmup-ratio", type=float, default=0.1)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    if not args.train_file.exists():
        raise FileNotFoundError(f"Training file not found: {args.train_file}. Run 01_generate_triplets.py first.")

    train_dataset = load_triplets(args.train_file)
    print(f"[info] Loaded {len(train_dataset)} hard-negative triplets from {args.train_file}")

    use_bf16 = torch.cuda.is_available() and torch.cuda.is_bf16_supported()
    use_fp16 = torch.cuda.is_available() and not use_bf16
    print(f"[info] Device cuda={torch.cuda.is_available()} bf16={use_bf16} fp16={use_fp16}")

    model = SentenceTransformer(args.base_model)
    loss = MultipleNegativesRankingLoss(model=model, scale=20.0)

    total_steps = math.ceil(len(train_dataset) / args.batch_size) * args.epochs
    warmup_steps = max(1, int(total_steps * args.warmup_ratio))
    training_args = SentenceTransformerTrainingArguments(
        output_dir=str(args.output_dir),
        num_train_epochs=args.epochs,
        per_device_train_batch_size=args.batch_size,
        learning_rate=args.lr,
        lr_scheduler_type="cosine",
        warmup_steps=warmup_steps,
        weight_decay=0.01,
        bf16=use_bf16,
        fp16=use_fp16,
        logging_steps=max(10, total_steps // 30),
        save_strategy="epoch",
        save_total_limit=2,
        seed=args.seed,
        report_to=[],
    )

    trainer = SentenceTransformerTrainer(
        model=model,
        args=training_args,
        train_dataset=train_dataset,
        loss=loss,
    )

    trainer.train()
    args.output_dir.mkdir(parents=True, exist_ok=True)
    model.save_pretrained(str(args.output_dir))
    print(f"[done] Saved fine-tuned OPC router embedding model to {args.output_dir}")


if __name__ == "__main__":
    main()
