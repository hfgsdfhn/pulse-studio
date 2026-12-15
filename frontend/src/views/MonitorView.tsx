import type { RefObject } from "react";
import {
  Activity,
  ArrowRight,
  Braces,
  Cable,
  Clock3,
  Cpu,
  FlaskConical,
  Gauge,
  Layers,
  PencilLine,
  Radio,
  Sparkles,
  Zap,
} from "lucide-react";
import type {
  ChartSeries,
  PulseStatus,
  ReadValues,
  Variable,
} from "../types";
import {
  formatDuration,
  formatValue,
  shortVariableName,
} from "../utils";
import { ChartCard } from "../components/ChartCard";
import { MetricCard } from "../components/MetricCard";
import { WatchPanel } from "../components/WatchPanel";
import type { RealtimeChartHandle } from "../components/RealtimeChart";

interface Props {
  status: PulseStatus | null;
  variables: Variable[];
  series: ChartSeries[];
  latest: ReadValues;
  sparks: Record<string, Array<number | null>>;
  hidden: Set<string>;
  hz: number;
  windowSec: number;
  independent: boolean;
  paused: boolean;
  actualHz: number;
  rateBars: number[];
  readingLatency: number;
  chartRef: RefObject<RealtimeChartHandle | null>;
  onHz: (hz: number) => void;
  onWindow: (seconds: number) => void;
  onIndependent: (value: boolean) => void;
  onPause: () => void;
  onAdd: () => void;
  onExport: () => void;
  onToggleHidden: (id: string) => void;
  onRemove: (id: string) => void;
  onWrite: (id: string) => void;
  onConnect: () => void;
  onDemo: () => void;
}

export function MonitorView(props: Props) {
  const { status } = props;
  if (!status?.connected) {
    return <IdleHero {...props} />;
  }
  return <Dashboard {...props} />;
}

