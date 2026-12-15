import type { LucideIcon } from "lucide-react";
import { cn } from "../utils";

interface Props {
  icon: LucideIcon;
  label: string;
  value: string;
  suffix?: string;
  meta: string;
  tone?: "violet" | "coral" | "teal" | "amber";
  bars?: number[];
  live?: boolean;
}

export function MetricCard({
  icon: Icon,
  label,
  value,
  suffix,
  meta,
  tone = "violet",
  bars,
  live,
}: Props) {
  return (
    <article className={cn("metric-card", `tone-${tone}`)}>
      <div className="metric-top">
        <span className="metric-icon">
          <Icon size={17} strokeWidth={1.8} />
        </span>
        <span className="metric-label">{label}</span>
        {live ? <span className="metric-live" /> : null}
      </div>
      <div className="metric-value">
        <strong>{value}</strong>
        {suffix ? <span>{suffix}</span> : null}
      </div>
      <div className="metric-bottom">
        <span className="metric-meta">{meta}</span>
        {bars ? (
          <span className="metric-bars" aria-hidden="true">
            {bars.map((height, index) => (
              <i
                key={index}
                style={{ height: `${Math.max(16, Math.min(100, height))}%` }}
              />
            ))}
          </span>
        ) : null}
      </div>
    </article>
  );
}
