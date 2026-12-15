import type { LogItem, Variable } from "./types";

export const SERIES_COLORS = [
  "#5A4BFF",
  "#F26B4E",
  "#0E9F86",
  "#D89614",
  "#9B5DE5",
  "#E04F9A",
  "#2E90FA",
  "#6B7280",
  "#7C8A3E",
  "#C05A2B",
  "#0B8A9E",
  "#8B6BC7",
];

export function seriesColor(index: number): string {
  return SERIES_COLORS[index % SERIES_COLORS.length];
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10_240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) {
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function formatClock(ts: number | Date): string {
  const date = ts instanceof Date ? ts : new Date(ts * 1000);
  return date.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function formatDateTime(ts: number | Date): string {
  const date = ts instanceof Date ? ts : new Date(ts * 1000);
  return date.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function timeAgo(ts: number): string {
  const seconds = Math.max(0, Math.floor(Date.now() / 1000 - ts));
  if (seconds < 5) return "刚刚";
  if (seconds < 60) return `${seconds} 秒前`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟前`;
  return `${Math.floor(seconds / 3600)} 小时前`;
}

const numberFormat = new Intl.NumberFormat("zh-CN", {
  maximumFractionDigits: 0,
});

const decimalFormat = new Intl.NumberFormat("zh-CN", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 3,
});

export function formatNumber(value: number): string {
  const abs = Math.abs(value);
  if (!Number.isFinite(value)) return String(value);
  if (Number.isInteger(value)) {
    if (abs >= 1e12) return value.toExponential(3).replace("e+", "e");
    return numberFormat.format(value);
  }
  if (abs >= 1e12) return value.toExponential(3).replace("e+", "e");
  if (abs !== 0 && abs < 1e-9) return value.toExponential(2);
  if (abs >= 10_000) return numberFormat.format(value);
  if (abs >= 1000) {
    return value.toLocaleString("zh-CN", { maximumFractionDigits: 1 });
  }
  if (abs >= 100) {
    return value.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
  }
  if (abs >= 1) {
    return value.toLocaleString("zh-CN", { maximumFractionDigits: 3 });
  }
  if (abs >= 0.001) {
    return value.toLocaleString("zh-CN", { maximumFractionDigits: 4 });
  }
  return value.toExponential(2);
}

export function enumLabel(
  value: string | number | boolean | undefined,
  variable?: Variable | null,
): string | null {
  if (!variable?.enumValues || typeof value !== "number") return null;
  const match = Object.entries(variable.enumValues).find(
    ([, enumValue]) => enumValue === value,
  );
  return match?.[0] ?? null;
}

export function formatValue(
  value: string | number | boolean | undefined,
  variable?: Variable | null,
  options?: { withUnit?: boolean },
): string {
  if (value === undefined || value === null) return "—";
  let text: string;
  if (typeof value === "boolean") {
    text = value ? "开启" : "关闭";
  } else if (typeof value === "string") {
    if (/^-?\d+(\.\d+)?$/.test(value)) {
      text = formatNumber(Number(value));
    } else {
      text = value;
    }
  } else if (variable?.kind === "enum") {
    text = enumLabel(value, variable) ?? formatNumber(value);
  } else if (variable?.kind === "pointer") {
    text = `0x${Math.max(0, value).toString(16).toUpperCase().padStart(8, "0")}`;
  } else {
    text = formatNumber(value);
  }
  if (options?.withUnit && variable?.unit) return `${text} ${variable.unit}`;
  return text;
}

export function shortVariableName(variable: Variable): string {
  // Root + member names are short enough for the UI and avoid collisions
  // between variables such as imu.pitch and gimbal.pitch.
  return variable.name;
}

export function firmwareKey(firmware: { token?: string; watchCount?: number } | null | undefined): string {
  if (!firmware) return "none";
  return `${firmware.token ?? "none"}:${firmware.watchCount ?? 0}`;
}

const DEMO_PREFERRED = [
  "demo:motor.speed_rpm",
  "demo:motor.current_a",
  "demo:motor.torque_nm",
  "demo:imu.pitch_deg",
];

const REAL_PREFERRED = [
  /speed|rpm/i,
  /current|amp/i,
  /temperature|temp/i,
  /torque/i,
  /angle|pitch|roll|yaw/i,
  /voltage|volt|vin/i,
  /position|pos/i,
  /pressure/i,
];

export function defaultSelection(variables: Variable[], max = 4): string[] {
  const plottable = variables.filter((variable) => variable.plottable);
  if (!plottable.length) return [];
  const demo = DEMO_PREFERRED.filter((id) =>
    plottable.some((variable) => variable.id === id),
  );
  if (demo.length >= 2) return demo.slice(0, max);

  const picked: string[] = [];
  for (const pattern of REAL_PREFERRED) {
    for (const variable of plottable) {
      if (picked.length >= max) break;
      if (picked.includes(variable.id)) continue;
      if (pattern.test(variable.name)) picked.push(variable.id);
    }
  }
  for (const variable of plottable) {
    if (picked.length >= max) break;
    if (!picked.includes(variable.id)) picked.push(variable.id);
  }
  return picked;
}

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export function downloadText(filename: string, text: string): void {
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function logItem(
  message: string,
  level: LogItem["level"] = "info",
  source = "app",
): LogItem {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    time: Date.now() / 1000,
    level,
    message,
    source,
  };
}

export function titleCaseState(state: string | undefined): string {
  if (!state) return "UNKNOWN";
  return state.toUpperCase();
}

export function truncateMiddle(text: string, max = 32): string {
  if (text.length <= max) return text;
  const side = Math.floor((max - 1) / 2);
  return `${text.slice(0, side)}…${text.slice(-side)}`;
}
