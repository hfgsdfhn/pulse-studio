import {
  ChevronDown,
  Download,
  Pause,
  Play,
  Plus,
  SlidersHorizontal,
} from "lucide-react";
import type { RefObject } from "react";
import type { ChartSeries, ReadValues } from "../types";
import { cn, formatValue } from "../utils";
import { RealtimeChart, type RealtimeChartHandle } from "./RealtimeChart";

interface Props {
  series: ChartSeries[];
  latest: ReadValues;
  hz: number;
  windowSec: number;
  independent: boolean;
  paused: boolean;
  readingLatency: number;
  chartRef: RefObject<RealtimeChartHandle | null>;
  onHz: (hz: number) => void;
  onWindow: (seconds: number) => void;
  onIndependent: (value: boolean) => void;
  onPause: () => void;
  onAdd: () => void;
  onExport: () => void;
}

const RATES = [1, 2, 5, 10, 20, 50, 100, 200];
const WINDOWS = [10, 20, 30, 60];

export function ChartCard({
  series,
  latest,
  hz,
  windowSec,
  independent,
  paused,
  readingLatency,
  chartRef,
  onHz,
  onWindow,
  onIndependent,
  onPause,
  onAdd,
  onExport,
}: Props) {
  const visible = series.filter((item) => !item.hidden);
  return (
    <section className="panel chart-card">
      <div className="chart-head">
        <div className="chart-title-group">
          <div className="panel-title-row">
            <h2>实时曲线</h2>
            <span className={cn("live-chip", paused && "is-paused")}>
              <span />
              {paused ? "PAUSED" : "LIVE"}
            </span>
          </div>
          <p>{series.length} 条信号 · 内存直读</p>
        </div>

        <div className="chart-controls">
          <label className="select-pill" title="变量更新频率">
            <span className="select-prefix">频率</span>
            <select
              value={hz}
              onChange={(event) => onHz(Number(event.target.value))}
              aria-label="变量更新频率"
            >
              {RATES.map((rate) => (
                <option key={rate} value={rate}>
                  {rate} Hz
                </option>
              ))}
            </select>
            <ChevronDown size={13} />
          </label>

          <label className="select-pill" title="图表时间窗口">
            <span className="select-prefix">窗口</span>
            <select
              value={windowSec}
              onChange={(event) => onWindow(Number(event.target.value))}
              aria-label="图表时间窗口"
            >
              {WINDOWS.map((seconds) => (
                <option key={seconds} value={seconds}>
                  {seconds}s
                </option>
              ))}
            </select>
            <ChevronDown size={13} />
          </label>

          <button
            type="button"
            className={cn("soft-icon-button", independent && "active")}
            onClick={() => onIndependent(!independent)}
            title={independent ? "当前：每条曲线独立量程" : "当前：共享 Y 轴"}
          >
            <SlidersHorizontal size={15} />
          </button>
          <button
            type="button"
            className="soft-icon-button"
            onClick={onPause}
            title={paused ? "继续采样" : "暂停采样"}
          >
            {paused ? <Play size={15} /> : <Pause size={15} />}
          </button>
          <button
            type="button"
            className="soft-icon-button"
            onClick={onAdd}
            title="添加变量"
          >
            <Plus size={16} />
          </button>
          <button
            type="button"
            className="soft-icon-button"
            onClick={onExport}
            title="导出 CSV"
            disabled={series.length === 0}
          >
            <Download size={15} />
          </button>
        </div>
      </div>

      <div className="chart-legend">
        {series.map((item) => (
          <div className={cn("legend-item", item.hidden && "is-hidden")} key={item.id}>
            <span className="legend-dot" style={{ background: item.color }} />
            <span className="legend-name">{item.shortLabel}</span>
            <span className="legend-value">
              {formatValue(latest[item.id], item.variable, { withUnit: true })}
            </span>
          </div>
        ))}
        {series.length === 0 ? (
          <span className="legend-placeholder">选择变量后，曲线将在这里出现</span>
        ) : null}
      </div>

      <div className="chart-stage">
        <RealtimeChart
          ref={chartRef}
          series={series}
          windowSec={windowSec}
          independent={independent}
        />
        {series.length === 0 ? (
          <div className="chart-empty">
            <div className="chart-empty-wave" aria-hidden="true">
              <svg viewBox="0 0 280 84" fill="none">
                <path
                  d="M0 48h36l9-25 14 50 13-38 11 22 12-9h24l8-18 12 36 12-26 10 12h28l9-21 13 42 12-31 11 21h46"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
            <strong>还没有信号</strong>
            <p>从变量库选择 1–6 个变量，开始实时观测。</p>
            <button type="button" className="primary-button small" onClick={onAdd}>
              <Plus size={15} />
              添加变量
            </button>
          </div>
        ) : null}
        {paused && series.length > 0 ? (
          <div className="chart-paused-badge">
            <Pause size={13} />
            采样已暂停
          </div>
        ) : null}
      </div>

      <div className="chart-foot">
        <div className="chart-foot-left">
          <span className="status-dot online" />
          <span>SWD 直读</span>
          <span className="foot-sep" />
          <span>{visible.length} 条可见</span>
          <span className="foot-sep" />
          <span>读取 {readingLatency > 0 ? readingLatency.toFixed(1) : "—"} ms</span>
        </div>
        <button
          type="button"
          className="text-button"
          onClick={() => onIndependent(!independent)}
        >
          {independent ? "独立量程" : "共享坐标"}
          <span className="text-button-note">
            {independent ? "每条曲线自适应高度" : "统一 Y 轴对比"}
          </span>
        </button>
      </div>
    </section>
  );
}
