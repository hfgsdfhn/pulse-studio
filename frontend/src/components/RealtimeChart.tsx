import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
} from "react";
import uPlot from "uplot";
import "uplot/dist/uPlot.min.css";
import type { ChartSeries } from "../types";
import { formatValue } from "../utils";

interface Props {
  series: ChartSeries[];
  windowSec: number;
  independent: boolean;
}

export interface RealtimeChartHandle {
  ingest: (t: number, values: Record<string, number | string | boolean>) => void;
  clear: () => void;
  exportCsv: () => string;
  snapshot: () => Array<{ t: number; values: Record<string, number | null> }>;
}

interface Sample {
  t: number;
  values: Record<string, number | null>;
}

function numericValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function formatAxisTime(value: number): string {
  return new Date(value * 1000).toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

function compact(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 10_000) return `${(value / 1000).toFixed(0)}k`;
  if (abs >= 1000) return `${(value / 1000).toFixed(1)}k`;
  if (abs >= 10) return value.toFixed(0);
  if (abs >= 1) return value.toFixed(1);
  if (abs === 0) return "0";
  return value.toFixed(2);
}

function createTooltipPlugin(seriesRef: React.RefObject<ChartSeries[]>) {
  let tooltip: HTMLDivElement | null = null;
  let current: uPlot | null = null;

  function update(u: uPlot) {
    if (!tooltip) return;
    const idx = u.cursor.idx;
    if (idx == null || !u.data[0] || idx < 0 || idx >= u.data[0].length) {
      tooltip.style.opacity = "0";
      return;
    }
    const time = u.data[0][idx];
    tooltip.replaceChildren();
    const head = document.createElement("div");
    head.className = "chart-tooltip-time";
    head.textContent = formatAxisTime(time);
    tooltip.appendChild(head);
    const rows = document.createElement("div");
    rows.className = "chart-tooltip-rows";
    seriesRef.current.forEach((series, index) => {
      if (series.hidden) return;
      const raw = u.data[index + 1]?.[idx];
      if (raw == null) return;
      const row = document.createElement("div");
      row.className = "chart-tooltip-row";
      const dot = document.createElement("span");
      dot.className = "chart-tooltip-dot";
      dot.style.background = series.color;
      const name = document.createElement("span");
      name.className = "chart-tooltip-name";
      name.textContent = series.shortLabel;
      const value = document.createElement("span");
      value.className = "chart-tooltip-value";
      value.textContent = formatValue(raw, series.variable, { withUnit: true });
      row.append(dot, name, value);
      rows.appendChild(row);
    });
    tooltip.appendChild(rows);
    const left = u.valToPos(time, "x", true);
    const width = 210;
    const x = left + 18 + width > u.width ? left - width - 18 : left + 18;
    const y = Math.min(Math.max(12, 18), Math.max(12, u.height - 120));
    tooltip.style.transform = `translate(${Math.max(8, x)}px, ${y}px)`;
    tooltip.style.opacity = "1";
  }

  return {
    hooks: {
      init: (u: uPlot) => {
        current = u;
        tooltip = document.createElement("div");
        tooltip.className = "chart-tooltip";
        u.over.appendChild(tooltip);
      },
      setCursor: (u: uPlot) => {
        if (u !== current) return;
        update(u);
      },
      destroy: () => {
        tooltip?.remove();
        tooltip = null;
        current = null;
      },
    },
  } as uPlot.Plugin;
}

