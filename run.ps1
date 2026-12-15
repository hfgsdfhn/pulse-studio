param([switch]$Console)

$ErrorActionPreference = "Stop"
$env:PYTHONUTF8 = "1"
$env:PYTHONIOENCODING = "utf-8"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root

# Friendly setup check: .deps is the project-local install created by setup.ps1.
if (!(Test-Path "$Root\.deps\uvicorn")) {
    $hasGlobal = $false
    try {
        python -c "import uvicorn" 2>$null
        $hasGlobal = ($LASTEXITCODE -eq 0)
    } catch { }
    if (!$hasGlobal) {
        Write-Host "首次运行，正在安装依赖..." -ForegroundColor Yellow
        & "$Root\setup.ps1"
    }
}

if (!(Test-Path "$Root\frontend\dist\index.html")) {
    Write-Host "前端尚未构建，正在构建..." -ForegroundColor Yellow
    Push-Location "$Root\frontend"
    try {
        if (!(Test-Path "node_modules")) { npm install }
        npm run build
    }
    finally {
        Pop-Location
    }
}

$python = (Get-Command python).Source
$pythonw = Join-Path (Split-Path $python) "pythonw.exe"

if (!$Console -and (Test-Path $pythonw)) {
    $desktopArg = '"' + (Join-Path $Root "desktop.py") + '"'
    $process = Start-Process -FilePath $pythonw -ArgumentList $desktopArg -WorkingDirectory $Root -WindowStyle Hidden -PassThru
    Start-Sleep -Seconds 2
    if (!$process.HasExited) {
        Write-Host "Pulse Studio 已启动。关闭窗口即可退出。" -ForegroundColor Green
        exit 0
    }
    Write-Host "后台启动失败，改用 Console 模式显示原因..." -ForegroundColor Yellow
}

python (Join-Path $Root "desktop.py")
