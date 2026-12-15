export type ViewId = "monitor" | "flash" | "variables" | "logs";

export type Mode = "idle" | "demo" | "hardware";

export interface ProbeInfo {
  id: string;
  name: string;
  vendor: string;
  board: string;
  kind: string;
}

export interface TargetInfo {
  name: string;
  partNumber: string;
  vendor: string;
  state: string;
  frequency: number;
  generic?: boolean;
}

export interface FirmwareInfo {
  token: string;
  name: string;
  size: number;
  sha256: string;
  format: string;
  uploadedAt: number;
  isElf: boolean;
  watchCount: number;
  variableCount: number;
  parseMs: number;
  parseError: string;
  machine: string;
  entry: string;
  truncated: boolean;
  synthetic?: boolean;
}

export interface FlashState {
  token: string;
  name: string;
  status: "idle" | "running" | "success" | "error";
  progress: number;
  message: string;
  startedAt: number;
  finishedAt: number;
}

export interface PulseStatus {
  mode: Mode;
  connected: boolean;
  demo: boolean;
  probe: ProbeInfo | null;
  target: TargetInfo | null;
  firmware: FirmwareInfo | null;
  watchCount: number;
  flash: FlashState;
  sampling: {
    lastReadMs: number;
    uptime: number;
  };
  serverTime: number;
  pyocd: boolean;
}

export interface TypeDetail {
  kind: string;
  size: number;
  label: string;
  signed: boolean;
  isConst?: boolean;
  reason?: string;
  count?: number;
  element?: TypeDetail;
  members?: Array<{ name: string; offset: number; type: TypeDetail }>;
  enumValues?: Record<string, number>;
  target?: TypeDetail;
}

export interface Variable {
  id: string;
  name: string;
  root: string;
  path: string[];
  address: number;
  addressHex: string;
  type: string;
  kind: string;
  size: number;
  writable: boolean;
  plottable: boolean;
  signed: boolean;
  unit: string;
  enumValues: Record<string, number> | null;
  source: string;
  typeDetail: TypeDetail;
  truncated?: boolean;
}

export interface VariablesResponse {
  items: Variable[];
  total: number;
  all: number;
  roots: Array<{ name: string; count: number }>;
  offset: number;
  limit: number;
  firmware: FirmwareInfo | null;
  truncated: boolean;
}

export interface SampleMessage {
  type: "samples";
  t: number;
  values: Record<string, number | string | boolean>;
  errors?: Record<string, string>;
}

export interface PulseEvent {
  type: "event";
  event: string;
  data: unknown;
  ts: number;
}

export interface LogItem {
  id: string;
  time: number;
  level: "info" | "success" | "warning" | "error";
  message: string;
  source?: string;
}

export interface ToastItem {
  id: string;
  kind: "success" | "error" | "info";
  title: string;
  message?: string;
}

export interface ChartSeries {
  id: string;
  label: string;
  shortLabel: string;
  color: string;
  unit: string;
  hidden: boolean;
  variable: Variable;
}

export type ReadValues = Record<string, number | string | boolean>;
