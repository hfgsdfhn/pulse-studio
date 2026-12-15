$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
Set-Location $Root

$env:PYTHONPATH = "$Root\.deps;$Root\backend"
$python = (Get-Command python).Source

Write-Host "==> Clean previous output" -ForegroundColor Cyan
Remove-Item -Recurse -Force "$Root\build", "$Root\dist" -ErrorAction SilentlyContinue

Write-Host "==> PyInstaller one-folder build" -ForegroundColor Cyan
$args = @(
    "-m", "PyInstaller",
    "--noconfirm", "--clean",
    "--name", "PulseStudio",
    "--windowed", "--onedir",
    "--icon", "$Root\assets\pulse.ico",
    "--version-file", "$Root\packaging\version_info.txt",
    "--add-data", "$Root\frontend\dist;frontend/dist",
    "--add-data", "$Root\splash.html;.",
    "--paths", "$Root\backend",
    "--collect-all", "pyocd",
    "--collect-all", "cmsis_pack_manager",
    "--collect-all", "libusb_package",
    "--collect-all", "capstone",
    "--hidden-import", "pulse.app",
    "--hidden-import", "uvicorn.logging",
    "--hidden-import", "uvicorn.loops.auto",
    "--hidden-import", "uvicorn.loops.asyncio",
    "--hidden-import", "uvicorn.protocols.http.auto",
    "--hidden-import", "uvicorn.protocols.http.h11_impl",
    "--hidden-import", "uvicorn.protocols.websockets.auto",
    "--hidden-import", "uvicorn.protocols.websockets.websockets_impl",
    "--hidden-import", "uvicorn.lifespan.on",
    "--copy-metadata", "pyocd",
    "--copy-metadata", "cmsis-pack-manager",
    "--copy-metadata", "uvicorn",
    "--copy-metadata", "fastapi",
    "--exclude-module", "webview",
    "--exclude-module", "pythonnet",
    "--exclude-module", "clr_loader",
    "--exclude-module", "PySide6",
    "--exclude-module", "tkinter",
    "--exclude-module", "matplotlib",
    "--exclude-module", "numpy",
    "--exclude-module", "pandas",
    "--exclude-module", "PIL",
    "--exclude-module", "pytest",
    "--exclude-module", "playwright",
    "--distpath", "$Root\dist",
    "--workpath", "$Root\build",
    "--specpath", "$Root",
    "$Root\desktop.py"
)
& $python @args
if ($LASTEXITCODE -ne 0) { throw "PyInstaller failed" }

Write-Host "==> Inno Setup installer" -ForegroundColor Cyan
$iscc = $env:ISCC_PATH
if (!$iscc -or !(Test-Path $iscc)) {
    $candidates = @(
        "$PSScriptRoot\..\..\tools\innosetup\app\ISCC.exe",
        "C:\Program Files (x86)\Inno Setup 6\ISCC.exe",
        "C:\Program Files\Inno Setup 6\ISCC.exe"
    )
    $iscc = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
}
if (!$iscc) { throw "未找到 ISCC.exe，请安装 Inno Setup 或设置 ISCC_PATH。" }
& $iscc "/Qp" "$Root\packaging\PulseStudio.iss"
if ($LASTEXITCODE -ne 0) { throw "Inno Setup failed" }

Write-Host "`nDone:" -ForegroundColor Green
Get-ChildItem "$Root\dist\installer" | Select-Object Name, Length