export const RealtimeChart = forwardRef<RealtimeChartHandle, Props>(
  function RealtimeChart({ series, windowSec, independent }, ref) {
    const hostRef = useRef<HTMLDivElement | null>(null);
    const plotRef = useRef<uPlot | null>(null);
    const samplesRef = useRef<Sample[]>([]);
    const seriesRef = useRef(series);
    const windowRef = useRef(windowSec);
    const independentRef = useRef(independent);
    const buildKey = `${series.map((item) => item.id).join("|")}::${independent ? "i" : "s"}`;

    seriesRef.current = series;
    windowRef.current = windowSec;
    independentRef.current = independent;

    function alignedData(): uPlot.AlignedData {
      const samples = samplesRef.current;
      const times = samples.map((sample) => sample.t);
      const columns = seriesRef.current.map((item) =>
        samples.map((sample) => sample.values[item.id] ?? null),
      );
      return [times, ...columns] as unknown as uPlot.AlignedData;
    }

    function trim() {
      const samples = samplesRef.current;
      const last = samples.length ? samples[samples.length - 1].t : Date.now() / 1000;
      const cutoff = last - Math.max(windowRef.current + 8, 68);
      let first = 0;
      while (first < samples.length && samples[first].t < cutoff) first += 1;
      if (first > 0) samples.splice(0, first);
      if (samples.length > 20_000) samples.splice(0, samples.length - 20_000);
    }

    function applyWindow(plot: uPlot) {
      const data = plot.data[0];
      if (!data?.length) return;
      const max = data[data.length - 1];
      // Until the buffer spans the whole window, anchor the left edge to the
      // first sample so a fresh chart is full rather than mostly empty.
      const min = Math.max(max - windowRef.current, data[0]);
      plot.setScale("x", { min, max });
    }

    useImperativeHandle(
      ref,
      () => ({
        ingest: (t, values) => {
          const sampleValues: Record<string, number | null> = {};
          for (const item of seriesRef.current) {
            sampleValues[item.id] = numericValue(values[item.id]);
          }
          const samples = samplesRef.current;
          const last = samples.length ? samples[samples.length - 1].t : 0;
          const safeT = t > last ? t : last + 0.0002;
          samples.push({ t: safeT, values: sampleValues });
          trim();
          const plot = plotRef.current;
          if (plot) {
            plot.setData(alignedData(), true);
            applyWindow(plot);
          }
        },
        clear: () => {
          samplesRef.current = [];
          const plot = plotRef.current;
          if (plot) plot.setData(alignedData(), true);
        },
        exportCsv: () => {
          const rows = [
            ["time", ...seriesRef.current.map((item) => item.label)].join(","),
          ];
          for (const sample of samplesRef.current) {
            rows.push(
              [
                new Date(sample.t * 1000).toISOString(),
                ...seriesRef.current.map((item) => sample.values[item.id] ?? ""),
              ].join(","),
            );
          }
          return rows.join("\n");
        },
        snapshot: () => samplesRef.current.slice(),
      }),
      [],
    );

    useEffect(() => {
      const host = hostRef.current;
      if (!host) return;
      const width = Math.max(320, host.clientWidth);
      const height = Math.max(220, host.clientHeight);
      const visibleSeries = seriesRef.current;

      const scales: uPlot.Scales = {
        x: {
          time: true,
          range: (u, _min, max) => {
            const last = Number.isFinite(max) && max > 0 ? max : Date.now() / 1000;
            const data = u.data[0];
            const first = data && data.length ? data[0] : last;
            return [Math.max(last - windowRef.current, first), last];
          },
        },
      };
      const paddedRange = (_u: uPlot, min: number, max: number): [number, number] => {
        if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
        const span = max - min || Math.abs(max) * 0.1 || 1;
        return [min - span * 0.07, max + span * 0.07];
      };
      const seriesOptions: uPlot.Series[] = [{}];
      visibleSeries.forEach((item, index) => {
        const scale = independentRef.current ? `y${index}` : "y";
        if (independentRef.current) {
          scales[scale] = { auto: true, range: paddedRange };
        }
        seriesOptions.push({
          label: item.label,
          scale,
          stroke: item.color,
          width: 2.1,
          show: !item.hidden,
          spanGaps: true,
          points: {
            show: false,
            size: 6,
            width: 2,
            stroke: item.color,
            fill: "#ffffff",
          },
        });
      });
      if (!independentRef.current) {
        scales.y = { auto: true, range: paddedRange };
      }

      const axes: uPlot.Axis[] = [
        {
          stroke: "#98948a",
          grid: { show: false },
          ticks: { show: false, stroke: "#dedbd2" },
          font: "11px Manrope, Segoe UI, sans-serif",
          size: 28,
          gap: 8,
          values: (_u, splits) => splits.map(formatAxisTime),
        },
      ];
      if (!independentRef.current) {
        axes.push({
          scale: "y",
          stroke: "#98948a",
          grid: { stroke: "rgba(28,27,26,0.055)", width: 1 },
          ticks: { show: false },
          font: "11px Manrope, Segoe UI, sans-serif",
          size: 46,
          gap: 8,
          values: (_u, splits) => splits.map(compact),
        });
      }

      const plot = new uPlot(
        {
          width,
          height,
          padding: [10, 6, 0, 0],
          legend: { show: false },
          cursor: {
            show: true,
            x: true,
            y: false,
            lock: false,
            focus: { prox: 28 },
            points: {
              show: true,
              size: 7,
              width: 2,
              stroke: "#ffffff",
              fill: "#5A4BFF",
            },
            drag: { x: true, y: false, setScale: false },
          },
          scales,
          axes,
          series: seriesOptions,
          plugins: [createTooltipPlugin(seriesRef)],
        },
        alignedData(),
        host,
      );
      plotRef.current = plot;
      applyWindow(plot);

      const resize = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        const w = Math.max(320, Math.floor(entry.contentRect.width));
        const h = Math.max(220, Math.floor(entry.contentRect.height));
        plot.setSize({ width: w, height: h });
        applyWindow(plot);
      });
      resize.observe(host);

      return () => {
        resize.disconnect();
        plot.destroy();
        if (plotRef.current === plot) plotRef.current = null;
      };
    }, [buildKey]);

    useEffect(() => {
      const plot = plotRef.current;
      if (!plot) return;
      seriesRef.current.forEach((item, index) => {
        plot.setSeries(index + 1, { show: !item.hidden });
      });
      applyWindow(plot);
    }, [series.map((item) => `${item.id}:${item.hidden}`).join("|")]);

    useEffect(() => {
      const plot = plotRef.current;
      if (plot) applyWindow(plot);
    }, [windowSec]);

    return <div ref={hostRef} className="chart-host" />;
  },
);
