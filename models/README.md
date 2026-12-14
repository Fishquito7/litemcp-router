# Local ONNX Semantic Router Model Directory

LiteMCP-Router resolves its local semantic embedding model in the following priority order:

1. **Fine-tuned local INT8 ONNX model (recommended for production / competition demo)**:
   Place the exported model artifacts from `training/03_export_int8_onnx.py` into:
   ```text
   models/opc-router-embed-q8/
   ├── config.json
   ├── tokenizer.json
   ├── tokenizer_config.json
   ├── special_tokens_map.json
   └── onnx/
       └── model_quantized.onnx   (~32MB INT8 quantized)
   ```
2. **Automatic remote cache via HuggingFace / China mirror**:
   If `models/opc-router-embed-q8/` is not present, `src/router/embedder.ts` automatically fetches `Xenova/bge-small-zh-v1.5` (`dtype: "q8"`) using `HF_ENDPOINT` (default `https://hf-mirror.com`) and caches it under `models/.cache/`.
3. **Zero-network deterministic fallback**:
   If offline and no local ONNX weights exist, the router seamlessly degrades to the built-in 512-dim bilingual Character + Word Bi-gram Hashing Dense Embedder (`embedBackend: "fallback-hash"`) so startup never blocks or crashes.
