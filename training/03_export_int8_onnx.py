#!/usr/bin/env python3
"""
Step 3: Export fine-tuned PyTorch embedding model to INT8 quantized ONNX in the exact
directory layout expected by `@huggingface/transformers` (Transformers.js / onnxruntime-node):

  models/opc-router-embed-q8/
  ├── config.json
  ├── tokenizer.json
  ├── tokenizer_config.json
  ├── special_tokens_map.json
  └── onnx/
      └── model_quantized.onnx   (~24-32MB INT8)
"""
from __future__ import annotations

import argparse
import shutil
import tempfile
from pathlib import Path

from optimum.onnxruntime import AutoQuantizationConfig, ORTModelForFeatureExtraction, ORTQuantizer
from transformers import AutoTokenizer


TOKENIZER_FILES = [
    "config.json",
    "tokenizer.json",
    "tokenizer_config.json",
    "special_tokens_map.json",
    "vocab.txt",
]


def main() -> None:
    parser = argparse.ArgumentParser(description="Export and dynamically quantize fine-tuned model to INT8 ONNX")
    parser.add_argument("--model-dir", type=Path, default=Path("output/bge-small-opc-finetuned"))
    parser.add_argument("--export-dir", type=Path, default=Path("../models/opc-router-embed-q8"))
    parser.add_argument("--arch", choices=["avx2", "avx512", "arm64"], default="avx2")
    args = parser.parse_args()

    if not args.model_dir.exists():
        raise FileNotFoundError(f"Fine-tuned model directory not found: {args.model_dir}")

    export_dir: Path = args.export_dir.resolve()
    onnx_subdir = export_dir / "onnx"
    onnx_subdir.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(prefix="litemcp_onnx_fp32_") as tmp_dir:
        tmp_path = Path(tmp_dir)
        print(f"[info] Exporting FP32 ONNX graph from {args.model_dir}...")
        ort_model = ORTModelForFeatureExtraction.from_pretrained(str(args.model_dir), export=True)
        tokenizer = AutoTokenizer.from_pretrained(str(args.model_dir))
        ort_model.save_pretrained(str(tmp_path))
        tokenizer.save_pretrained(str(tmp_path))

        print(f"[info] Applying dynamic INT8 quantization ({args.arch})...")
        quantizer = ORTQuantizer.from_pretrained(str(tmp_path))
        if args.arch == "avx512":
            qconfig = AutoQuantizationConfig.avx512_vnni(is_static=False, per_channel=False)
        elif args.arch == "arm64":
            qconfig = AutoQuantizationConfig.arm64(is_static=False, per_channel=False)
        else:
            qconfig = AutoQuantizationConfig.avx2(is_static=False, per_channel=False)

        quantized_tmp = tmp_path / "quantized"
        quantizer.quantize(save_dir=str(quantized_tmp), quantization_config=qconfig)

        # Copy Transformers.js expected metadata + onnx/model_quantized.onnx
        for fname in TOKENIZER_FILES:
            src = quantized_tmp / fname
            if not src.exists():
                src = tmp_path / fname
            if src.exists():
                shutil.copy2(src, export_dir / fname)

        q_onnx = quantized_tmp / "model_quantized.onnx"
        if not q_onnx.exists():
            onnx_candidates = list(quantized_tmp.glob("*.onnx"))
            if not onnx_candidates:
                raise RuntimeError("Quantization did not emit an .onnx file")
            q_onnx = onnx_candidates[0]

        dest_onnx = onnx_subdir / "model_quantized.onnx"
        shutil.copy2(q_onnx, dest_onnx)

        size_mb = dest_onnx.stat().st_size / (1024 * 1024)
        print(f"[done] Exported INT8 ONNX model -> {dest_onnx} ({size_mb:.2f} MB)")
        print("[done] Ready for Node.js LiteMCP-Router (`embedBackend: local-onnx-q8`).")


if __name__ == "__main__":
    main()
