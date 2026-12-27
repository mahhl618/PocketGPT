<p align="center">
  <img src="./docs/assets/banner.svg" alt="PocketGPT — Minimalist Self-Hosted AI Workspace" width="100%" />
</p>

<p align="center">
  <strong>English</strong> · <a href="./README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-v0.13.0-111111.svg" alt="Version v0.13.0" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MITNC--1.1-red.svg" alt="License MITNC-1.1" /></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-%3E%3D%2022-339933.svg" alt="Node.js >= 22" /></a>
  <img src="https://img.shields.io/badge/RAM-~70%20MB-0ea5e9.svg" alt="~70 MB RAM" />
  <a href="#credits"><img src="https://img.shields.io/badge/Co--Created-1%25%20Human%20%C2%B7%2099%25%20AI%20Tokens-6366f1.svg" alt="1% Human · 99% AI Tokens" /></a>
</p>

<p align="center">
  A calm, minimalist, ultra-lightweight self-hosted AI workspace for deep reading, research, and study.<br/>
  Powered by a single-file Node.js 22 backend with built-in <code>node:sqlite</code> (~70 MB idle RAM) — runs cleanly on a PC, a low-spec VPS (Docker), or even a spare Android phone (Termux), keeping 100% of your data on your own hardware.
</p>

<p align="center">
  <img src="./docs/assets/workspace-preview.svg" alt="PocketGPT Workspace Preview" width="96%" />
</p>

---

## Key Capabilities

| Area | Highlights |
| :--- | :--- |
| **Lossless Quote & Inline Side-Threads** | Select any text or rendered math formula with automatic **KaTeX → raw LaTeX** restoration; multi-quote stacks with source jump-back; touch-friendly mobile thumb action bar; and full **inline side-threads** (independent model switcher, reasoning trace, attachments, web search, edit/regenerate, and 1-click quote back to the main thread). |
| **Thinking-Box Cross-Verification** | Built cleanly inside the thinking popover without cluttering the toolbar: supports **local Python compute verification** and **cross-model review**, surfaced via an expandable verification badge. |
| **Zero-API-Cost Local Vault & Paged Indexing** | Obsidian-compatible `StudyVault/` workspace with incremental page-level indexing for PDF, Word, PPT, and Markdown (**zero API token cost**). Type `@` to reference local notes or past messages; page-anchored citations (`[1] P.N`) jump straight into the built-in universal file viewer with 1-click quote-back. |
| **Interactive UI + Offline Sandbox** | Declarative streaming UI primitives (OpenUI sliders, interactive math plots, code steppers, comparison grids, quizzes, flashcards, and Mermaid diagrams) paired with an offline sandbox fallback bundling local KaTeX, Chart.js, and Three.js. |
| **Document Audit & Visual Review** | Built-in `.docx` / `.xlsx` / `.pptx` / PDF export with zero-cost structural integrity checks, plus optional multimodal visual layout review and one-click refinement. |
| **Cost Transparency & Cache-Friendly Context** | Compatible with OpenAI, Google, Anthropic, and any OpenAI-compatible endpoint. Displays per-turn estimated cost and prompt-cache savings alongside transparent context window controls and manual/threshold summarization. |
| **Pluggable Web & Visual Search** | Freely choose between zero-key multi-source search (Bing / DuckDuckGo / Wikimedia), DeepSeek Search & visual search (text-to-image and region image-to-image), Baidu Qianfan, Bocha, Tavily, or self-hosted SearXNG, with HMAC-signed server-side image proxying. |
| **Privacy & Security by Default** | Mandatory passcode setup on first launch, `HttpOnly` session cookies with login rate-limiting, **AES-256-GCM** encrypted API keys stored strictly outside synced folders, and `realpath`-enforced vault isolation. |

---

## Architecture

```mermaid
flowchart LR
  subgraph Clients["Client Devices"]
    PC["Desktop Browser"]
    Mob["Mobile Browser / WebView"]
    Bridge["Optional LAN Bridge / Android Shell"]
  end

  subgraph Host["PocketGPT Single-File Server (~70 MB RAM)"]
    API["Hono + Static React UI (server.mjs)"]
    DB["Node 22 Built-in node:sqlite + FTS5"]
    Vault["StudyVault/ (Obsidian Compatible + Paged Index)"]
    Py["On-Demand Ephemeral Python Sandbox"]
  end

  subgraph Upstream["Pluggable Upstream Services"]
    LLM["OpenAI / Google / Anthropic / Compat APIs"]
    Search["Web & Visual Search + Signed Media Proxy"]
    MCP["Remote HTTP / SSE MCP Servers"]
  end

  PC --> API
  Mob --> API
  Bridge --> API
  API <--> DB
  API <--> Vault
  API -. on-demand .-> Py
  API <--> LLM
  API <--> Search
  API <--> MCP
```

---

## Quick Start

### Recommended: Download Prebuilt Release (Zero Setup)

