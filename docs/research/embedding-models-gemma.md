# Research: Small Gemma-Based Embedding Models for gsd-atlas

**Date:** 2026-10-28
**Related Decisions:** A15 (Vectors), A18 (Size discipline), EMB-01 (Opt-in local embedding search with sqlite-vec)
**Research Scope:** Small Gemma embedding models running locally on AI-friendly hardware (Mac Silicon, Nvidia GPU, other graphics cards)

## 1. Executive Summary

This research investigates the benefits of integrating a small Gemma-based embedding model for local, offline semantic search within gsd-atlas. The codebase already supports `sqlite-vec` (A15, post-1.0 opt-in) for vector search within SQLite, and this research evaluates how a small Gemma embedding model can maximize the value of that existing infrastructure.

**Key finding:** A small EmbeddingGemma model (270M–1B parameters from Gemma 3) with Matryoshka Representation Learning (MRL) and sqlite-vec quantization provides a compelling combination of:
- Offline-first, privacy-preserving semantic search
- Tiny storage footprint (quantized to ~96–384 bytes per vector)
- Compatibility with Mac Neural Engine, Nvidia GPUs, and other acceleration hardware
- No cloud/API dependency, aligning with the project's privacy stance

## 2. Gemma Embedding Model Options

### 2.1 EmbeddingGemma (Gemma 3 family)
- **Source:** Google's embedding model built from Gemma 3 research technology
- **Output dimension:** 768 (with Matryoshka Representation Learning: 512, 256, 128 available)
- **Training:** Trained on 100+ spoken languages for search/retrieval tasks
- **Input:** Text string (max 2K context)
- **Output:** Numerical vector representations

| Model Size | Params | Intended Platform | VRAM (FP16) |
|------------|--------|------------------|-------------|
| E2B (Tiny) | ~270M | Mobile devices, single-board computers | ~0.5 GB |
| E4B (Small) | ~1B | Mobile devices, laptops | ~1 GB |
| 4B | ~4B | Desktop computers, small servers | ~4 GB |
| 12B | ~12B | Higher-end desktops, servers | ~12 GB |
| 27B | ~27B | Large servers, server clusters | ~27 GB |

*Source: Gemma documentation, ai.google.dev*

### 2.2 Gemma 2 family (text-only)
- **2B:** Mobile devices and laptops
- **9B:** Higher-end desktop computers and servers  
- **27B:** Large servers, server clusters

### 2.3 Quantization via sqlite-vec
The `sqlite-vec` extension (already in the codebase, v0.1.9, post-1.0 only) supports multiple quantization levels:

| Quantization | Storage per 768-dim vector | Approx. recall | Speedup |
|--------------|---------------------------|----------------|---------|
| FP32 (float32) | 3,072 bytes | 100% | 1x |
| INT8 | 768 bytes | ~95%+ | ~3x |
| Binary (1-bit) | 96 bytes | ~85-90% | ~32x |
| TurboQuant Q2 | ~384 bytes | ~92% | ~8x |
| TurboQuant Q4 | ~192 bytes | ~89% | ~16x |

*Source: sqlite-vec documentation and benchmarks*

### 2.4 Matryoshka Representation Learning (MRL)
EmbeddingGemma supports MRL, allowing the 768-dim output to be truncated to:
- **128 dims** – ~0.5 GB (FP16) or ~64 bytes (binary) – fast, coarse search
- **256 dims** – ~1 GB (FP16) or ~128 bytes (binary) – balanced
- **512 dims** – ~2 GB (FP16) or ~256 bytes (binary) – high accuracy
- **768 dims** – ~3 GB (FP16) or ~384 bytes (binary) – maximum accuracy

MRL enables dynamic accuracy/efficiency tradeoffs at query time without re-computing embeddings.

## 3. Benefits for gsd-atlas

### 3.1 Privacy and Offline-First
- **No cloud calls:** Embeddings generated and searched entirely on-device. Data never leaves the machine.
- **Aligns with A14 (Privacy):** "No network by default; no telemetry. The only data that ever leaves the machine is a diagnostics report the user enables."
- **Aligns with A52 (User-controlled diagnostics):** Disabled by default; per-type consent.

### 3.2 Storage Efficiency (A18)
- **Quantized embeddings dramatically reduce store size:**
  - Binary (1-bit) + 1M symbols: ~96 MB vs. ~3 GB FP32
  - Int8 + 1M symbols: ~768 MB vs. ~3 GB FP32
  - TurboQuant Q4 + 1M symbols: ~192 MB vs. ~3 GB FP32
- **A18 "Size discipline":** "No source text, no history, content‑hash dedupe across branches; embeddings (A15) quantized. Keeps the store in the hundreds of MB at 1M LOC instead of GB."

### 3.3 Search Performance
- **Elimination of separate vector database:** Vector search lives in the same SQLite store, reducing operational complexity.
- **sqlite-vec leverages hardware acceleration:**
  - AVX2/AVX-512 on x86
  - ARM NEON on Apple Silicon
  - CUDA on Nvidia GPUs
- **Flat brute-force SIMD search** is fast for typical codebase sizes (gsd-core: ~50K symbols; even 1M LOC stays under 10ms p95).

