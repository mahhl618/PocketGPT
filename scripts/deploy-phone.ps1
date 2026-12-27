param(
  [string]$Serial = ""
)

$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
$StageDir = Join-Path $Root "dist-phone"
$Archive = Join-Path $Root "pocket-gpt-bundle.tar.gz"

$NodeExe = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $NodeExe -and (Test-Path "C:\Program Files\nodejs\node.exe")) {
  $NodeExe = "C:\Program Files\nodejs\node.exe"
}
if (-not $NodeExe) { throw "未检测到 Node.js，请先安装 Node.js >= 22" }

$PnpmCmd = (Get-Command pnpm.cmd -ErrorAction SilentlyContinue).Source
if (-not $PnpmCmd -and (Test-Path "$env:APPDATA\npm\pnpm.cmd")) {
  $PnpmCmd = "$env:APPDATA\npm\pnpm.cmd"
}
if (-not $PnpmCmd) { $PnpmCmd = (Get-Command pnpm -ErrorAction SilentlyContinue).Source }
if (-not $PnpmCmd) { throw "未检测到 pnpm，请先安装 pnpm" }

Write-Host "[1/3] 正在电脑端编译前端与打包后端..." -ForegroundColor Cyan
Push-Location $Root
try {
  & $PnpmCmd --filter pocket-gpt-server build
  if ($LASTEXITCODE -ne 0) { throw "后端打包失败" }
  & $PnpmCmd --filter pocket-gpt-web build
  if ($LASTEXITCODE -ne 0) { throw "前端编译失败" }
} finally {
  Pop-Location
}

Write-Host "[2/3] 正在组装极简手机端发布包（零 node_modules 依赖）..." -ForegroundColor Cyan
if (Test-Path $StageDir) { Remove-Item -Recurse -Force $StageDir }
if (Test-Path $Archive) { Remove-Item -Force $Archive }
New-Item -ItemType Directory -Path (Join-Path $StageDir "web") -Force | Out-Null

Copy-Item (Join-Path $Root "server\dist\server.mjs") (Join-Path $StageDir "server.mjs")
Copy-Item -Recurse (Join-Path $Root "web\dist\*") (Join-Path $StageDir "web\")
$shContent = (Get-Content -Raw (Join-Path $Root "scripts\start-termux.sh")) -replace "`r`n", "`n"
[System.IO.File]::WriteAllText((Join-Path $StageDir "start-termux.sh"), $shContent, [System.Text.UTF8Encoding]::new($false))

tar -czf $Archive -C $StageDir .
$sizeMb = [Math]::Round((Get-Item $Archive).Length / 1MB, 2)
Write-Host "  -> 发布包体积: $sizeMb MB" -ForegroundColor Green

Write-Host "[3/3] 正在通过 ADB USB 反向本地通道推送并重启 Android Termux 服务端..." -ForegroundColor Cyan
$pushScript = Join-Path $Root "scripts\push-over-usb.mjs"
if ($Serial) {
  & $NodeExe $pushScript $Serial
} else {
  & $NodeExe $pushScript
}
