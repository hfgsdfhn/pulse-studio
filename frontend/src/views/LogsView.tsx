import { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Info,
  Search,
  Server,
  Terminal,
  Trash2,
  XCircle,
} from "lucide-react";
import type { LogItem, PulseStatus } from "../types";
import {
  cn,
  formatClock,
  formatDuration,
  formatDateTime,
} from "../utils";

interface Props {
  status: PulseStatus | null;
  events: LogItem[];
  socketState: "connecting" | "open" | "closed";
  onClear: () => void;
  onExport: () => void;
}

type Filter = "all" | "info" | "success" | "warning" | "error";

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: "all", label: "全部" },
  { id: "info", label: "信息" },
  { id: "success", label: "成功" },
  { id: "warning", label: "警告" },
  { id: "error", label: "错误" },
];

export function LogsView({
  status,
  events,
  socketState,
  onClear,
  onExport,
}: Props) {
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return events.filter((event) => {
      if (filter !== "all" && event.level !== filter) return false;
      if (!needle) return true;
      return event.message.toLowerCase().includes(needle);
    });
  }, [events, filter, query]);

  const counts = useMemo(() => {
    const result = { info: 0, success: 0, warning: 0, error: 0 };
    for (const event of events) result[event.level] += 1;
    return result;
  }, [events]);

  return (
    <div className="logs-layout fade-up">
      <section className="panel logs-main">
        <div className="panel-heading logs-head">
          <div>
            <div className="panel-title-row">
              <h2>事件流</h2>
              <span className="count-chip">{events.length}</span>
            </div>
            <p>连接、采样、烧录与变量写入的本地记录</p>
          </div>
          <div className="logs-actions">
            <button type="button" className="soft-button compact" onClick={onExport}>
              <Download size={13} />
              导出
            </button>
            <button type="button" className="soft-button compact" onClick={onClear}>
              <Trash2 size={13} />
              清空
            </button>
          </div>
        </div>

        <div className="logs-toolbar">
          <div className="segmented small">
            {FILTERS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={cn(filter === item.id && "active")}
                onClick={() => setFilter(item.id)}
              >
                {item.label}
                {item.id !== "all" ? (
                  <span>{counts[item.id]}</span>
                ) : null}
              </button>
            ))}
          </div>
          <label className="search-field compact">
            <Search size={14} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="筛选日志内容"
            />
          </label>
        </div>

        {filtered.length === 0 ? (
          <div className="table-empty logs-empty">
            <span className="table-empty-icon">
              <Terminal size={24} />
            </span>
            <strong>暂无日志</strong>
            <p>连接设备、烧录固件或写入变量后，事件会出现在这里。</p>
          </div>
        ) : (
          <div className="log-stream">
            {filtered.map((event) => {
              const Icon =
                event.level === "success"
                  ? CheckCircle2
                  : event.level === "warning"
                    ? AlertTriangle
                    : event.level === "error"
                      ? XCircle
                      : Info;
              return (
                <div className={cn("log-row", event.level)} key={event.id}>
                  <span className="log-time">{formatClock(event.time)}</span>
                  <span className="log-icon">
                    <Icon size={14} />
                  </span>
                  <div className="log-copy">
                    <p>{event.message}</p>
                    <span>{event.source || "pulse"}</span>
                  </div>
                  <span className="log-badge">{event.level.toUpperCase()}</span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <aside className="logs-side">
        <section className="panel system-card">
          <div className="panel-heading compact">
            <div>
              <div className="panel-title-row">
                <h2>运行环境</h2>
                <span className={cn("status-dot", socketState === "open" ? "online" : "offline")} />
              </div>
              <p>Pulse Studio 本地服务</p>
            </div>
            <Server size={16} />
          </div>
          <div className="system-rows">
            <div>
              <span>WebSocket</span>
              <strong className={socketState === "open" ? "ok" : "warn"}>
                {socketState === "open" ? "已连接" : socketState === "connecting" ? "连接中" : "断开"}
              </strong>
            </div>
            <div>
              <span>pyOCD</span>
              <strong className={status?.pyocd ? "ok" : "warn"}>
                {status?.pyocd ? "就绪" : "未安装"}
              </strong>
            </div>
            <div>
              <span>会话模式</span>
              <strong>
                {status?.demo ? "演示" : status?.mode === "hardware" ? "硬件" : "空闲"}
              </strong>
            </div>
            <div>
              <span>运行时长</span>
              <strong>
                {formatDuration(status?.sampling.uptime ?? 0)}
              </strong>
            </div>
            <div>
              <span>最后读取</span>
              <strong>{(status?.sampling.lastReadMs ?? 0).toFixed(2)} ms</strong>
            </div>
            <div>
              <span>服务时间</span>
              <strong>{status ? formatClock(status.serverTime) : "—"}</strong>
            </div>
          </div>
        </section>

        <section className="panel context-card">
          <div className="panel-heading compact">
            <div>
              <h2>当前上下文</h2>
              <p>连接到本会话的固件</p>
            </div>
          </div>
          <div className="context-firmware">
            <span className="context-icon">
              <Terminal size={17} />
            </span>
            <div>
              <strong>{status?.firmware?.name || "未加载固件"}</strong>
              <p>
                {status?.firmware
                  ? `${status.firmware.watchCount} 个变量 · ${status.firmware.format.toUpperCase()}`
                  : "导入固件后显示符号信息"}
              </p>
            </div>
          </div>
          <div className="context-target">
            <span>目标</span>
            <strong>
              {status?.target?.partNumber || status?.target?.name || "—"}
            </strong>
          </div>
          <div className="context-target">
            <span>调试器</span>
            <strong>{status?.probe?.name || (status?.demo ? "Demo Model" : "—")}</strong>
          </div>
        </section>

        <section className="tip-card">
          <span className="tip-icon">i</span>
          <div>
            <strong>没有看到日志？</strong>
            <p>
              日志只保存在当前浏览器会话中。刷新页面不会丢失后端事件，
              但会更早地重新载入最近 8 条。
            </p>
          </div>
        </section>
      </aside>
    </div>
  );
}
