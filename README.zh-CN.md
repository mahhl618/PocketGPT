<p align="center">
  <img src="./docs/assets/banner.svg" alt="PocketGPT — 极简自托管 AI 工作台" width="100%" />
</p>

<p align="center">
  <a href="./README.md">English</a> · <strong>简体中文</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-v0.13.0-111111.svg" alt="Version v0.13.0" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MITNC--1.1-red.svg" alt="License MITNC-1.1" /></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-%3E%3D%2022-339933.svg" alt="Node.js >= 22" /></a>
  <img src="https://img.shields.io/badge/RAM-~70%20MB-0ea5e9.svg" alt="~70 MB RAM" />
  <a href="#贡献者署名-credits"><img src="https://img.shields.io/badge/Co--Created-1%25%20Human%20%C2%B7%2099%25%20AI%20Tokens-6366f1.svg" alt="1% Human · 99% AI Tokens" /></a>
</p>

<p align="center">
  极简克制、超轻量自托管的个人 AI 学习与思考工作台。<br/>
  单文件后端 + Node.js 22 内置 <code>node:sqlite</code>，常驻内存仅约 <strong>70 MB</strong>——一台日常电脑、一台低配 VPS（Docker），甚至一台闲置安卓手机（Termux）都能开箱运行，所有数据 100% 留存在你自己的设备中。
</p>

<p align="center">
  <img src="./docs/assets/workspace-preview.svg" alt="PocketGPT 界面示意" width="96%" />
</p>

---

## 核心能力

| 模块 | 核心体验 |
| :--- | :--- |
| **无损公式引用与行内支线** | 划词引用自动完成 **KaTeX → 原始 LaTeX 无损还原**；输入框与历史消息行内渲染公式不割裂；支持多段引用栈、跳回原文与移动端底部拇指操作栏；不打断主线即可展开具备完整能力的**行内支线抽屉**（独立切换模型、思考过程、附件、联网搜索、编辑重发，一键总结引用回主线）。 |
| **思考箱交叉核验** | 将核验克制地收进思考弹出菜单，不堆砌多余按钮：支持**本地 Python 算力验算**与**跨模型交叉核验**两种模式，结果通过可展开徽章呈现。 |
| **零 API 成本本地知识库与页级索引** | 内置 Obsidian 兼容的 `StudyVault/` 工作区，支持 PDF / Word / PPT / Markdown 增量页级本地索引（**零 API Token 消耗**）；输入 `@` 快速引用本地文档或历史对话；回答附带 `[1] P.N` 页码角标，点击直跳内置万能预览器对应页并可「引用此页回聊天」。 |
| **动态交互视图与离线沙盒** | 结合声明式流式组件（OpenUI 滑块联动函数图、代码步进器、多维对比卡、随堂测验、Anki 闪卡与 Mermaid 图表）与离线安全沙盒兜底（内置本地 KaTeX / Chart.js / Three.js，离线环境同样流畅加载）。 |
| **文档交付校验与视觉审版** | 内置 `.docx` / `.xlsx` / `.pptx` / PDF 导出与零成本结构完整性校验，并支持按需调用多模态模型执行视觉审版与一键精修。 |
| **透明用量统计与缓存友好上下文** | 兼容 OpenAI / Google / Anthropic 及任意 OpenAI 兼容接口；每轮回复左下角展示估算费用与前缀缓存命中抵扣；支持透明的上下文轮数控制与手动/阈值前情摘要。 |
| **自由切换联网与以图搜图** | 支持零配置多源聚合（Bing / DuckDuckGo / Wikimedia）、DeepSeek Search 与视觉检索（以文搜图及框选以图搜图）、百度千帆、博查、Tavily 与自建 SearXNG，远程图片经服务端签名中转加载。 |
| **默认隐私安全红线** | 首次启动强制设置访问口令，`HttpOnly` 会话 Cookie + 防爆破限流；所有 API Key 经 **AES-256-GCM** 加密保存于私有目录，绝不回传前端、绝不进入同步目录；工作区路径以 `realpath` 严格隔离。 |

---

## 系统架构

