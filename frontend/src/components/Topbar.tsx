import {
  AlertTriangle,
  Cable,
  Pause,
  Play,
  RefreshCw,
  SlidersHorizontal,
} from "lucide-react";
import type { PulseStatus, ViewId } from "../types";
import { cn, titleCaseState } from "../utils";

interface Props {
  view: ViewId;
  status: PulseStatus | null;
  paused: boolean;
  socketState: "connecting" | "open" | "closed";
  refreshing: boolean;
  onTogglePause: () => void;
  onRefresh: () => void;
  onConnect: () => void;
}

const TITLES: Record<ViewId, { title: string; subtitle: string }> = {
  monitor: {
    title: "监视台",
    subtitle: "实时读取目标内存，让变量像波形一样流动。",
  },
  flash: {
    title: "烧录与同步",
    subtitle: "烧录固件后自动载入 ELF 符号，立即开始观测。",
  },
  variables: {
    title: "变量库",
    subtitle: "浏览固件中的全局变量，像调试器一样读写内存。",
  },
  logs: {
    title: "会话日志",
    subtitle: "连接、采样与烧录的完整事件记录。",
  },
};

export function Topbar({
  view,
  status,
  paused,
  socketState,
  refreshing,
  onTogglePause,
  onRefresh,
  onConnect,
}: Props) {
  const heading = TITLES[view];
  const connected = Boolean(status?.connected);
  const target = status?.target;
  const showSampling = view === "monitor" && connected;

  return (
    <header className="topbar">
      <div className="topbar-heading">
        <div className="topbar-title-row">
          <h1>{heading.title}</h1>
          {connected && target ? (
            <span className="target-state">
              <span className="status-dot online" />
              {titleCaseState(target.state)}
            </span>
          ) : null}
        </div>
        <p>{heading.subtitle}</p>
      </div>

      <div className="topbar-actions">
        <span
          className={cn("socket-indicator", socketState === "open" && "ok")}
          title={`本地服务 WebSocket：${socketState}`}
        >
          <span className="socket-dot" />
          {socketState === "open" ? "实时通道" : socketState === "connecting" ? "连接中" : "已断开"}
        </span>

        <button
          type="button"
          className={cn(
            "connection-pill",
            connected && "connected",
            target?.generic && "warning",
          )}
          onClick={onConnect}
        >
          {target?.generic ? <AlertTriangle size={15} /> : <Cable size={15} />}
          <span>
            {status?.demo
              ? "演示模式"
              : connected
                ? target?.generic
                  ? "目标未识别"
                  : target?.partNumber || target?.name || "目标已连接"
                : "连接设备"}
          </span>
          <SlidersHorizontal size={13} className="pill-tail" />
        </button>

        {showSampling ? (
          <button
            type="button"
            className={cn("soft-button compact", paused && "is-paused")}
            onClick={onTogglePause}
          >
            {paused ? <Play size={14} /> : <Pause size={14} />}
            {paused ? "继续" : "暂停"}
          </button>
        ) : null}

        <button
          type="button"
          className="icon-button"
          onClick={onRefresh}
          title="刷新状态"
          aria-label="刷新状态"
        >
          <RefreshCw size={16} className={refreshing ? "spin" : undefined} />
        </button>
      </div>
    </header>
  );
}
