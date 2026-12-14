# Local ONNX Semantic Router Model Directory

LiteMCP-Router resolves its local semantic embedding model in the following priority order:

1. **Pruned bilingual or fine-tuned local INT8 ONNX model (recommended for production / 2c2g deployment)**:
   Run the zero-training Zh-En vocabulary pruner (`training/05_prune_multilingual_e5_zh_en.py`) or fine-tuned exporter (`training/03_export_int8_onnx.py`) into:
   ```text
   models/opc-router-embed-q8/
   ├── config.json
   ├── router_embed_meta.json     (pooling, query/passage prefixes, cosine calibration)
   ├── tokenizer.json             (~1.9 MB pruned Zh-En vocab)
   ├── tokenizer_config.json
   ├── special_tokens_map.json
   └── onnx/
       └── model_quantized.onnx   (~40 MB INT8 quantized, down from 113 MB)
   ```
2. **Automatic remote cache via HuggingFace / China mirror**:
   If `models/opc-router-embed-q8/` is not present, `src/router/embedder.ts` automatically fetches `Xenova/bge-small-zh-v1.5` (`dtype: "q8"`) using `HF_ENDPOINT` (default `https://hf-mirror.com`) and caches it under `models/.cache/`.
3. **Zero-network deterministic fallback**:
   If offline and no local ONNX weights exist, the router seamlessly degrades to the built-in 512-dim bilingual Character + Word Bi-gram Hashing Dense Embedder (`embedBackend: "fallback-hash"`) so startup never blocks or crashes.
