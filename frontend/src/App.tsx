import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { api, ApiError } from "./api";
import { AddVariableModal } from "./components/AddVariableModal";
import { ConnectModal } from "./components/ConnectModal";
import { Sidebar } from "./components/Sidebar";
import { Toasts } from "./components/Toasts";
import { Topbar } from "./components/Topbar";
import { WriteModal } from "./components/WriteModal";
import { usePulseSocket } from "./hooks/usePulseSocket";
import type {
  ChartSeries,
  FirmwareInfo,
  LogItem,
  PulseEvent,
  PulseStatus,
  ReadValues,
  SampleMessage,
  ToastItem,
  Variable,
  ViewId,
} from "./types";
import {
  defaultSelection,
  downloadText,
  formatValue,
  logItem,
  seriesColor,
  shortVariableName,
} from "./utils";
import { FlashView } from "./views/FlashView";
import { LogsView } from "./views/LogsView";
import { MonitorView } from "./views/MonitorView";
import { VariablesView } from "./views/VariablesView";
import type { RealtimeChartHandle } from "./components/RealtimeChart";

const MAX_SERIES = 12;
const SPARK_POINTS = 36;

function numeric(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function firmwareKeyOf(status: PulseStatus | null): string {
  const firmware = status?.firmware;
  if (!firmware || !firmware.watchCount) return "none";
  return `${firmware.token}:${firmware.watchCount}`;
}

export default function App() {
  const [status, setStatus] = useState<PulseStatus | null>(null);
  const [variables, setVariables] = useState<Variable[]>([]);
  const [view, setView] = useState<ViewId>("monitor");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [hz, setHz] = useState(() => {
    const stored = Number(localStorage.getItem("pulse.hz"));
    return Number.isFinite(stored) && stored >= 1 && stored <= 200 ? stored : 20;
  });
  const [windowSec, setWindowSec] = useState(20);
  const [independent, setIndependent] = useState(true);
  const [paused, setPaused] = useState(false);
  const [latest, setLatest] = useState<ReadValues>({});
  const [sparks, setSparks] = useState<Record<string, number[]>>({});
  const [events, setEvents] = useState<LogItem[]>([]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [connectOpen, setConnectOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [writeId, setWriteId] = useState<string | null>(null);
  const [pendingFirmware, setPendingFirmware] = useState<FirmwareInfo | null>(null);
  const [uploading, setUploading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [actualHz, setActualHz] = useState(0);
  const [rateBars, setRateBars] = useState<number[]>([]);
  const [socketState, setSocketState] = useState<"connecting" | "open" | "closed">(
    "connecting",
  );

  const latestRef = useRef<ReadValues>({});
  const sparksRef = useRef<Record<string, number[]>>({});
  const sampleTimesRef = useRef<number[]>([]);
  const sampleVersionRef = useRef(0);
  const renderedVersionRef = useRef(0);
  const seriesRef = useRef<ChartSeries[]>([]);
  const variablesRef = useRef<Variable[]>([]);
  const selectedRef = useRef<string[]>([]);
  const chartRef = useRef<RealtimeChartHandle | null>(null);
  const fwKeyRef = useRef("none");
  const defaultsKeyRef = useRef("none");
  const demoBootRef = useRef(false);
  const flashToastRef = useRef("");
  const toastTimers = useRef<number[]>([]);

  variablesRef.current = variables;
  selectedRef.current = selectedIds;

  const pushToast = useCallback(
    (kind: ToastItem["kind"], title: string, message?: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((current) => [...current.slice(-1), { id, kind, title, message }]);
      const timer = window.setTimeout(() => {
        setToasts((current) => current.filter((item) => item.id !== id));
      }, 4600);
      toastTimers.current.push(timer);
    },
    [],
  );

  const pushLog = useCallback(
    (message: string, level: LogItem["level"] = "info", source = "desktop") => {
      setEvents((current) => [logItem(message, level, source), ...current].slice(0, 260));
    },
    [],
  );

  useEffect(() => {
    return () => {
      toastTimers.current.forEach((timer) => window.clearTimeout(timer));
    };
  }, []);

  const refreshStatus = useCallback(async (silent = true) => {
    if (!silent) setRefreshing(true);
    try {
      const next = await api.status();
      setStatus(next);
      return next;
    } catch {
      return null;
    } finally {
      if (!silent) setRefreshing(false);
    }
  }, []);

  const onSamples = useCallback((message: SampleMessage) => {
    latestRef.current = { ...latestRef.current, ...message.values };
    // Use the server's sample timestamp, not the browser arrival time: the
    // Windows event loop may deliver snapshots in small bursts and arrival
    // jitter should not distort the measured rate.
    const sampleMs = message.t * 1000;
    sampleTimesRef.current.push(sampleMs);
    if (sampleTimesRef.current.length > 1200) {
      sampleTimesRef.current.splice(0, sampleTimesRef.current.length - 1200);
    }
    sampleVersionRef.current += 1;
    for (const item of seriesRef.current) {
      const value = numeric(message.values[item.id]);
      if (value === null) continue;
      const array = sparksRef.current[item.id] ?? [];
      array.push(value);
      if (array.length > SPARK_POINTS) array.splice(0, array.length - SPARK_POINTS);
      sparksRef.current[item.id] = array;
    }
    chartRef.current?.ingest(message.t, message.values);
  }, []);

  const handleEvent = useCallback(
    (event: PulseEvent) => {
      const data = event.data as Record<string, unknown> | undefined;
      if (event.event === "log" && data) {
        const level = String(data.level ?? "info") as LogItem["level"];
        const message = String(data.message ?? "");
        if (message) pushLog(message, level, "device");
        return;
      }
      if (event.event === "flash.progress" && data) {
        const flash = data as unknown as PulseStatus["flash"];
        setStatus((current) => (current ? { ...current, flash } : current));
        if (flash.status === "success") {
          const key = `${flash.token}:success:${flash.finishedAt}`;
          if (flashToastRef.current !== key) {
            flashToastRef.current = key;
            pushToast("success", "烧录完成", `${flash.name} 已运行，正在同步符号`);
          }
        } else if (flash.status === "error") {
          const key = `${flash.token}:error:${flash.finishedAt}`;
          if (flashToastRef.current !== key) {
            flashToastRef.current = key;
            pushToast("error", "烧录失败", flash.message);
          }
        }
        return;
      }
      if (event.event === "session.changed" && data) {
        setStatus(data as unknown as PulseStatus);
        return;
      }
      if (event.event === "firmware.changed") {
        void refreshStatus();
        return;
      }
      if (event.event === "sampling.error" && data) {
        const message = String(data.message ?? "");
        if (message) pushLog(message, "warning", "sampler");
      }
    },
    [pushLog, pushToast, refreshStatus],
  );

  const onHello = useCallback(
    (helloStatus: PulseStatus, initialEvents: PulseEvent[]) => {
      setStatus(helloStatus);
      const logs: LogItem[] = [];
      for (const event of initialEvents) {
        if (event.event === "log") {
          const data = event.data as { level?: string; message?: string };
          if (data?.message) {
            logs.push(
              logItem(
                data.message,
                (data.level as LogItem["level"]) ?? "info",
                "device",
              ),
            );
          }
        }
      }
      if (logs.length) {
        setEvents((current) => {
          const seen = new Set(
            current.map((item) => `${Math.round(item.time)}:${item.message}`),
          );
          const fresh = logs
            .reverse()
            .filter((item) => !seen.has(`${Math.round(item.time)}:${item.message}`));
          return [...fresh, ...current].slice(0, 260);
        });
      }
    },
    [],
  );

  const socket = usePulseSocket({
    onHello,
    onSamples,
    onEvent: handleEvent,
  });

  // Initial status + auto demo (useful for screenshots and UI exploration).
  useEffect(() => {
    let cancelled = false;
    api
      .status()
      .then(async (initial) => {
        if (cancelled) return;
        setStatus(initial);
        if (
          !demoBootRef.current &&
          new URLSearchParams(window.location.search).get("demo") === "1" &&
          !initial.connected
        ) {
          demoBootRef.current = true;
          try {
            const next = await api.demo();
            if (!cancelled) setStatus(next);
          } catch {
            // Demo is optional; the connection panel remains available.
          }
        }
      })
      .catch((error) => {
        pushToast(
          "error",
          "无法连接本地服务",
          error instanceof Error ? error.message : undefined,
        );
      });
    return () => {
      cancelled = true;
    };
  }, [pushToast]);

  // A light status poll keeps latency, target state and flash progress fresh even
  // if a WebSocket event is missed.
  useEffect(() => {
    const timer = window.setInterval(() => {
      void refreshStatus();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [refreshStatus]);

  // Load the symbol table whenever the active firmware changes.
  const currentFwKey = firmwareKeyOf(status);
  useEffect(() => {
    if (!status?.firmware || !status.firmware.watchCount) {
      setVariables([]);
      return;
    }
    let cancelled = false;
    setVariables([]);
    api
      .allVariables()
      .then((result) => {
        if (!cancelled) setVariables(result.items);
      })
      .catch((error) => {
        if (!cancelled) {
          pushToast(
            "error",
            "变量加载失败",
            error instanceof Error ? error.message : undefined,
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [status?.firmware?.token, status?.firmware?.watchCount, pushToast]);

  // Reset chart buffers and selection when the firmware identity changes.
  useEffect(() => {
    const key = currentFwKey;
    if (key === fwKeyRef.current) return;
    fwKeyRef.current = key;
    defaultsKeyRef.current = "none";
    setVariables([]);
    setSelectedIds([]);
    setHidden(new Set());
    setLatest({});
    setSparks({});
    setActualHz(0);
    latestRef.current = {};
    sparksRef.current = {};
    sampleTimesRef.current = [];
    chartRef.current?.clear();
  }, [currentFwKey]);

  // Choose a few sensible defaults once per firmware, after the table arrives.
  useEffect(() => {
    if (currentFwKey === "none" || variables.length === 0) return;
    if (defaultsKeyRef.current === currentFwKey) return;
    defaultsKeyRef.current = currentFwKey;
    setSelectedIds(defaultSelection(variables, 4));
  }, [variables, currentFwKey]);

  // Push samples into the chart subscription.
  useEffect(() => {
    socket.subscribe(
      selectedIds,
      hz,
      paused || !status?.connected || selectedIds.length === 0,
    );
  }, [selectedIds.join("|"), hz, paused, status?.connected, socket.subscribe]);

  // Throttled React updates: the chart itself is updated imperatively at wire
  // rate, while labels and sparklines refresh at a comfortable 7 Hz.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (sampleVersionRef.current === renderedVersionRef.current) return;
      renderedVersionRef.current = sampleVersionRef.current;
      setLatest(latestRef.current);
      const nextSparks: Record<string, number[]> = {};
      for (const [key, values] of Object.entries(sparksRef.current)) {
        nextSparks[key] = values.slice(-SPARK_POINTS);
      }
      setSparks(nextSparks);

      const now = Date.now();
      const recent = sampleTimesRef.current.filter((time) => now - time < 3000);
      sampleTimesRef.current = recent;
      // Use a short window so changing the rate in the UI is reflected
      // quickly instead of being diluted by the previous sample rate.
      const rateSamples = recent.filter((time) => now - time < 1600);
      if (rateSamples.length > 2) {
        const span = (rateSamples[rateSamples.length - 1] - rateSamples[0]) / 1000;
        const measured = span > 0.25 ? (rateSamples.length - 1) / span : 0;
        setActualHz(measured);
      } else if (!status?.connected) {
        setActualHz(0);
      }

      const bucketMs = 250;
      const bucketCount = 12;
      const buckets = new Array(bucketCount).fill(0);
      const bucketStart = now - bucketMs * bucketCount;
      for (const time of recent) {
        if (time < bucketStart) continue;
        const index = Math.min(
          bucketCount - 1,
          Math.floor((time - bucketStart) / bucketMs),
        );
        buckets[index] += 1;
      }
      const max = Math.max(1, ...buckets);
      setRateBars(buckets.map((count) => 18 + (count / max) * 82));
    }, 140);
    return () => window.clearInterval(timer);
  }, [status?.connected]);

  useEffect(() => {
    localStorage.setItem("pulse.hz", String(hz));
  }, [hz]);

  const series: ChartSeries[] = useMemo(() => {
    const map = new Map(variables.map((variable) => [variable.id, variable]));
    return selectedIds
      .map((id) => map.get(id))
      .filter((variable): variable is Variable => Boolean(variable))
      .map((variable, index) => ({
        id: variable.id,
        label: variable.name,
        shortLabel: shortVariableName(variable),
        color: seriesColor(index),
        unit: variable.unit,
        hidden: hidden.has(variable.id),
        variable,
      }));
  }, [variables, selectedIds, hidden]);
  seriesRef.current = series;

  const writeVariable = writeId
    ? variables.find((variable) => variable.id === writeId) ?? null
    : null;

  useEffect(() => {
    if (!writeId || latestRef.current[writeId] !== undefined) return;
    api
      .read([writeId])
      .then((result) => {
        if (result.values[writeId] !== undefined) {
          latestRef.current = { ...latestRef.current, ...result.values };
          setLatest(latestRef.current);
        }
      })
      .catch(() => undefined);
  }, [writeId]);

  const addSeries = useCallback(
    (ids: string[]) => {
      const map = new Map(variablesRef.current.map((variable) => [variable.id, variable]));
      setSelectedIds((current) => {
        const next = [...current];
        for (const id of ids) {
          if (next.includes(id)) continue;
          const variable = map.get(id);
          if (!variable || !variable.plottable) continue;
          if (next.length >= MAX_SERIES) {
            pushToast("info", "曲线数量已达上限", `最多同时观测 ${MAX_SERIES} 个变量`);
            break;
          }
          next.push(id);
        }
        return next;
      });
    },
    [pushToast],
  );

  const removeSeries = useCallback((id: string) => {
    setSelectedIds((current) => current.filter((item) => item !== id));
    setHidden((current) => {
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  }, []);

  const toggleHidden = useCallback((id: string) => {
    setHidden((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const openAdd = useCallback(() => {
    if (variablesRef.current.length === 0) {
      pushToast("info", "还没有可观测变量", "请先在“烧录同步”中导入带调试信息的 ELF/AXF");
      setView("flash");
      return;
    }
    setAddOpen(true);
  }, [pushToast]);

  const connect = useCallback(
    (next: PulseStatus) => {
      setStatus(next);
      pushToast(
        "success",
        next.demo ? "已进入演示模式" : "调试器已连接",
        next.demo
          ? "使用内置电机与 IMU 模型生成实时信号"
          : next.target?.partNumber || next.target?.name,
      );
      pushLog(
        next.demo
          ? "进入演示模式"
          : `已连接 ${next.target?.partNumber || next.target?.name || "目标"}`,
        "success",
        "session",
      );
    },
    [pushLog, pushToast],
  );

  const enterDemo = useCallback(async () => {
    try {
      const next = await api.demo();
      connect(next);
      setView("monitor");
    } catch (error) {
      pushToast(
        "error",
        "无法进入演示模式",
        error instanceof Error ? error.message : undefined,
      );
    }
  }, [connect, pushToast]);

  const disconnect = useCallback(async () => {
    try {
      const next = await api.disconnect();
      setStatus(next);
      setPaused(false);
      pushToast("info", "已断开目标");
      pushLog("与目标断开连接", "warning", "session");
    } catch (error) {
      pushToast(
        "error",
        "断开失败",
        error instanceof Error ? error.message : undefined,
      );
    }
  }, [pushLog, pushToast]);

  const upload = useCallback(
    async (file: File) => {
      setUploading(true);
      try {
        const info = await api.uploadFirmware(file);
        setPendingFirmware(info);
        const next = await api.status();
        setStatus(next);
        if (info.parseError) {
          pushToast(
            "info",
            "固件已导入",
            info.isElf ? info.parseError : "该格式不含符号，可烧录但无法曲线观测",
          );
          pushLog(info.parseError, "warning", "firmware");
        } else {
          pushToast(
            "success",
            "符号已解析",
            `${info.name} · ${info.watchCount} 个可观测变量`,
          );
          pushLog(
            `${info.name} 已导入，发现 ${info.watchCount} 个变量`,
            "success",
            "firmware",
          );
        }
      } catch (error) {
        pushToast(
          "error",
          "固件导入失败",
          error instanceof ApiError ? error.message : "请检查文件格式",
        );
      } finally {
        setUploading(false);
      }
    },
    [pushLog, pushToast],
  );

  const startFlash = useCallback(
    async (token: string, chipErase: boolean) => {
      try {
        const target = status?.target;
        const flash = await api.flash({
          token,
          chipErase,
          probeId: status?.probe?.id ?? null,
          target: target?.name ?? null,
          frequency: target?.frequency || 4_000_000,
          autoConnect: true,
        });
        setStatus((current) => (current ? { ...current, flash } : current));
        pushToast("info", "烧录任务已开始", "进度会实时显示在下方");
        pushLog("烧录任务已提交", "info", "flash");
      } catch (error) {
        pushToast(
          "error",
          "无法开始烧录",
          error instanceof Error ? error.message : undefined,
        );
      }
    },
    [pushLog, pushToast, status?.probe?.id, status?.target],
  );

  const sync = useCallback(
    async (token: string) => {
      try {
        const info = await api.syncFirmware(token);
        setPendingFirmware(info);
        await refreshStatus();
        pushToast("success", "变量已同步", `${info.watchCount} 个可观测变量`);
        pushLog(`${info.name} 符号已同步`, "success", "firmware");
      } catch (error) {
        pushToast(
          "error",
          "同步失败",
          error instanceof Error ? error.message : undefined,
        );
      }
    },
    [pushLog, pushToast, refreshStatus],
  );

  const manualRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const next = await api.status();
      setStatus(next);
      if (next.firmware?.watchCount && firmwareKeyOf(next) === currentFwKey) {
        const result = await api.allVariables();
        setVariables(result.items);
      }
      pushToast("info", "状态已刷新");
    } catch (error) {
      pushToast(
        "error",
        "刷新失败",
        error instanceof Error ? error.message : undefined,
      );
    } finally {
      setRefreshing(false);
    }
  }, [currentFwKey, pushToast]);

  const exportCsv = useCallback(() => {
    const csv = chartRef.current?.exportCsv();
    if (!csv || csv.split("\n").length <= 1) {
      pushToast("info", "暂时没有可导出的数据");
      return;
    }
    downloadText(`pulse-${new Date().toISOString().slice(0, 19).replace(/:/g, "-")}.csv`, csv);
    pushToast("success", "CSV 已导出");
  }, [pushToast]);

  const onWritten = useCallback(
    (variable: Variable, value: number | string | boolean) => {
      latestRef.current = { ...latestRef.current, [variable.id]: value };
      setLatest(latestRef.current);
      pushToast(
        "success",
        "写入成功",
        `${variable.name} = ${formatValue(value, variable, { withUnit: true })}`,
      );
      pushLog(
        `写入 ${variable.name} = ${formatValue(value, variable)}`,
        "success",
        "debugger",
      );
    },
    [pushLog, pushToast],
  );

  useEffect(() => {
    setSocketState(socket.state);
  }, [socket.state]);

  const viewContent = (() => {
    if (!status) {
      return (
        <div className="boot-panel">
          <span className="boot-spinner" />
          <strong>正在连接本地服务</strong>
          <p>准备 SWD 工作台…</p>
        </div>
      );
    }
    if (view === "flash") {
      return (
        <FlashView
          status={status}
          pendingFirmware={pendingFirmware}
          uploading={uploading}
          events={events}
          onUpload={upload}
          onFlash={startFlash}
          onOpenConnect={() => setConnectOpen(true)}
          onSync={sync}
          onDemo={enterDemo}
          onError={(message) => pushToast("error", message)}
        />
      );
    }
    if (view === "variables") {
      return (
        <VariablesView
          status={status}
          variables={variables}
          selectedIds={selectedIds}
          latest={latest}
          onAdd={addSeries}
          onRemove={removeSeries}
          onWrite={(id) => setWriteId(id)}
        />
      );
    }
    if (view === "logs") {
      return (
        <LogsView
          status={status}
          events={events}
          socketState={socketState}
          onClear={() => setEvents([])}
          onExport={() => {
            const text = events
              .slice()
              .reverse()
              .map((event) => `[${new Date(event.time * 1000).toISOString()}] [${event.level}] ${event.message}`)
              .join("\n");
            downloadText("pulse-session.log", text);
          }}
        />
      );
    }
    return (
      <MonitorView
        status={status}
        variables={variables}
        series={series}
        latest={latest}
        sparks={sparks}
        hidden={hidden}
        hz={hz}
        windowSec={windowSec}
        independent={independent}
        paused={paused}
        actualHz={actualHz}
        rateBars={rateBars}
        readingLatency={status.sampling.lastReadMs}
        chartRef={chartRef}
        onHz={(next) => setHz(Math.max(1, Math.min(200, next)))}
        onWindow={setWindowSec}
        onIndependent={setIndependent}
        onPause={() => setPaused((current) => !current)}
        onAdd={openAdd}
        onExport={exportCsv}
        onToggleHidden={toggleHidden}
        onRemove={removeSeries}
        onWrite={(id) => setWriteId(id)}
        onConnect={() => setConnectOpen(true)}
        onDemo={enterDemo}
      />
    );
  })();

  return (
    <div className="app-shell">
      <Sidebar
        view={view}
        onView={setView}
        status={status}
        onConnect={() => setConnectOpen(true)}
        onDisconnect={disconnect}
        onDemo={enterDemo}
      />
      <div className="workspace">
        <Topbar
          view={view}
          status={status}
          paused={paused}
          socketState={socketState}
          refreshing={refreshing}
          onTogglePause={() => setPaused((current) => !current)}
          onRefresh={manualRefresh}
          onConnect={() => setConnectOpen(true)}
        />
        <main className="content">
          <div className="page-inner">
            {status?.target?.generic ? (
              <div className="target-warning">
                <AlertTriangle size={16} />
                <div>
                  <strong>目标芯片未识别，当前是通用 Cortex-M</strong>
                  <p>
                    这种模式可以尝试读内存，但 pyOCD 没有 Flash 算法，烧录不会真正写入，
                    读到的变量也可能来自未初始化的 RAM。请断开后重新连接，手动选择{" "}
                    <code>stm32h723xx</code>（或你的具体型号）。
                  </p>
                </div>
                <button
                  type="button"
                  className="soft-button compact"
                  onClick={() => setConnectOpen(true)}
                >
                  重新选择目标
                </button>
              </div>
            ) : null}
            {viewContent}
          </div>
        </main>
      </div>

      <ConnectModal
        open={connectOpen}
        status={status}
        onClose={() => setConnectOpen(false)}
        onConnected={connect}
        onDisconnected={() => {
          void refreshStatus();
          setPaused(false);
        }}
        onDemo={enterDemo}
        onError={(message) => pushToast("error", "连接失败", message)}
      />

      <AddVariableModal
        open={addOpen}
        variables={variables}
        selectedIds={selectedIds}
        max={MAX_SERIES}
        onClose={() => setAddOpen(false)}
        onAdd={addSeries}
      />

      <WriteModal
        open={Boolean(writeId && writeVariable)}
        variable={writeVariable}
        latest={latest}
        mode={status?.mode ?? "idle"}
        onClose={() => setWriteId(null)}
        onWritten={onWritten}
        onError={(message) => pushToast("error", "写入失败", message)}
      />

      <Toasts
        items={toasts}
        onDismiss={(id) =>
          setToasts((current) => current.filter((item) => item.id !== id))
        }
      />

    </div>
  );
}
