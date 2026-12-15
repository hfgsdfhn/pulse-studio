import {
  Activity,
  Braces,
  Cable,
  ChevronRight,
  Cpu,
  FileClock,
  Power,
  Radio,
  TerminalSquare,
} from "lucide-react";
import type { PulseStatus, ViewId } from "../types";
import { cn, truncateMiddle } from "../utils";

interface Props {
  view: ViewId;
  onView: (view: ViewId) => void;
  status: PulseStatus | null;
  onConnect: () => void;
  onDisconnect: () => void;
  onDemo: () => void;
}

const NAV = [
  { id: "monitor" as const, label: "监视台", icon: Activity },
  { id: "flash" as const, label: "烧录同步", icon: Cpu },
  { id: "variables" as const, label: "变量库", icon: Braces },
  { id: "logs" as const, label: "会话日志", icon: TerminalSquare },
];

export function Sidebar({
  view,
  onView,
  status,
  onConnect,
  onDisconnect,
  onDemo,
}: Props) {
  const firmware = status?.firmware;
  const connected = Boolean(status?.connected);
  const target = status?.target;
  const probe = status?.probe;

  return (
    <aside className="sidebar">
      <button className="brand" onClick={() => onView("monitor")} type="button">
        <span className="brand-mark" aria-hidden="true">
          <svg viewBox="0 0 32 32" fill="none">
            <path
              d="M5 17h5l2.4-6.4 3.5 12 2.6-8.2 1.9 4.4H27"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
        <span className="brand-type">
          <span className="brand-name">Pulse</span>
          <span className="brand-sub">STUDIO</span>
        </span>
      </button>

      <nav className="nav" aria-label="主导航">
        <div className="nav-caption">工作台</div>
        {NAV.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              className={cn("nav-item", view === item.id && "active")}
              onClick={() => onView(item.id)}
              title={item.label}
            >
              <Icon size={18} strokeWidth={1.8} />
              <span>{item.label}</span>
              {item.id === "variables" && firmware ? (
                <span className="nav-badge">{firmware.watchCount}</span>
              ) : null}
              {view === item.id ? <span className="nav-pip" /> : null}
            </button>
          );
        })}
      </nav>

      <div className="sidebar-spacer" />

      <button
        type="button"
        className="workspace-card"
        onClick={() => onView("flash")}
      >
        <div className="workspace-card-head">
          <span className="eyebrow">当前固件</span>
          <ChevronRight size={14} />
        </div>
        {firmware ? (
          <>
            <div className="workspace-file">
              <span className="file-glyph">
                <FileClock size={15} />
              </span>
              <span className="workspace-file-name" title={firmware.name}>
                {truncateMiddle(firmware.name, 24)}
              </span>
            </div>
            <div className="workspace-meta">
              <span>{firmware.watchCount} 个变量</span>
              <span className="dot-sep" />
              <span>{firmware.format.toUpperCase()}</span>
            </div>
          </>
        ) : (
          <div className="workspace-empty">
            <span className="empty-orb">
              <Cpu size={16} />
            </span>
            <div>
              <strong>尚未载入固件</strong>
              <p>导入 ELF 后即可观测</p>
            </div>
          </div>
        )}
      </button>

      <div className="device-card">
        <div className="device-card-head">
          <span className={cn("status-dot", connected ? "online" : "offline")} />
          <span className="device-title">
            {status?.demo ? "演示目标" : connected ? "调试器在线" : "未连接"}
          </span>
          {status?.demo ? <span className="demo-chip">DEMO</span> : null}
        </div>
        {connected ? (
          <>
            <div className="device-name">
              {target?.partNumber || target?.name || "Unknown target"}
            </div>
            <div className="device-meta">
              <Radio size={12} />
              <span>
                {status?.demo
                  ? "内置信号模型"
                  : probe?.name || "CMSIS-DAP"}
              </span>
            </div>
            <div className="device-actions">
              <button
                type="button"
                className="device-action"
                onClick={() => onView("logs")}
              >
                日志
              </button>
              <button
                type="button"
                className="device-action danger"
                onClick={onDisconnect}
              >
                <Power size={13} />
                断开
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="device-hint">
              连接 CMSIS-DAP / J-Link / ST-Link，通过 SWD 读取固件变量。
            </p>
            <div className="device-actions">
              <button type="button" className="device-connect" onClick={onConnect}>
                <Cable size={14} />
                连接设备
              </button>
              <button type="button" className="device-demo" onClick={onDemo}>
                演示
              </button>
            </div>
          </>
        )}
      </div>

      <div className="sidebar-foot">
        <span>Pulse Studio</span>
        <span>v1.0</span>
      </div>
    </aside>
  );
}
