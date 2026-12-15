$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root

$env:PYTHONPATH = "$Root\.deps;$Root\backend"
if (!(Test-Path "$Root\.deps\pytest")) {
    Write-Host "安装测试依赖..." -ForegroundColor Yellow
    python -m pip install --target "$Root\.deps" -r "$Root\requirements-dev.txt"
}
python -m pytest "$Root\backend\tests" -q
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host ""
Write-Host "后端测试通过。"
Write-Host "如需运行 UI 冒烟测试："
Write-Host "  1. python desktop.py --no-window"
Write-Host "  2. cd frontend; node scripts/smoke.mjs"
