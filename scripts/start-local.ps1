param(
  [int]$Port = 0,
  [switch]$Lan
)

$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
$NodeExe = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $NodeExe -and (Test-Path "C:\Program Files\nodejs\node.exe")) {
  $NodeExe = "C:\Program Files\nodejs\node.exe"
}
if (-not $NodeExe) {
  throw "未检测到 Node.js，请先安装 Node.js >= 22 (https://nodejs.org/)"
}

$nodeMajor = [int]((& $NodeExe -p "process.versions.node.split('.')[0]").Trim())
if ($nodeMajor -lt 22) {
  throw "当前 Node.js 主版本为 v$nodeMajor，PocketGPT 需要 Node.js >= 22（内置 node:sqlite）。"
}

$ServerEntry = Join-Path $Root "server\dist\server.mjs"
$WebIndex = Join-Path $Root "web\dist\index.html"

if (-not (Test-Path $ServerEntry) -or -not (Test-Path $WebIndex)) {
  Write-Host "[PocketGPT] 首次运行，正在安装依赖并构建前后端..." -ForegroundColor Cyan
  $PnpmCmd = (Get-Command pnpm.cmd -ErrorAction SilentlyContinue).Source
  if (-not $PnpmCmd -and (Test-Path "$env:APPDATA\npm\pnpm.cmd")) {
    $PnpmCmd = "$env:APPDATA\npm\pnpm.cmd"
  }
  if (-not $PnpmCmd) {
    $PnpmCmd = (Get-Command pnpm -ErrorAction SilentlyContinue).Source
  }
  if (-not $PnpmCmd) {
    throw "未检测到 pnpm，请先运行: corepack enable 或 npm install -g pnpm"
  }
  Push-Location $Root
  try {
    if (-not (Test-Path (Join-Path $Root "node_modules"))) {
      & $PnpmCmd install
      if ($LASTEXITCODE -ne 0) { throw "依赖安装失败" }
    }
    & $PnpmCmd build
    if ($LASTEXITCODE -ne 0) { throw "构建失败" }
  } finally {
    Pop-Location
  }
}

if ($Port -gt 0) {
  $env:PORT = "$Port"
} elseif (-not $env:PORT) {
  $env:PORT = "3080"
}

if ($Lan) {
  $env:HOST = "0.0.0.0"
} elseif (-not $env:HOST) {
  $env:HOST = "127.0.0.1"
}

Write-Host "[PocketGPT] 正在启动本地服务 (http://$($env:HOST):$($env:PORT))..." -ForegroundColor Green
& $NodeExe $ServerEntry
