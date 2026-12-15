import { useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Braces,
  Cable,
  CheckCircle2,
  Clock3,
  Cpu,
  Database,
  FileCode2,
  FileUp,
  FlaskConical,
  Layers,
  RefreshCw,
  Sparkles,
  UploadCloud,
  Zap,
} from "lucide-react";
import type { FirmwareInfo, LogItem, PulseStatus } from "../types";
import {
  cn,
  formatBytes,
  formatClock,
  formatDateTime,
  timeAgo,
} from "../utils";

interface Props {
  status: PulseStatus | null;
  pendingFirmware: FirmwareInfo | null;
  uploading: boolean;
  events: LogItem[];
  onUpload: (file: File) => void;
  onFlash: (token: string, chipErase: boolean) => void;
  onOpenConnect: () => void;
  onSync: (token: string) => void;
  onDemo: () => void;
  onError: (message: string) => void;
}

export function FlashView({
  status,
  pendingFirmware,
  uploading,
  events,
  onUpload,
  onFlash,
  onOpenConnect,
  onSync,
  onDemo,
  onError,
}: Props) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [chipErase, setChipErase] = useState(false);
  const flash = status?.flash;
  const displayFirmware = pendingFirmware ?? status?.firmware ?? null;
  const running = flash?.status === "running";
  const connected = Boolean(status?.connected);
  const isDemo = Boolean(status?.demo);
  const genericTarget = Boolean(status?.target?.generic);

  const choose = (file: File | undefined) => {
    if (!file) return;
    const lower = file.name.toLowerCase();
    if (!/\.(elf|axf|out|hex|bin|ihex)$/.test(lower)) {
      onError("请选择 .elf / .axf / .out / .hex / .bin 固件文件");
      return;
    }
    onUpload(file);
  };

  const start = () => {
    if (!displayFirmware) {
      onError("请先导入固件");
      return;
    }
    onFlash(displayFirmware.token, chipErase);
  };

  const progress = Math.round((flash?.progress ?? 0) * 100);
  const stage =
    progress >= 100
      ? "完成"
      : progress >= 92
        ? "复位目标"
        : progress >= 72
          ? "校验数据"
          : progress >= 12
            ? "写入固件"
            : "擦除 Flash";

  const currentFirmwareSynced =
    displayFirmware &&
    status?.firmware &&
    displayFirmware.token === status.firmware.token &&
    displayFirmware.watchCount > 0;

  return (
    <div className="flash-layout fade-up">
      <div className="flash-main">
        <section className="panel flash-hero">
          <div className="flash-hero-head">
            <div>
              <span className="eyebrow">FIRMWARE &amp; SYMBOLS</span>
              <h2>烧录一次，变量即刻就绪</h2>
              <p>
                选择带调试信息的 ELF/AXF，烧录成功后自动重载符号表，
                变量地址、类型和曲线无需手工配置。
              </p>
            </div>
            <span className={cn("auto-sync-chip", connected ? "on" : "")}>
              <Sparkles size={13} />
              烧录后自动同步
            </span>
          </div>

          <input
            ref={inputRef}
            type="file"
            accept=".elf,.axf,.out,.hex,.bin,.ihex"
            hidden
            onChange={(event) => {
              choose(event.target.files?.[0]);
              event.currentTarget.value = "";
            }}
          />

          {!displayFirmware ? (
            <div
              className={cn("dropzone", dragging && "is-dragging", uploading && "is-busy")}
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                choose(event.dataTransfer.files?.[0]);
              }}
              onClick={() => inputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") inputRef.current?.click();
              }}
            >
              <span className="dropzone-icon">
                {uploading ? <RefreshCw size={24} className="spin" /> : <UploadCloud size={25} />}
              </span>
              <strong>{uploading ? "正在解析固件…" : "拖入固件，或点击选择文件"}</strong>
              <p>支持 .elf / .axf / .out（含 DWARF）· .hex / .bin（无符号时可手动补 ELF）</p>
              <span className="dropzone-cta">
                <FileUp size={14} />
                选择固件
              </span>
            </div>
          ) : (
            <div className="firmware-card">
              <div className="firmware-card-top">
                <span className="firmware-icon">
                  <FileCode2 size={23} />
                </span>
                <div className="firmware-title">
                  <div>
                    <h3 title={displayFirmware.name}>{displayFirmware.name}</h3>
                    <p>
                      {formatBytes(displayFirmware.size)}
                      <span className="dot-sep" />
                      SHA {displayFirmware.sha256.slice(0, 10)}
                      <span className="dot-sep" />
                      {formatDateTime(displayFirmware.uploadedAt)}
                    </p>
                  </div>
                  <div className="firmware-badges">
                    <span className={cn("format-badge", displayFirmware.format)}>
                      {displayFirmware.format.toUpperCase()}
                    </span>
                    {currentFirmwareSynced ? (
                      <span className="synced-badge">
                        <CheckCircle2 size={12} />
                        已同步
                      </span>
                    ) : null}
                  </div>
                </div>
                <button
                  type="button"
                  className="soft-button compact"
                  onClick={() => inputRef.current?.click()}
                  disabled={uploading}
                >
                  <RefreshCw size={13} className={uploading ? "spin" : undefined} />
                  更换
                </button>
              </div>

              <div className="firmware-stats">
                <div>
                  <span>
                    <Braces size={13} />
                    可观测变量
                  </span>
                  <strong>{displayFirmware.watchCount}</strong>
                </div>
                <div>
                  <span>
                    <Database size={13} />
                    全局符号
                  </span>
                  <strong>{displayFirmware.variableCount}</strong>
                </div>
                <div>
                  <span>
                    <Layers size={13} />
                    架构
                  </span>
                  <strong>{displayFirmware.machine.replace("EM_", "") || "ARM"}</strong>
                </div>
                <div>
                  <span>
                    <Clock3 size={13} />
                    解析耗时
                  </span>
                  <strong>{displayFirmware.parseMs} ms</strong>
                </div>
              </div>

              {displayFirmware.parseError ? (
                <div className="inline-alert warning">
                  <AlertTriangle size={16} />
                  <div>
                    <strong>没有可用的符号信息</strong>
                    <p>{displayFirmware.parseError}</p>
                  </div>
                </div>
              ) : null}

              <div className="firmware-actions">
                {displayFirmware.watchCount > 0 &&
                status?.firmware?.token !== displayFirmware.token ? (
                  <button
                    type="button"
                    className="soft-button"
                    onClick={() => onSync(displayFirmware.token)}
                  >
                    <RefreshCw size={14} />
                    仅同步变量
                  </button>
                ) : null}
                <span className="firmware-entry">ENTRY {displayFirmware.entry || "—"}</span>
              </div>
            </div>
          )}

          <div className="flash-options">
            <div className="flash-option">
              <div>
                <strong>整片擦除</strong>
                <p>更彻底，但会清除目标 Flash 中的全部数据</p>
              </div>
              <label className="switch">
                <input
                  type="checkbox"
                  checked={chipErase}
                  onChange={(event) => setChipErase(event.target.checked)}
                />
                <span />
              </label>
            </div>
            <div className="flash-option">
              <div>
                <strong>烧录后自动同步符号</strong>
                <p>无需重启软件，ELF 符号会立即刷新变量库</p>
              </div>
              <span className="locked-on">
                <CheckCircle2 size={13} />
                始终开启
              </span>
            </div>
          </div>

          <div className="flash-submit-row">
            <div className="flash-target-note">
              {isDemo ? (
                <>
                  <FlaskConical size={15} />
                  演示模式：将模拟一次完整的烧录流程
                </>
              ) : connected ? (
                <>
                  <Cpu size={15} />
                  目标 {status?.target?.partNumber || status?.target?.name} ·{" "}
                  {((status?.target?.frequency ?? 0) / 1_000_000).toFixed(1)} MHz SWD
                </>
              ) : (
                <>
                  <Cable size={15} />
                  尚未连接，烧录时会尝试自动连接调试器
                </>
              )}
            </div>
            <button
              type="button"
              className="primary-button flash-button"
              onClick={start}
              disabled={!displayFirmware || running || uploading || genericTarget}
            >
              {running ? (
                <span className="button-spinner" />
              ) : genericTarget ? (
                <AlertTriangle size={16} />
              ) : isDemo ? (
                <FlaskConical size={16} />
              ) : (
                <Zap size={16} />
              )}
              {running
                ? `烧录中 ${progress}%`
                : genericTarget
                  ? "请先选择具体目标"
                  : !connected && !isDemo
                    ? "连接并烧录"
                    : isDemo
                      ? "模拟烧录"
                      : "开始烧录"}
              {!running && !genericTarget ? <ArrowRight size={15} /> : null}
            </button>
          </div>
        </section>

        <section className={cn("panel progress-panel", flash?.status === "idle" && "is-muted")}>
          <div className="panel-heading">
            <div>
              <div className="panel-title-row">
                <h2>烧录进度</h2>
                {flash?.status === "success" ? (
                  <span className="state-chip success">SUCCESS</span>
                ) : flash?.status === "error" ? (
                  <span className="state-chip error">FAILED</span>
                ) : running ? (
                  <span className="state-chip running">RUNNING</span>
                ) : (
                  <span className="state-chip">IDLE</span>
                )}
              </div>
              <p>{flash?.name || "等待开始烧录"}</p>
            </div>
            <span className="progress-percent">{progress}%</span>
          </div>

          <div className="progress-track">
            <span
              className={cn(
                "progress-fill",
                flash?.status === "error" && "error",
                flash?.status === "success" && "success",
              )}
              style={{ width: `${Math.max(flash?.status === "idle" ? 0 : 2, progress)}%` }}
            />
          </div>

          <div className="progress-stages">
            {[
              { label: "擦除", at: 12 },
              { label: "写入", at: 72 },
              { label: "校验", at: 92 },
              { label: "复位运行", at: 100 },
            ].map((item, index) => {
              const done = progress >= item.at;
              const active =
                !done &&
                progress >= (index === 0 ? 0 : [12, 72, 92, 100][index - 1]);
              return (
                <div
                  key={item.label}
                  className={cn("progress-stage", done && "done", active && "active")}
                >
                  <span className="stage-dot">
                    {done ? <CheckCircle2 size={13} /> : <span />}
                  </span>
                  <span>{item.label}</span>
                </div>
              );
            })}
          </div>

          <div className="progress-message">
            {flash?.message || "导入固件后，点击“开始烧录”"}
          </div>

          {flash?.status === "error" ? (
            <div className="inline-alert error">
              <AlertTriangle size={16} />
              <p>{flash.message}</p>
            </div>
          ) : null}
        </section>

        <section className="panel sync-steps">
          <div className="panel-heading">
            <div>
              <h2>自动同步如何工作</h2>
              <p>调试器只负责访问内存，符号信息来自你的构建产物</p>
            </div>
          </div>
          <div className="step-row">
            <div className="step-item">
              <span className="step-index">01</span>
              <FileCode2 size={18} />
              <strong>读取 ELF</strong>
              <p>解析 DWARF 中的全局变量、类型、地址与结构体成员。</p>
            </div>
            <span className="step-arrow">
              <ArrowRight size={16} />
            </span>
            <div className="step-item">
              <span className="step-index">02</span>
              <Zap size={18} />
              <strong>SWD 烧录</strong>
              <p>pyOCD 擦除、写入并复位目标，不占用串口和固件代码。</p>
            </div>
            <span className="step-arrow">
              <ArrowRight size={16} />
            </span>
            <div className="step-item">
              <span className="step-index">03</span>
              <Braces size={18} />
              <strong>变量就绪</strong>
              <p>变量库自动刷新，选中的曲线立即开始采样。</p>
            </div>
          </div>
        </section>
      </div>

      <aside className="flash-side">
        <section className="panel side-connect-card">
          <div className="panel-heading compact">
            <div>
              <div className="panel-title-row">
                <h2>连接状态</h2>
                <span className={cn("status-dot", connected ? "online" : "offline")} />
              </div>
              <p>{isDemo ? "内置演示目标" : connected ? "SWD 在线" : "尚未连接"}</p>
            </div>
            <button type="button" className="icon-button small" onClick={onOpenConnect}>
              <Cable size={15} />
            </button>
          </div>
          {connected ? (
            <div className="side-target">
              <span className="side-target-icon">
                <Cpu size={20} />
              </span>
              <div>
                <strong>{status?.target?.partNumber || status?.target?.name}</strong>
                <p>
                  {isDemo ? "Demo Signal Model" : status?.probe?.name || "SWD Probe"}
                </p>
                <span className="target-voltage">
                  {isDemo ? "1.00 MHz" : `${((status?.target?.frequency ?? 0) / 1_000_000).toFixed(1)} MHz`}
                  <span className="dot-sep" />
                  {status?.target?.state?.toUpperCase()}
                </span>
              </div>
            </div>
          ) : (
            <div className="side-disconnected">
              <p>连接一个调试器后即可烧录并读取变量。</p>
              <div className="side-actions">
                <button type="button" className="soft-button" onClick={onOpenConnect}>
                  <Cable size={14} />
                  连接设备
                </button>
                <button type="button" className="text-button" onClick={onDemo}>
                  进入演示
                </button>
              </div>
            </div>
          )}
        </section>

        <section className="panel flash-log-card">
          <div className="panel-heading compact">
            <div>
              <h2>烧录日志</h2>
              <p>最近 {Math.min(events.length, 8)} 条事件</p>
            </div>
            <span className="log-live">
              <span />
              LIVE
            </span>
          </div>
          <div className="mini-log">
            {events.length === 0 ? (
              <div className="mini-log-empty">事件会在这里实时出现。</div>
            ) : (
              events.slice(0, 8).map((event) => (
                <div className="mini-log-row" key={event.id}>
                  <span className={cn("log-level-dot", event.level)} />
                  <span className="mini-log-time">{formatClock(event.time)}</span>
                  <span className="mini-log-message">{event.message}</span>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="panel recent-card">
          <div className="panel-heading compact">
            <div>
              <h2>本次会话</h2>
              <p>固件与符号状态</p>
            </div>
          </div>
          <div className="session-facts">
            <div>
              <span>当前固件</span>
              <strong title={status?.firmware?.name}>
                {status?.firmware?.name || "未加载"}
              </strong>
            </div>
            <div>
              <span>变量数量</span>
              <strong>{status?.firmware?.watchCount ?? 0}</strong>
            </div>
            <div>
              <span>最后烧录</span>
              <strong>
                {flash?.finishedAt ? timeAgo(flash.finishedAt) : "—"}
              </strong>
            </div>
          </div>
        </section>
      </aside>
    </div>
  );
}
