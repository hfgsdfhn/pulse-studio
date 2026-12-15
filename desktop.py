"""Pulse Studio desktop launcher.

The web UI and FastAPI backend are served on localhost, then shown in a native
WebView2 window (pywebview).  ``--browser`` opens the default browser instead;
``--no-window`` is useful for development and automated checks.
"""

from __future__ import annotations

import argparse
import http.server
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from pathlib import Path

IS_FROZEN = bool(getattr(sys, "frozen", False))

if IS_FROZEN:
    # PyInstaller one-file/one-dir: bundled assets live next to the extracted
    # package, while user data must live outside Program Files.
    RESOURCE_ROOT = Path(getattr(sys, "_MEIPASS", Path(sys.executable).resolve().parent))
    install_dir = Path(sys.executable).resolve().parent
    # A per-user install lives under %LOCALAPPDATA%\Programs and is writable.
    # Keeping the data next to the app also makes portable copies self-contained
    # and avoids Windows sandbox/AppContainer redirects for LocalAppData.
    candidates: list[Path] = [install_dir / "data"]
    local_app_data = os.environ.get("LOCALAPPDATA", "")
    user_profile = os.environ.get("USERPROFILE", "")
    if local_app_data:
        candidate = Path(local_app_data) / "PulseStudio"
        if install_dir not in candidate.parents and candidate != install_dir:
            candidates.append(candidate)
    if user_profile:
        candidate = Path(user_profile) / "AppData" / "Local" / "PulseStudio"
        if install_dir not in candidate.parents and candidate != install_dir:
            candidates.append(candidate)
    temp_candidate = Path(tempfile.gettempdir()) / "PulseStudio"
    if install_dir not in temp_candidate.parents and temp_candidate != install_dir:
        candidates.append(temp_candidate)
    if not candidates:
        candidates.append(Path(tempfile.gettempdir()) / "PulseStudio")
else:
    SOURCE_ROOT = Path(__file__).resolve().parent
    RESOURCE_ROOT = SOURCE_ROOT
    candidates = [SOURCE_ROOT / ".data"]
    for candidate in (SOURCE_ROOT / ".deps", SOURCE_ROOT / "backend"):
        if candidate.exists():
            sys.path.insert(0, str(candidate))


def _prepare_app_home(options: list[Path]) -> Path:
    """Pick a writable data directory.

    Normal Windows uses %LOCALAPPDATA%\\PulseStudio.  Some locked-down or
    sandboxed environments deny writes there; falling back to the user profile
    or %TEMP% keeps the packaged app usable instead of dying during startup.
    """
    for candidate in options:
        try:
            candidate.mkdir(parents=True, exist_ok=True)
            probe = candidate / ".write-test"
            probe.write_text("ok", encoding="utf-8")
            probe.unlink(missing_ok=True)
            return candidate
        except Exception:
            continue
    return options[0]


APP_HOME = _prepare_app_home(candidates)
# Always override: an inherited/stale PULSE_DATA_DIR must never redirect user
# data into the installation directory or a read-only location.
os.environ["PULSE_DATA_DIR"] = str(APP_HOME)
LOG_PATH = APP_HOME / "desktop.log"

# pythonw provides no stdout/stderr.  Uvicorn configures logging against them,
# and a None stream can otherwise abort the whole process before the UI opens.
if sys.stdout is None or sys.stderr is None:
    try:
        LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
        if sys.stdout is None:
            sys.stdout = open(
                LOG_PATH.parent / "desktop.out.log",
                "a",
                encoding="utf-8",
                buffering=1,
            )
        if sys.stderr is None:
            sys.stderr = open(
                LOG_PATH.parent / "desktop.err.log",
                "a",
                encoding="utf-8",
                buffering=1,
            )
    except Exception:
        pass


def log(message: str) -> None:
    """Log to a file so pythonw failures are still diagnosable."""
    stamp = time.strftime("%Y-%m-%d %H:%M:%S")
    try:
        LOG_PATH.parent.mkdir(parents=True, exist_ok=True)
        with LOG_PATH.open("a", encoding="utf-8") as handle:
            handle.write(f"[{stamp}] {message}\n")
    except Exception:
        pass
    if sys.stdout is not None:
        try:
            print(message, flush=True)
        except Exception:
            pass


def free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def wait_for_server(base_url: str, timeout: float = 20.0) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(f"{base_url}/api/health", timeout=1) as response:
                if response.status == 200:
                    return True
        except Exception:
            time.sleep(0.15)
    return False


