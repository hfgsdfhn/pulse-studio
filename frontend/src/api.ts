import type {
  FirmwareInfo,
  FlashState,
  ProbeInfo,
  PulseStatus,
  ReadValues,
  VariablesResponse,
  Variable,
} from "./types";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
    });
  } catch (error) {
    throw new ApiError(
      error instanceof Error ? error.message : "无法连接到本地服务",
    );
  }
  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }
  if (!response.ok) {
    const message =
      payload && typeof payload === "object" && "error" in payload
        ? String((payload as { error: unknown }).error)
        : `请求失败（${response.status}）`;
    throw new ApiError(message, response.status);
  }
  return payload as T;
}

export const api = {
  status: () => request<PulseStatus>("/api/status"),

  probes: () =>
    request<{ items: ProbeInfo[]; pyocd: boolean }>("/api/probes"),

  targets: () => request<{ items: string[] }>("/api/targets"),

  connect: (probeId: string | null, target: string | null, frequency: number) =>
    request<PulseStatus>("/api/connect", {
      method: "POST",
      body: JSON.stringify({ probeId, target, frequency }),
    }),

  disconnect: () =>
    request<PulseStatus>("/api/disconnect", { method: "POST" }),

  demo: () => request<PulseStatus>("/api/demo", { method: "POST" }),

  uploadFirmware: async (file: File): Promise<FirmwareInfo> => {
    let response: Response;
    try {
      response = await fetch(
        `/api/firmware/upload?filename=${encodeURIComponent(file.name)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: file,
        },
      );
    } catch (error) {
      throw new ApiError(
        error instanceof Error ? error.message : "固件上传失败",
      );
    }
    const text = await response.text();
    const payload = text ? JSON.parse(text) : null;
    if (!response.ok) {
      throw new ApiError(
        payload?.error ?? `固件上传失败（${response.status}）`,
        response.status,
      );
    }
    return payload as FirmwareInfo;
  },

  syncFirmware: (token: string) =>
    request<FirmwareInfo>(`/api/firmware/${encodeURIComponent(token)}/sync`, {
      method: "POST",
    }),

  variables: (params?: {
    q?: string;
    root?: string;
    offset?: number;
    limit?: number;
  }) => {
    const search = new URLSearchParams();
    if (params?.q) search.set("q", params.q);
    if (params?.root) search.set("root", params.root);
    if (params?.offset) search.set("offset", String(params.offset));
    search.set("limit", String(params?.limit ?? 1000));
    return request<VariablesResponse>(`/api/variables?${search.toString()}`);
  },

  allVariables: async (): Promise<VariablesResponse> => {
    const first = await api.variables({ limit: 1000 });
    if (first.total <= first.items.length) return first;
    const items: Variable[] = [...first.items];
    for (let offset = first.items.length; offset < first.total && offset < 5000; offset += 1000) {
      const page = await api.variables({ offset, limit: 1000 });
      items.push(...page.items);
      if (page.items.length === 0) break;
    }
    return { ...first, items };
  },

  read: (ids: string[]) =>
    request<{ t: number; values: ReadValues; errors: Record<string, string> }>(
      "/api/read",
      {
        method: "POST",
        body: JSON.stringify({ ids }),
      },
    ),

  write: (id: string, value: string | number | boolean, halt = true) =>
    request<{ id: string; name: string; value: number | string | boolean; type: string }>(
      "/api/write",
      {
        method: "POST",
        body: JSON.stringify({ id, value, halt }),
      },
    ),

  flash: (options: {
    token: string;
    chipErase?: boolean;
    probeId?: string | null;
    target?: string | null;
    frequency?: number;
    autoConnect?: boolean;
  }) =>
    request<FlashState>("/api/flash", {
      method: "POST",
      body: JSON.stringify({
        token: options.token,
        chipErase: options.chipErase ?? false,
        probeId: options.probeId ?? null,
        target: options.target ?? null,
        frequency: options.frequency ?? 4_000_000,
        autoConnect: options.autoConnect ?? true,
      }),
    }),

  target: (action: "halt" | "resume" | "reset") =>
    request<Record<string, unknown>>(`/api/target/${action}`, {
      method: "POST",
    }),

  events: () =>
    request<{ items: Array<{ event: string; data: unknown; ts: number }> }>(
      "/api/events",
    ),
};

export function websocketUrl(): string {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${window.location.host}/ws`;
}