```mermaid
flowchart LR
  subgraph Clients["多端访问"]
    PC["电脑浏览器"]
    Mob["手机浏览器 / WebView"]
    Bridge["可选：本地桥接 / 安卓轻量壳"]
  end

  subgraph Host["PocketGPT 单文件服务端 (~70 MB 内存)"]
    API["Hono + 静态 React 前端 (server.mjs)"]
    DB["Node 22 内置 node:sqlite + FTS5"]
    Vault["StudyVault/ (Obsidian 兼容 + 页级索引)"]
    Py["按需短时 Python 沙箱"]
  end

  subgraph Upstream["自由接入上游服务"]
    LLM["OpenAI / Google / Anthropic / 兼容聚合接口"]
    Search["多源联网与视觉检索 + 签名图片中转"]
    MCP["远程 HTTP / SSE MCP 插件"]
  end

  PC --> API
  Mob --> API
  Bridge --> API
  API <--> DB
  API <--> Vault
  API -. 按需拉起 .-> Py
  API <--> LLM
  API <--> Search
  API <--> MCP
```

---

## 快速开始

### 推荐：直接下载预构建成品包（零配置、免装环境）

无需安装 Git、pnpm，甚至无需安装 Node.js —— 前往 **[GitHub Releases](https://github.com/mahhl618/PocketGPT/releases/latest)** 下载对应系统的独立绿色包即可运行：

| 系统平台 | 下载文件 | 使用方式 |
| :--- | :--- | :--- |
| **Windows 10/11（64 位）** | `PocketGPT-*-win-x64-standalone.zip` | 解压后双击 `Start-PocketGPT.bat`（局域网共享点 `Start-PocketGPT-LAN.bat`） |
| **macOS（M 系列 / Intel）** | `PocketGPT-*-macos-arm64/x64-standalone.tar.gz` | 解压后运行 `Start-PocketGPT.command` |
| **Linux（x64）** | `PocketGPT-*-linux-x64-standalone.tar.gz` | 解压后运行 `./start-pocketgpt.sh`（加 `--lan` 允许局域网访问） |
| **全平台通用（已装 Node >= 22）** | `PocketGPT-*-portable.zip`（约 6 MB） | 免编译轻量包，解压直接运行启动脚本 |
| **安卓 Termux（自托管服务端）** | `PocketGPT-*-termux.tar.gz`（约 6 MB） | 解压至 `~/pocket-gpt` 后运行 `~/pocket-gpt/start-termux.sh` |
| **安卓轻量连接壳** | `PocketGPT-*-android-shell.apk` | 可选原生 WebView 客户端，用于连接你自托管的 PocketGPT 服务端 |

---

### 从源码构建 / Docker 部署

> **环境要求**：`Node.js >= 22`（使用内置 `node:sqlite`，无需 C++ 编译环境）；如需使用本地 Python 算力验算或脚本导出，安装 `python3` 即可（平时 0 MB 常驻内存，按需短时调用）。

### 方式一：单台电脑本地运行（Windows / macOS / Linux）

**Windows（PowerShell 一键启动，首次自动安装依赖并构建）：**
```powershell
git clone https://github.com/mahhl618/PocketGPT.git
cd PocketGPT
powershell -ExecutionPolicy Bypass -File .\scripts\start-local.ps1
```
*(默认仅本机监听 `http://127.0.0.1:3080`；如需局域网内其他设备访问，追加 `-Lan` 参数。)*

**macOS / Linux：**
```sh
git clone https://github.com/mahhl618/PocketGPT.git
cd PocketGPT
chmod +x ./scripts/start-local.sh
./scripts/start-local.sh        # 仅本机；加 --lan 允许局域网访问
```

**或使用 pnpm 手动构建启动：**
```sh
pnpm install
pnpm build
pnpm start
```

打开浏览器访问 `http://127.0.0.1:3080`，设置访问口令并在「设置」中添加你的模型接口即可使用。

---

### 方式二：Docker / 个人服务器（VPS）部署

仓库内置多阶段精简 [Dockerfile](./Dockerfile) 与 [docker-compose.yml](./docker-compose.yml)（内置 Node 22 + Python 3，非 root 运行，含健康检查）：

```sh
git clone https://github.com/mahhl618/PocketGPT.git
cd PocketGPT
docker compose up -d --build
```

默认数据持久化至 `./data` 目录（包含 SQLite 数据库、上传附件与 `StudyVault` 工作区）。

> **部署在 Nginx / Caddy / Cloudflare 等 HTTPS 反代后？**  
> 在 `.env` 或 `docker-compose.yml` 中将 `POCKET_GPT_TRUST_PROXY` 设为 `1`：服务端会按 `X-Forwarded-For` 执行登录限流，并在 HTTPS 反代下自动为会话 Cookie 启用 `Secure` 属性。详见 [.env.example](./.env.example)。

---

### 方式三：安卓手机（Termux）零依赖自托管

后端经 `esbuild` 打包为单个 `server.mjs`（约 5.8 MB，手机端无需安装 `node_modules`）：

1. 在电脑端执行打包推送脚本（自动识别单台已连接 USB 调试设备，也可传入序列号）：
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\scripts\deploy-phone.ps1
   ```
2. 手机端 Termux 常用命令：
   ```sh
   ~/pocket-gpt/start-termux.sh                                   # 后台启动（自动申请唤醒锁）
   cat ~/.pocket-gpt/server.log                                   # 查看局域网地址与运行日志
   kill "$(cat ~/.pocket-gpt/server.pid)" && rm -f ~/.pocket-gpt/server.pid   # 停止服务
   ```
3. **可选辅助工具**：
   - `scripts/pc-bridge.mjs`：电脑端本地安全桥接器，自动探测局域网/热点下的 PocketGPT 实例并核对专属指纹，通过 `http://localhost:3080` 无告警访问。
   - `android-shell/`：轻量 Android WebView 启动壳，支持实例指纹自动绑定与断线重连。

---

## 环境变量说明

完整配置模板见 [.env.example](./.env.example)：

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `PORT` | `3080` | HTTP 服务端口 |
| `HOST` | `0.0.0.0` | 监听地址（本地一键脚本默认 `127.0.0.1`） |
| `POCKET_GPT_DATA_DIR` | `~/.pocket-gpt/data` | SQLite 数据库与加密密钥目录 |
| `POCKET_GPT_UPLOADS_DIR` | `~/.pocket-gpt/uploads` | 上传附件存储目录 |
| `POCKET_GPT_VAULT_DIR` | `~/StudyVault` | Obsidian 兼容本地工作区目录 |
| `POCKET_GPT_PROXY_URL` | *(空，默认直连)* | 可选：服务端默认代理地址（如 `http://127.0.0.1:7890`） |
| `POCKET_GPT_TRUST_PROXY` | `0` | 设为 `1` 以适配 Nginx / Caddy / Cloudflare HTTPS 反向代理 |

---

## 设计思考与演进历程

PocketGPT 经历了十余个版本的真实使用、架构精简与持续做减法。完整的设计取舍与版本演进记录请见：

👉 **[设计思考与演进全记录（docs/EVOLUTION.zh-CN.md）](./docs/EVOLUTION.zh-CN.md)** · [English](./docs/EVOLUTION.md)

---

## 贡献者署名 (Credits)

> *“1% Inspiration, 99% Tokens.”*

- **1% 产品想法、体验审美与真实场景验收**：[@mahhl618](https://github.com/mahhl618)
- **99% 架构设计、全栈编码、调试与自动化测试（Tokens）**：**Antigravity**

---

## 许可协议 (License)

本项目采用 **[MIT + No Capture License (`MITNC-1.1`)](./LICENSE)**（源码可用协议 / Source-Available License）：

- 对个人、高校、独立开发者以及遵守公开研究原则的组织，享有与 MIT 同等的自由（可免费使用、修改、自托管、分发与商用，保留版权与许可声明即可）。
- 明确保留对实行非对称研究限制或前沿模型 VIP 封闭准入的排除方的全部权利（包括文本与数据挖掘权）。
- 完整条文以根目录 [`LICENSE`](./LICENSE) 为准。