class ServerThread:
    def __init__(self, port: int, log_level: str) -> None:
        import uvicorn

        self.server = uvicorn.Server(
            uvicorn.Config(
                "pulse.app:app",
                host="127.0.0.1",
                port=port,
                log_level=log_level,
                access_log=False,
            )
        )
        self.thread = threading.Thread(
            target=self.server.run,
            name="pulse-http",
            daemon=True,
        )

    def start(self) -> None:
        self.thread.start()

    def stop(self) -> None:
        self.server.should_exit = True
        self.thread.join(timeout=4)


class SplashServer:
    """Serve splash.html over HTTP so Chromium app mode renders it.

    Edge/Chrome app mode does not reliably render file:// pages; a tiny
    localhost HTTP server avoids that and lets the splash poll the real service.
    """

    class Handler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(RESOURCE_ROOT), **kwargs)

        def do_GET(self):
            if self.path.split("?", 1)[0] not in {"/splash.html", "/"}:
                self.send_error(404)
                return
            return super().do_GET()

        def log_message(self, *args):
            pass

    def __init__(self) -> None:
        self.httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), self.Handler)
        self.httpd.daemon_threads = True
        self.thread = threading.Thread(
            target=self.httpd.serve_forever,
            name="pulse-splash",
            daemon=True,
        )
        self.thread.start()

    @property
    def port(self) -> int:
        return int(self.httpd.server_address[1])

    def stop(self) -> None:
        try:
            self.httpd.shutdown()
        except Exception:
            pass
        try:
            self.httpd.server_close()
        except Exception:
            pass


def _find_chromium_browser() -> str | None:
    # Chrome's app mode is reliable with localhost.  Edge app mode is disabled
    # by some enterprise/sync policies (it opens a blank frame), so if Chrome is
    # not available we fall back to a normal browser window instead.
    candidates = [
        Path(os.environ.get("ProgramFiles", r"C:\Program Files"))
        / "Google/Chrome/Application/chrome.exe",
        Path(os.environ.get("LOCALAPPDATA", ""))
        / "Google/Chrome/Application/chrome.exe",
        Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"))
        / "Microsoft/Edge/Application/msedge.exe",
        Path(os.environ.get("ProgramFiles", r"C:\Program Files"))
        / "Microsoft/Edge/Application/msedge.exe",
    ]
    for candidate in candidates:
        if candidate.is_file():
            return str(candidate)
    return None


def launch_app_window(url: str) -> subprocess.Popen[bytes] | None:
    """Open a chromeless Edge/Chrome window backed by a private profile.

    This is more reliable than pythonnet/pywebview on minimal Python setups and
    still gives the app a native, address-bar-free window.  Using a dedicated
    profile ensures closing the window also closes this browser process (rather
    than handing the URL to an already-running browser and returning).
    """
    browser = _find_chromium_browser()
    if not browser:
        log("未找到可用于 app 窗口的 Chrome/Edge")
        return None
    if Path(browser).name.lower() == "msedge.exe":
        log("当前使用 Edge，app 窗口可能被企业策略禁用，改用普通浏览器窗口")
        return None
    log(f"使用浏览器：{browser}")
    profile = APP_HOME / "ui-profile"
    profile.mkdir(parents=True, exist_ok=True)
    args = [
        browser,
        f"--app={url}",
        "--window-size=1440,900",
        "--no-first-run",
        "--no-default-browser-check",
        "--no-proxy-server",
        "--disable-background-networking",
        "--disable-features=Translate,msEdgeSidebarV2",
        f"--user-data-dir={profile}",
    ]
    creationflags = 0x08000000 if sys.platform == "win32" else 0
    try:
        process = subprocess.Popen(
            args,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=creationflags,
        )
    except Exception as exc:
        log(f"启动浏览器失败：{exc}")
        return None
    log(f"浏览器进程 PID={process.pid}")
    time.sleep(0.9)
    code = process.poll()
    if code is not None:
        log(f"浏览器进程提前退出，退出码={code}")
        return None
    log(f"app 窗口已打开：{url}")
    return process


def wait_app_window(process: subprocess.Popen[bytes]) -> None:
    try:
        process.wait()
        log(f"浏览器进程已退出，退出码={process.returncode}")
    except KeyboardInterrupt:
        process.terminate()


def run_app_window(url: str) -> bool:
    process = launch_app_window(url)
    if process is None:
        return False
    wait_app_window(process)
    return True


