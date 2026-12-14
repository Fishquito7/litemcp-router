# L4 / A100 垂直语义路由小模型微调与 INT8 ONNX 导出流水线

本目录为独立离线训练流水线（不耦合 Node.js 生产网关），可在单卡 L4 / A100（16GB+ 显存）上 **20 分钟内** 完成 `BAAI/bge-small-zh-v1.5` 的 OPC 工具路由难负样本微调、INT8 动态量化导出与消融实验表格生成。

## 一键复现步骤

### 1. 在 Node 工程导出 215+ OPC 工具元数据
```bash
npm run export:catalog
# 输出: training/opc_catalog.json
```

### 2. 安装 Python GPU 依赖
```bash
cd training
pip install -r requirements.txt
export HF_ENDPOINT=https://hf-mirror.com
```

### 3. 合成 12,000+ 条中文口语 + 兄弟难负样本三元组
```bash
# 离线高质量模板 + 同服务兄弟难负样本扩增（无需 API Key，秒级产出 12,000+ 条）
python 01_generate_triplets.py --catalog opc_catalog.json --target-count 12500

# （可选）叠加 OpenAI 兼容大模型口语改写扩增
# export OPENAI_API_KEY=sk-...
# python 01_generate_triplets.py --catalog opc_catalog.json --use-llm --llm-samples 800
```

### 4. InfoNCE / MultipleNegativesRankingLoss 对比学习微调
```bash
python 02_train_router_embed.py \
  --base-model BAAI/bge-small-zh-v1.5 \
  --train-file data/train_triplets.jsonl \
  --output-dir output/bge-small-opc-finetuned \
  --epochs 3 --batch-size 64 --lr 2e-5
```

### 5. 导出 Transformers.js 兼容的 ~32MB INT8 ONNX 目录
```bash
python 03_export_int8_onnx.py \
  --model-dir output/bge-small-opc-finetuned \
  --export-dir ../models/opc-router-embed-q8
```
导出后重启 Node.js `LiteMCP-Router`，网关会自动优先识别 `models/opc-router-embed-q8/onnx/model_quantized.onnx` 并标记 `embedBackend: "local-onnx-q8"`。

### 6. 运行 4 组消融实验并打印参赛计划书 Markdown 表格
```bash
python 04_evaluate_ablation.py \
  --catalog opc_catalog.json \
  --eval-file data/eval_queries.jsonl \
  --base-model BAAI/bge-small-zh-v1.5 \
  --onnx-dir ../models/opc-router-embed-q8
```
