$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root

Write-Host ""
Write-Host "Pulse Studio · 安装依赖" -ForegroundColor Cyan
Write-Host "----------------------------------------"

python --version
if ($LASTEXITCODE -ne 0) {
    throw "未找到 Python，请安装 Python 3.11+ 并加入 PATH。"
}

# Local target keeps the app portable and avoids polluting the user's global
# site-packages. desktop.py automatically adds this directory to sys.path.
if (!(Test-Path "$Root\.deps")) {
    New-Item -ItemType Directory -Path "$Root\.deps" | Out-Null
}

Write-Host "`n[1/3] 安装 Python 依赖到 .deps ..." -ForegroundColor Yellow
python -m pip install --upgrade --target "$Root\.deps" -r "$Root\requirements-dev.txt"

Write-Host "`n[2/3] 安装前端依赖 ..." -ForegroundColor Yellow
Push-Location "$Root\frontend"
try {
    npm install
    Write-Host "`n[3/3] 构建前端 ..." -ForegroundColor Yellow
    npm run build
}
finally {
    Pop-Location
}

Write-Host ""
Write-Host "安装完成。运行 .\run.ps1 启动 Pulse Studio。" -ForegroundColor Green
Write-Host ""