def run_browser(url: str) -> None:
    # Use localhost for the default browser: common system proxy bypass lists
    # include localhost but not necessarily 127.0.0.1.
    browser_url = url.replace("127.0.0.1", "localhost")
    log(f"回退到默认浏览器：{browser_url}")
    webbrowser.open(browser_url)
    try:
        while True:
            time.sleep(0.8)
    except KeyboardInterrupt:
        pass


def main() -> int:
    parser = argparse.ArgumentParser(description="Pulse Studio")
    parser.add_argument("--browser", action="store_true", help="在默认浏览器中打开")
    parser.add_argument("--pywebview", action="store_true", help="强制使用 pywebview 原生窗口")
    parser.add_argument("--no-window", action="store_true", help="仅启动本地服务")
    parser.add_argument("--port", type=int, default=0, help="本地端口，0 表示自动选择")
    parser.add_argument("--verbose", action="store_true", help="显示后端调试日志")
    args = parser.parse_args()

    log(
        f"Pulse Studio 启动 frozen={IS_FROZEN} exe={sys.executable} "
        f"data={APP_HOME} resources={RESOURCE_ROOT}"
    )
    if not (RESOURCE_ROOT / "frontend" / "dist" / "index.html").exists():
        log("前端尚未构建，请运行 setup.ps1")
        return 2

    port = args.port or free_port()
    base_url = f"http://127.0.0.1:{port}"
    log(f"准备启动服务，端口 {port}")
    try:
        server = ServerThread(port, "info" if args.verbose else "warning")
    except ModuleNotFoundError as exc:
        log(f"缺少 Python 依赖：{exc.name}，请先运行 setup.ps1")
        return 2
    except Exception:
        log("创建 HTTP 服务失败：\n" + traceback.format_exc())
        return 2
    server.start()
    log(f"本地服务：{base_url}")

    try:
        # Open the window immediately with a polished splash page.  The splash
        # polls /api/health and navigates to the app when uvicorn is ready, so
        # the user gets feedback even when first-time imports take ~10 s.
        if (
            not args.no_window
            and not args.browser
            and not args.pywebview
            and sys.platform == "win32"
        ):
            splash_file = RESOURCE_ROOT / "splash.html"
            splash_server: SplashServer | None = None
            if splash_file.exists():
                try:
                    splash_server = SplashServer()
                    splash_url = (
                        f"http://127.0.0.1:{splash_server.port}/splash.html?api="
                        + urllib.parse.quote(base_url, safe="")
                    )
                except Exception as exc:
                    log(f"启动页服务失败：{exc}")
                    splash_server = None
                    splash_url = ""
                if splash_server is not None:
                    process = launch_app_window(splash_url)
                    if process is not None:
                        if wait_for_server(base_url, timeout=45):
                            log("本地服务就绪")
                        else:
                            log("本地服务启动超时，窗口会显示诊断信息")
                        wait_app_window(process)
                        splash_server.stop()
                        return 0
                    splash_server.stop()
                log("无法打开 app 窗口，回退到服务就绪后打开")

        if not wait_for_server(base_url, timeout=30):
            log("本地服务启动失败，请检查 Python 依赖是否安装完整。")
            server.stop()
            return 1

        if args.no_window:
            log(f"Pulse Studio API: {base_url}")
            try:
                while server.thread.is_alive():
                    time.sleep(0.35)
            except KeyboardInterrupt:
                pass
            return 0

        if args.browser:
            run_browser(base_url)
            return 0

        # If the splash path was unavailable, still prefer a Chromium app
        # window over a normal browser tab.
        if not args.pywebview and sys.platform == "win32":
            if run_app_window(base_url):
                return 0

        try:
            import webview
        except Exception:
            log("未安装 pywebview，改用默认浏览器")
            run_browser(base_url)
            return 0

        window = webview.create_window(
            "Pulse Studio",
            base_url,
            width=1440,
            height=900,
            min_size=(1120, 720),
            background_color="#F3F2ED",
            text_select=True,
        )
        # Keep the reference alive for the lifetime of the window.
        _ = window
        try:
            webview.start(debug=False, private_mode=False)
        except Exception as exc:
            log(f"pywebview 失败：{exc}")
            if not run_app_window(base_url):
                run_browser(base_url)
        return 0
    finally:
        server.stop()


if __name__ == "__main__":
    try:
        exit_code = main()
    except Exception:
        log("启动器异常：\n" + traceback.format_exc())
        exit_code = 1
    raise SystemExit(exit_code)
