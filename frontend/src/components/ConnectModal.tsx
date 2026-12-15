import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Cable,
  CheckCircle2,
  Cpu,
  FlaskConical,
  RefreshCw,
  Usb,
  Zap,
} from "lucide-react";
import { api, ApiError } from "../api";
import type { ProbeInfo, PulseStatus } from "../types";
import { cn } from "../utils";
import { Modal } from "./Modal";

interface Props {
  open: boolean;
  status: PulseStatus | null;
  onClose: () => void;
  onConnected: (status: PulseStatus) => void;
  onDisconnected: () => void;
  onDemo: () => void;
  onError: (message: string) => void;
}

const FREQUENCIES = [
  { value: 1_000_000, label: "1 MHz" },
  { value: 2_000_000, label: "2 MHz" },
  { value: 4_000_000, label: "4 MHz" },
  { value: 8_000_000, label: "8 MHz" },
  { value: 12_000_000, label: "12 MHz" },
];

export function ConnectModal({
  open,
  status,
  onClose,
  onConnected,
  onDisconnected,
  onDemo,
  onError,
}: Props) {
  const [probes, setProbes] = useState<ProbeInfo[]>([]);
  const [targets, setTargets] = useState<string[]>([]);
  const [probeId, setProbeId] = useState("");
  const [target, setTarget] = useState("");
  const [targetFilter, setTargetFilter] = useState("");
  const [frequency, setFrequency] = useState(4_000_000);
  const [loading, setLoading] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [pyocd, setPyocd] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [probeResult, targetResult] = await Promise.all([
        api.probes(),
        api.targets(),
      ]);
      setProbes(probeResult.items);
      setPyocd(probeResult.pyocd);
      setTargets(targetResult.items);
      setProbeId((current) => {
        if (current && probeResult.items.some((item) => item.id === current)) {
          return current;
        }
        return probeResult.items[0]?.id ?? "";
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "扫描设备失败");
      setPyocd(false);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setError("");
    setTargetFilter("");
    load();
  }, [open, load]);

  const targetOptions = useMemo(() => {
    const needle = targetFilter.trim().toLowerCase();
    if (!needle) return targets;
    const matched = targets.filter((name) => name.toLowerCase().includes(needle));
    // Keep a manually picked chip visible even when the filter would hide it.
    if (target && !matched.includes(target)) return [target, ...matched];
    return matched;
  }, [targets, targetFilter, target]);

  const connect = async () => {
    if (!probeId) {
      setError("请选择一个调试器");
      return;
    }
    setConnecting(true);
    setError("");
    try {
      const next = await api.connect(probeId, target || null, frequency);
      onConnected(next);
      onClose();
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "连接失败";
      setError(message);
      onError(message);
    } finally {
      setConnecting(false);
    }
  };

  const disconnect = async () => {
    setConnecting(true);
    try {
      await api.disconnect();
      onDisconnected();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "断开失败");
    } finally {
      setConnecting(false);
    }
  };

  const demo = () => {
    onDemo();
    onClose();
  };

  const hardConnected = Boolean(status?.connected && !status.demo);
  const selectedProbe = probes.find((probe) => probe.id === probeId);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={hardConnected ? "设备已连接" : "连接调试器"}
      eyebrow="SWD CONNECTION"
      size="md"
      footer={
        hardConnected ? (
          <div className="modal-footer-actions full">
            <button type="button" className="ghost-button" onClick={demo}>
              <FlaskConical size={15} />
              演示模式
            </button>
            <button
              type="button"
              className="danger-button"
              onClick={disconnect}
              disabled={connecting}
            >
              断开连接
            </button>
          </div>
        ) : (
          <div className="modal-footer-actions full">
            <button type="button" className="ghost-button" onClick={demo}>
              <FlaskConical size={15} />
              进入演示模式
            </button>
            <button
              type="button"
              className="primary-button"
              onClick={connect}
              disabled={connecting || loading || !probeId}
            >
              {connecting ? (
                <span className="button-spinner" />
              ) : (
                <Zap size={15} />
              )}
              {connecting ? "正在握手…" : "连接并开始"}
            </button>
          </div>
        )
      }
    >
      {hardConnected && status?.target ? (
        <>
          <div className="connected-hero">
            <div className="connected-hero-icon">
              <Cpu size={25} />
            </div>
            <div>
              <span className="eyebrow">TARGET ONLINE</span>
              <h3>{status.target.partNumber || status.target.name}</h3>
              <p>
                {status.probe?.name || "SWD Probe"} ·{" "}
                {(status.target.frequency / 1_000_000).toFixed(1)} MHz ·{" "}
                {status.target.state.toUpperCase()}
              </p>
            </div>
            <CheckCircle2 size={22} className="connected-check" />
          </div>
          {status.target.generic ? (
            <div className="inline-alert warning">
              <AlertTriangle size={16} />
              <div>
                <strong>这是通用 Cortex-M 目标，不能烧录 Flash</strong>
                <p>
                  pyOCD 没有识别到具体芯片。请断开连接，重新连接时在“目标芯片”
                  中手动选择 <code>stm32h723xx</code> 或你的实际型号。
                </p>
              </div>
            </div>
          ) : null}
        </>
      ) : (
        <>
          {status?.demo ? (
            <div className="demo-banner">
              <FlaskConical size={16} />
              <span>
                当前正在演示模式。连接真实调试器会退出演示，并重新读取目标内存。
              </span>
            </div>
          ) : null}

          <div className="section-label-row">
            <span className="section-label">可用调试器</span>
            <button
              type="button"
              className="text-button subtle"
              onClick={load}
              disabled={loading}
            >
              <RefreshCw size={13} className={loading ? "spin" : undefined} />
              重新扫描
            </button>
          </div>

          {!pyocd ? (
            <div className="inline-alert warning">
              <AlertTriangle size={16} />
              <div>
                <strong>pyOCD 未就绪</strong>
                <p>请先安装 Python 依赖，然后重新扫描。</p>
              </div>
            </div>
          ) : null}

          {loading && probes.length === 0 ? (
            <div className="probe-skeletons">
              <div className="skeleton-block" />
              <div className="skeleton-block" />
            </div>
          ) : probes.length === 0 ? (
            <div className="probe-empty">
              <span className="probe-empty-icon">
                <Usb size={22} />
              </span>
              <strong>没有发现调试器</strong>
              <p>
                请确认 CMSIS-DAP / DAPLink / J-Link / ST-Link 已插入，并已安装对应驱动。
                Windows 下 CMSIS-DAP v2 通常需要 WinUSB 驱动。
              </p>
            </div>
          ) : (
            <div className="probe-list">
              {probes.map((probe) => (
                <button
                  type="button"
                  key={probe.id}
                  className={cn("probe-card", probeId === probe.id && "active")}
                  onClick={() => setProbeId(probe.id)}
                >
                  <span className="probe-radio">
                    <span />
                  </span>
                  <span className="probe-icon">
                    <Cable size={18} />
                  </span>
                  <span className="probe-copy">
                    <strong>{probe.name}</strong>
                    <small>
                      {[probe.vendor, probe.board].filter(Boolean).join(" · ") ||
                        probe.id}
                    </small>
                  </span>
                  {probeId === probe.id ? <CheckCircle2 size={18} /> : null}
                </button>
              ))}
            </div>
          )}

          <div className="connect-grid">
            <label className="field">
              <span>目标芯片</span>
              <input
                type="search"
                placeholder="搜索型号，如 stm32f407"
                aria-label="搜索目标芯片"
                value={targetFilter}
                onChange={(event) => setTargetFilter(event.target.value)}
              />
              <select value={target} onChange={(event) => setTarget(event.target.value)}>
                <option value="">自动识别（推荐）</option>
                {targetOptions.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
              {targetFilter.trim() && targetOptions.length === 0 ? (
                <span className="field-hint">没有匹配的型号</span>
              ) : null}
            </label>
            <label className="field">
              <span>SWD 频率</span>
              <select
                value={frequency}
                onChange={(event) => setFrequency(Number(event.target.value))}
              >
                {FREQUENCIES.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {selectedProbe ? (
            <div className="connect-summary">
              <Cable size={14} />
              <span>
                将通过 <strong>{selectedProbe.name}</strong> 连接
                {target ? ` ${target}` : "自动识别的目标"}
              </span>
            </div>
          ) : null}

          {error ? (
            <div className="inline-alert error">
              <AlertTriangle size={16} />
              <p>{error}</p>
            </div>
          ) : null}

          <p className="connection-footnote">
            通信基于 Serial Wire Debug（SWD）· pyOCD 驱动层 · 不占用目标串口
          </p>
        </>
      )}
    </Modal>
  );
}