function IdleHero({
  status,
  onConnect,
  onDemo,
  onAdd,
}: Props) {
  const firmware = status?.firmware;
  return (
    <div className="idle-view fade-up">
      <section className="idle-hero">
        <div className="idle-copy">
          <span className="eyebrow hero-eyebrow">
            <Radio size={13} />
            SERIAL WIRE DEBUG · NO INSTRUMENTATION
          </span>
          <h1>
            看见固件内部，
            <br />
            <span>而不打扰它。</span>
          </h1>
          <p className="hero-description">
            通过 SWD 调试器直接读取内存。烧录后自动解析 ELF 符号，
            把变量变成实时曲线；无需在单片机里写一行调试代码。
          </p>
          <div className="hero-actions">
            <button type="button" className="primary-button large" onClick={onConnect}>
              <Cable size={17} />
              连接调试器
              <ArrowRight size={15} />
            </button>
            <button type="button" className="ghost-button large" onClick={onDemo}>
              <FlaskConical size={16} />
              先看看演示
            </button>
          </div>
          <div className="hero-trust">
            <span>
              <span className="status-dot online" />
              支持 CMSIS-DAP / J-Link / ST-Link
            </span>
            <span className="foot-sep" />
            <span>不占用串口</span>
          </div>
          {firmware ? (
            <div className="hero-loaded">
              <Braces size={15} />
              <span>
                已载入 <strong>{firmware.name}</strong> · {firmware.watchCount} 个变量
              </span>
              <button type="button" className="text-button" onClick={onAdd}>
                浏览变量
              </button>
            </div>
          ) : null}
        </div>

        <div className="idle-visual" aria-hidden="true">
          <div className="visual-card">
            <div className="visual-head">
              <span className="visual-dots">
                <i />
                <i />
                <i />
              </span>
              <span className="visual-live">
                <span />
                LIVE / SWD
              </span>
              <span className="visual-rate">20 Hz</span>
            </div>
            <div className="visual-chart">
              <div className="visual-grid" />
              <svg viewBox="0 0 460 240" fill="none" preserveAspectRatio="none">
                <defs>
                  <linearGradient id="heroFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#5A4BFF" stopOpacity="0.16" />
                    <stop offset="100%" stopColor="#5A4BFF" stopOpacity="0" />
                  </linearGradient>
                </defs>
                <path
                  d="M0 152 C24 148 36 110 60 114 S92 160 118 146 150 72 178 82 210 160 238 142 266 100 294 108 324 154 350 134 382 62 410 78 438 132 460 118"
                  stroke="#5A4BFF"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
                <path
                  d="M0 152 C24 148 36 110 60 114 S92 160 118 146 150 72 178 82 210 160 238 142 266 100 294 108 324 154 350 134 382 62 410 78 438 132 460 118 L460 240 L0 240 Z"
                  fill="url(#heroFill)"
                />
                <path
                  d="M0 184 C32 180 52 190 80 182 S126 164 154 174 S196 194 224 184 S252 166 280 174 S316 188 348 178 S386 160 420 172 S440 168 460 166"
                  stroke="#F26B4E"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeDasharray="5 4"
                />
              </svg>
              <div className="visual-axis">
                <span>−10s</span>
                <span>−5s</span>
                <span>now</span>
              </div>
            </div>
            <div className="visual-legend">
              <span>
                <i style={{ background: "#5A4BFF" }} />
                motor.speed_rpm <strong>1,450</strong>
              </span>
              <span>
                <i style={{ background: "#F26B4E" }} />
                motor.current_a <strong>2.84</strong>
              </span>
            </div>
          </div>
          <div className="floating-chip chip-one">
            <span className="chip-icon">
              <Activity size={13} />
            </span>
            <div>
              <span>采样延迟</span>
              <strong>0.7 ms</strong>
            </div>
          </div>
          <div className="floating-chip chip-two">
            <span className="chip-icon coral">
              <PencilLine size={13} />
            </span>
            <div>
              <span>写入 pid.kp</span>
              <strong>0.84 → 1.20</strong>
            </div>
          </div>
          <div className="visual-glow" />
        </div>
      </section>

      <section className="hero-features">
        <div className="hero-feature">
          <span className="feature-icon">
            <Zap size={18} />
          </span>
          <div>
            <strong>零固件侵入</strong>
            <p>不注入代码、不占用串口、不改变实时性。</p>
          </div>
        </div>
        <div className="hero-feature">
          <span className="feature-icon coral">
            <Layers size={18} />
          </span>
          <div>
            <strong>ELF 符号自动同步</strong>
            <p>烧录完成即刷新变量地址和类型，无需手工填表。</p>
          </div>
        </div>
        <div className="hero-feature">
          <span className="feature-icon teal">
            <PencilLine size={18} />
          </span>
          <div>
            <strong>像调试器一样写入</strong>
            <p>直接修改 RAM 中的变量，立刻观察系统响应。</p>
          </div>
        </div>
        <div className="hero-feature">
          <span className="feature-icon amber">
            <Gauge size={18} />
          </span>
          <div>
            <strong>1–200 Hz 自由采样</strong>
            <p>每个通道按需刷新，兼顾细节与带宽。</p>
          </div>
        </div>
      </section>
    </div>
  );
}