No Git, no pnpm, and no Node.js installation required — download the standalone package for your OS from **[GitHub Releases](https://github.com/mahhl618/PocketGPT/releases/latest)**:

| Platform | Package | How to Run |
| :--- | :--- | :--- |
| **Windows 10/11 (64-bit)** | `PocketGPT-*-win-x64-standalone.zip` | Unzip and double-click `Start-PocketGPT.bat` (or `Start-PocketGPT-LAN.bat` for LAN) |
| **macOS (Apple Silicon / Intel)** | `PocketGPT-*-macos-arm64/x64-standalone.tar.gz` | Extract and run `Start-PocketGPT.command` |
| **Linux (x64)** | `PocketGPT-*-linux-x64-standalone.tar.gz` | Extract and run `./start-pocketgpt.sh` (add `--lan` for LAN) |
| **Any OS (Node >= 22 installed)** | `PocketGPT-*-portable.zip` (~6 MB) | Unzip and run `Start-PocketGPT.bat` or `./start-pocketgpt.sh` |
| **Android Termux (Self-Host)** | `PocketGPT-*-termux.tar.gz` (~6 MB) | Extract into `~/pocket-gpt` and run `~/pocket-gpt/start-termux.sh` |
| **Android Companion Shell** | `PocketGPT-*-android-shell.apk` | Optional lightweight WebView client to connect to your self-hosted server |

---

### Build from Source / Docker

> **Requirements**: `Node.js >= 22` (uses built-in `node:sqlite`, zero native C++ build toolchain). Optional `python3` enables on-demand sandbox computation and script-based exports (0 MB idle RAM).

### Option 1: Local PC (Windows / macOS / Linux)

**Windows (PowerShell — auto-installs and builds on first run):**
```powershell
git clone https://github.com/mahhl618/PocketGPT.git
cd PocketGPT
powershell -ExecutionPolicy Bypass -File .\scripts\start-local.ps1
```
*(Binds to `127.0.0.1:3080` by default; pass `-Lan` to expose on your local network.)*

**macOS / Linux:**
```sh
git clone https://github.com/mahhl618/PocketGPT.git
cd PocketGPT
chmod +x ./scripts/start-local.sh
./scripts/start-local.sh        # localhost only; add --lan for LAN access
```

**Or manually with pnpm:**
```sh
pnpm install
pnpm build
pnpm start
```

Open `http://127.0.0.1:3080`, set your passcode, and add any model provider in **Settings**.

---

### Option 2: Docker / Personal VPS

A multi-stage [Dockerfile](./Dockerfile) and [docker-compose.yml](./docker-compose.yml) (Node 22 + Python 3, non-root user, health check) are included:

```sh
git clone https://github.com/mahhl618/PocketGPT.git
cd PocketGPT
docker compose up -d --build
```

Persistent data (SQLite DB, uploads, and `StudyVault`) is stored in `./data`.

> **Behind an HTTPS reverse proxy (Nginx / Caddy / Cloudflare)?**  
> Set `POCKET_GPT_TRUST_PROXY=1` in `.env` or `docker-compose.yml` so rate-limiting uses `X-Forwarded-For` and session cookies automatically enable the `Secure` flag over HTTPS. See [.env.example](./.env.example).

---

### Option 3: Android Termux (Zero-Dependency Single Bundle)

The backend compiles into a single self-contained `server.mjs` (~5.8 MB, no `node_modules` required on the phone).

1. Build and push over ADB USB from your PC (auto-detects a single connected device, or pass a serial):
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\deploy-phone.ps1
   ```
2. Common Termux commands:
   ```sh
   ~/pocket-gpt/start-termux.sh                                   # start in background
   cat ~/.pocket-gpt/server.log                                   # check LAN URLs & logs
   kill "$(cat ~/.pocket-gpt/server.pid)" && rm -f ~/.pocket-gpt/server.pid   # stop
   ```
3. **Optional companion utilities**:
   - `scripts/pc-bridge.mjs`: Localhost bridge with instance-fingerprint verification for seamless `http://localhost:3080` desktop access over LAN/hotspot.
   - `android-shell/`: Minimal Android WebView launcher with automatic fingerprint pinning and reconnect.

---

## Environment Variables

See [.env.example](./.env.example) for the full template:

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `3080` | HTTP server port |
| `HOST` | `0.0.0.0` | Bind address (`127.0.0.1` in local startup scripts) |
| `POCKET_GPT_DATA_DIR` | `~/.pocket-gpt/data` | SQLite database and encrypted secrets directory |
| `POCKET_GPT_UPLOADS_DIR` | `~/.pocket-gpt/uploads` | Uploaded attachments directory |
| `POCKET_GPT_VAULT_DIR` | `~/StudyVault` | Obsidian-compatible local workspace directory |
| `POCKET_GPT_PROXY_URL` | *(empty — direct)* | Optional default outbound proxy URL (e.g. `http://127.0.0.1:7890`) |
| `POCKET_GPT_TRUST_PROXY` | `0` | Set to `1` behind Nginx / Caddy / Cloudflare HTTPS reverse proxies |

---

## Design Philosophy & Evolution

PocketGPT evolved through thirteen iterations of real-world usage, architectural simplification, and deliberate UI subtraction. Read the full design chronicle here:

👉 **[Design & Evolution Chronicle (docs/EVOLUTION.md)](./docs/EVOLUTION.md)** · [简体中文版](./docs/EVOLUTION.zh-CN.md)

---

## Credits

> *“1% Inspiration, 99% Tokens.”*

- **1% Product Vision, UX Taste & Real-World Verification**: [@mahhl618](https://github.com/mahhl618)
- **99% Architecture, Implementation & Automated Testing (Tokens)**: **Antigravity**

---

## License

Licensed under the **[MIT + No Capture License (`MITNC-1.1`)](./LICENSE)** (Source-Available License):

- Free to use, copy, modify, self-host, distribute, and commercialize for individuals, universities, independent developers, and organizations that do not engage in asymmetric research restrictions or VIP frontier gating.
- Reserves all rights (including text and data mining) against Excluded Parties as defined in [`LICENSE`](./LICENSE).
