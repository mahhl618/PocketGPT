# PocketGPT Design & Evolution Chronicle

**English** | [简体中文](./EVOLUTION.zh-CN.md)

> A candid chronicle of **1% human product intuition & taste** × **99% AI engineering & iteration** — tracing how PocketGPT evolved from a minimal self-hosted chat page into a calm, full-featured personal AI workspace (`v0.13.0`).

---

## Prologue: Why Build Another AI Client?

PocketGPT grew out of three practical everyday frustrations:

1. **Fragmented tools and cluttered interfaces**: Different tasks benefit from different models, yet official apps isolate your history and notes, while many third-party aggregators crowd every screen with dozens of competing buttons and panels.
2. **Data sovereignty across devices**: Conversations, uploaded PDFs, structured notes, and long-term memories should live on your own hardware in open formats — accessible seamlessly from desktop and mobile without locking into a vendor cloud.
3. **Minimal hardware footprint**: A personal AI workspace should not require a heavy container stack or a large server. If it runs smoothly in ~70 MB of RAM, any laptop, entry-level VPS, or spare Android phone can host it effortlessly.

---

## Phase 1 (v0.1 – v0.4): The ~70 MB Foundation

Our earliest architectural choice proved to be the most durable: **eliminate every unnecessary runtime dependency**.

- **Zero external database**: Built directly on Node.js 22's native `node:sqlite` with FTS5 full-text search — zero C++ native addon compilation issues, single-file portability, and trivial backups.
- **Single-file server bundle**: Hono + `esbuild` compiles the entire backend into one ~5.8 MB `server.mjs`, keeping idle memory around **70 MB** with zero `node_modules` required in production deployments.
- **Obsidian-compatible `StudyVault/`**: Local notes and documents live as plain files. Any destructive write or edit requested by an AI triggers an explicit diff-approval card before touching disk.
- **On-demand ephemeral Python sandbox**: Zero idle RAM; spins up strictly on demand inside an isolated export directory with automatic timeout cleanup.

---

## Phase 2 (v0.5 – v0.8): Interactive UI, Cost Transparency & Pluggable Search

Once the core was rock-solid, we focused on lifting the experience beyond plain text streams:

### 1. Layered Interactive UI
After studying declarative UI approaches (OpenUI, LittlePress, and A2UI), we adopted a clean two-tier architecture:
- **Native declarative widgets**: Sliders linked to real-time plots, code steppers, structured comparisons, quizzes, flashcards, and Mermaid diagrams render natively inside the chat flow with consistent typography and low token overhead.
- **Offline sandbox fallback**: Complex custom simulations run inside a strict sandbox while rewriting common libraries (KaTeX, Chart.js, Three.js) to locally served `/sandbox-libs/` assets so offline/LAN clients render cleanly in milliseconds.

### 2. Transparent Cost & Cache-Friendly Context
- Added flexible per-provider currency/multiplier rules, automatic reference pricing lookup, and per-turn cost + prompt-cache savings badges.
- Reworked context management so users always see which turns remain in context, can generate or edit checkpoints manually without silently breaking prefix caches, and can assign dedicated helper models for summaries and titles.

### 3. Pluggable Web & Visual Search
Rather than hardcoding a single search vendor, we built a modular search layer supporting zero-key multi-source search, DeepSeek Search & visual search (including region-cropped reverse image search), Baidu Qianfan, Bocha, Tavily, and self-hosted SearXNG — all routed through an HMAC-signed server media proxy.

---

## Phase 3 (v0.9 – v0.11): The Discipline of Subtraction

This phase marked our most important product turning point.

As capabilities accumulated, the interface started feeling crowded. We paused feature work to perform a deliberate **UI subtraction pass**:

> **Refinement is not exposing every feature at once — it is keeping the primary canvas calm and focused while tucking power tools into clean, predictable controls.**

We removed redundant side-by-side comparison modals and low-frequency sidebar entries, tightened the composer bar to three uncluttered monochrome controls (`+`, Thinking, Web Search), and unified typography and theme customization across light and dark modes.

---

## Phase 4 (v0.12 – v0.13): Closing the Deep-Work Loop

With visual clutter cleared away, we concentrated on the high-frequency workflows that make a workspace genuinely indispensable:

1. **Lossless Math Quoting & Mobile Thumb Bar**: Built a DOM-to-LaTeX extractor so selecting rendered KaTeX formulas restores clean original LaTeX instead of garbled text; rendered inline math inside quote chips; and added a bottom thumb bar on mobile viewports that never collides with native OS copy menus.
2. **Full-Featured Inline Side-Threads**: Upgraded quick selection popups into persistent SQLite-backed side-threads with independent model switching, reasoning traces, file uploads, web search, edit/regenerate, and one-click quote-back into the main conversation.
3. **Thinking-Box Verification**: Integrated local Python compute verification and cross-model review directly inside the thinking menu, reporting status through an understated expandable badge.
4. **Zero-API-Cost Paged Vault Indexing**: Added local page-aware chunking and FTS5 indexing for PDF, Word, PPT, and Markdown files in `StudyVault/`, enabling `@` instant references, `[1] P.N` page-jump citations into the built-in viewer, and reverse quoting back into chat.
5. **Document Structural Audit & Visual Review**: Added automatic zero-cost structural checks on exported `.docx`/`.pptx`/`.xlsx`/PDF files, plus optional multimodal visual layout review and one-click revision.

---

## Phase 5 (v0.13 Public Release): From Personal Tool to Universal Release

After passing **54 full-stack automated E2E suites**, we prepared PocketGPT for public release:

- **Complete de-personalization & hygiene audit**: Stripped all personal paths, device-specific wording, hardcoded defaults, and opinionated hints; hardened `.gitignore` to protect keys and local artifacts.
- **Universal deployment**: Added one-click local launchers (Windows / macOS / Linux), multi-stage Docker & Compose support, and HTTPS reverse-proxy support (`POCKET_GPT_TRUST_PROXY`).
- **Open sharing under `MITNC-1.1`**: Published transparently as a **1% human taste (`@mahhl618`) × 99% AI tokens (`Antigravity`)** co-creation.