function Dashboard({
  status,
  variables,
  series,
  latest,
  sparks,
  hidden,
  hz,
  windowSec,
  independent,
  paused,
  actualHz,
  rateBars,
  readingLatency,
  chartRef,
  onHz,
  onWindow,
  onIndependent,
  onPause,
  onAdd,
  onExport,
  onToggleHidden,
  onRemove,
  onWrite,
}: Props) {
  const uptime = status?.sampling.uptime ?? 0;
  const selectedVisible = series.filter((item) => !item.hidden).length;
  const targetName = status?.target?.partNumber || status?.target?.name || "目标";
  const probeName = status?.demo ? "Demo Signal Model" : status?.probe?.name || "SWD";
  const currentSampleRate = actualHz > 0 ? actualHz : hz;

  return (
    <div className="monitor-view fade-up">
      <section className="monitor-intro">
        <div>
          <span className="eyebrow">
            {status?.demo ? "DEMO SESSION" : "LIVE SESSION"} · {targetName}
          </span>
          <h2>
            {status?.demo ? "电机与 IMU 信号，正在流动。" : "目标在运行，变量在被看见。"}
          </h2>
        </div>
        <div className="monitor-intro-right">
          <span>
            <Cpu size={14} />
            {targetName}
          </span>
          <span>
            <Cable size={14} />
            {probeName}
          </span>
          <span className="intro-live">
            <span className="status-dot online" />
            {paused ? "采样暂停" : "采样中"}
          </span>
        </div>
      </section>

      <section className="metric-grid">
        <MetricCard
          icon={Activity}
          label="实际采样率"
          value={currentSampleRate.toFixed(currentSampleRate >= 10 ? 1 : 2)}
          suffix="Hz"
          meta={`目标 ${hz} Hz · ${selectedVisible} 路信号`}
          tone="violet"
          bars={rateBars}
          live={!paused}
        />
        <MetricCard
          icon={Braces}
          label="观测变量"
          value={`${series.length}`}
          suffix={`/ ${variables.length}`}
          meta="已选 / 可观测"
          tone="coral"
          bars={[36, 62, 44, 78, 55, 88, 68, 92, 73, 84, 62, 78]}
        />
        <MetricCard
          icon={Gauge}
          label="读取延迟"
          value={readingLatency > 0 ? readingLatency.toFixed(1) : "—"}
          suffix="ms"
          meta="最近一次 SWD 内存读取"
          tone="teal"
          bars={[24, 36, 30, 48, 32, 54, 38, 42, 28, 36, 32, 30]}
        />
        <MetricCard
          icon={Clock3}
          label="服务时长"
          value={formatDuration(uptime)}
          meta={`${status?.demo ? "演示模型" : "SWD"} · ${paused ? "已暂停" : "持续采样"}`}
          tone="amber"
          bars={[20, 24, 28, 34, 38, 42, 48, 52, 58, 62, 68, 72]}
        />
      </section>

      <section className="monitor-grid">
        <ChartCard
          series={series}
          latest={latest}
          hz={hz}
          windowSec={windowSec}
          independent={independent}
          paused={paused}
          readingLatency={readingLatency}
          chartRef={chartRef}
          onHz={onHz}
          onWindow={onWindow}
          onIndependent={onIndependent}
          onPause={onPause}
          onAdd={onAdd}
          onExport={onExport}
        />
        <div className="monitor-side">
          <WatchPanel
            series={series}
            latest={latest}
            sparks={sparks}
            hidden={hidden}
            onToggleHidden={onToggleHidden}
            onRemove={onRemove}
            onAdd={onAdd}
            onWrite={onWrite}
          />
          <div className="write-hint-card">
            <span className="write-hint-icon">
              <PencilLine size={16} />
            </span>
            <div>
              <strong>调试器级写入</strong>
              <p>
                点击观测变量右侧的铅笔，即可直接修改{" "}
                <code>{series.find((item) => item.variable.writable)?.variable.name ?? "可写变量"}</code>{" "}
                的内存值。
              </p>
            </div>
            <Sparkles size={14} className="write-hint-spark" />
          </div>
        </div>
      </section>

      <section className="monitor-footer-strip">
        <div>
          <span className="strip-dot" />
          <span>最近选中</span>
          {series.slice(0, 3).map((item) => (
            <span className="strip-var" key={item.id}>
              <i style={{ background: item.color }} />
              {shortVariableName(item.variable)}
              <strong>{formatValue(latest[item.id], item.variable)}</strong>
            </span>
          ))}
          {series.length === 0 ? <span className="muted">尚未选择变量</span> : null}
        </div>
        <span className="strip-note">
          <Sparkles size={13} />
          {status?.firmware?.name ?? "Pulse Studio"}
        </span>
      </section>
    </div>
  );
}