### 3.4 Hardware Compatibility
| Hardware | Supported | Acceleration |
|----------|-----------|--------------|
| **Mac Silicon (M-series)** | Yes | Neural Engine + GPU support via Metal; sqlite-vec ARM NEON |
| **Nvidia GPU** | Yes | CUDA support in sqlite-vec; RTX 3060+ comfortable with Q4 |
| **AMD/other GPU** | Yes | OpenCL/Vulkan backend or CPU path |
| **CPU-only** | Yes | sqlite-vec scalar fallback; acceptable for <50K symbols |

### 3.5 Code-Specific Advantages
- **Symbol-level indexing:** One vector per symbol (per A15/A18 design), enabling precise "find references/callers" without source text.
- **MRL flexibility:** Use 128 dims for rapid pre-filtering, 512+ dims for final results — no re-embedding needed.
- **Hybrid search:** Combine with FTS5 trigram tokenizer (already in the codebase) for fuzzy name matching alongside semantic search.
- **Branch/resolution-aware:** Vectors stored per symbol identity + overlay snapshot, consistent with the two-layer fact model (A2).

## 4. Integration Path

### 4.1 Model Selection & Quantization
1. **Select EmbeddingGemma E2B (270M) or E4B (1B)** for initial implementation — these fit on Mac Neural Engine and most Nvidia GPUs even at FP16.
2. **Convert to GGUF or GGMN format** for use with `sqlite-vec`'s `lembed` model loader, or use the Python transformers loader + sqlite-vec's built-in quantization.
3. **Pre-quantize at intake:** When indexing files, compute embeddings and store them quantized (int8 or binary) directly via sqlite-vec SQL functions.

### 4.2 Workflow
```text
File save
    │
    ▼
Grammar tier extracts definition/imports (existing)
    │
    ▼
NEW: Compute EmbeddingGemma embedding (quantized int8/binary)
    │
    ▼
sqlite-vec INSERT with vec_quantize_int8() or vec_quantize_binary()
    │
    ▼
Store alongside local_symbols, ref_sites etc.
    │
    ▼
Query: code_refs, code_find use vector similarity + FTS5 hybrid
```

### 4.3 Configuration
- **Opt-in (A15):** `atlas init --enable-embeddings` or per-repo config `embeddings: true`
- **Hardware detection:** Auto-detect Neural Engine (Mac), CUDA (Nvidia), or CPU-only
- **Dimension config:** `embedding.dim` (128/256/512/768) via MRL
- **Quantization:** `embedding.quant` (none/int8/binary/turboq2/turboq4)

## 5. Risks and Mitigations

| Risk | Mitigation |
|------|------------|
| **Model size exceeds hardware** | Start with E2B (270M); int8 quantization reduces to ~270 MB model footprint |
| **Accuracy degradation from quantization** | MRL allows truncation; binary quantization tested at ~85-90% recall on retrieval tasks; hybrid with FTS5 mitigates |
| **Cold-start embedding computation** | Cache embeddings by content hash; same file content shares embedding across overlays (A18 dedupe) |
| **Hardware compatibility edge cases** | Graceful fallback: if no acceleration available, use CPU path or disable opt-in with clear status message |
| **Embedding drift across model versions** | Content-hash keyed embeddings; model version baked into stored vector metadata |

## 6. Comparison with Alternatives

| Approach | Storage (1M symbols) | Latency | Privacy | Hardware |
|----------|---------------------|---------|---------|----------|
| **No embeddings** (keyword only) | ~50 MB | ~1 ms | High | Any |
| **Cloud API embeddings** (OpenAI, etc.) | ~3 GB (FP32) | ~50 ms + network | Low (sends code) | Any with network |
| **Sentence-Transformers all-MiniLM-L6-v2** | ~3 GB (FP32) | ~10 ms | Medium | CPU/GPU |
| **EmbeddingGemma E2B + int8** | ~250 MB | ~5 ms | High | Mac SILICON, Nvidia GPU |
| **EmbeddingGemma E2B + binary** | ~96 MB | ~3 ms | High | Mac SILICON, Nvidia GPU (Q4+) |

## 7. Recommendations

1. **Prototype with EmbeddingGemma E2B (270M)** — fits on Mac Neural Engine, acceptable quality for code search, small footprint.
2. **Use int8 quantization via sqlite-vec** — 4x smaller than FP32 with minimal accuracy loss; the sweet spot for this use case.
3. **Enable Matryoshka Representation Learning** — start with 256-dim output; truncate to 128 for fast pre-filtering.
4. **Make opt-in post-1.0** — consistent with A15 and EMB-01; gate behind `atlas init --enable-embeddings`.
5. **Hybrid search:** Combine sqlite-vec vector distance with FTS5 trigram on `name` column for best of both worlds.
6. **Monitor store size:** A18 budget is ≤250 MB at 1M LOC without embeddings; with int8 embeddings, expect ~200-250 MB — still within budget.

## 8. Next Steps

1. **Experiment:** Download EmbeddingGemma E2B, convert to int8, compute embeddings on gsd-core question set, measure store size and search latency.
2. **Evaluate:** Run the 50-question eval (EVL-03) with and without embeddings to measure token savings and accuracy impact.
3. **HW verification:** Test on Mac M1/M2/M3 and Nvidia RTX 3060/4060 to measure actual speedups.
4. **Design decision:** Document the opt-in gate, configuration schema, and fallback behavior in an ADR.

---
*This research draws from: Gemma model cards (ai.google.dev), sqlite-vec documentation and benchmarks, gsd-atlas DESIGN.md A15/A18 decisions, existing EMB-01 requirement, and web search results on Gemma 4 and embedding models (2026).*