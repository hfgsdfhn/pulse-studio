import { Eye, EyeOff, PencilLine, Plus, X } from "lucide-react";
import type { ChartSeries, ReadValues } from "../types";
import { formatValue, shortVariableName } from "../utils";
import { Sparkline } from "./Sparkline";

interface Props {
  series: ChartSeries[];
  latest: ReadValues;
  sparks: Record<string, Array<number | null>>;
  hidden: Set<string>;
  onToggleHidden: (id: string) => void;
  onRemove: (id: string) => void;
  onAdd: () => void;
  onWrite: (id: string) => void;
}

export function WatchPanel({
  series,
  latest,
  sparks,
  hidden,
  onToggleHidden,
  onRemove,
  onAdd,
  onWrite,
}: Props) {
  return (
    <section className="panel watch-panel">
      <div className="panel-heading">
        <div>
          <div className="panel-title-row">
            <h2>观测变量</h2>
            <span className="count-chip">{series.length}</span>
          </div>
          <p>点击变量可修改内存值</p>
        </div>
        <button type="button" className="icon-button small" onClick={onAdd} title="添加变量">
          <Plus size={16} />
        </button>
      </div>

      {series.length === 0 ? (
        <div className="watch-empty">
          <span className="watch-empty-icon">
            <Plus size={19} />
          </span>
          <strong>还没有观测变量</strong>
          <p>从变量库中选几个信号，曲线会在这里生长。</p>
          <button type="button" className="soft-button" onClick={onAdd}>
            <Plus size={14} />
            选择变量
          </button>
        </div>
      ) : (
        <div className="watch-list">
          {series.map((item) => {
            const variable = item.variable;
            const isHidden = hidden.has(item.id);
            return (
              <div
                className={`watch-row${isHidden ? " is-hidden" : ""}`}
                key={item.id}
              >
                <span className="watch-color" style={{ background: item.color }} />
                <div className="watch-main">
                  <div className="watch-name-row">
                    <span className="watch-name" title={variable.name}>
                      {shortVariableName(variable)}
                    </span>
                    {variable.writable ? (
                      <span className="rw-chip" title="可写入 RAM">
                        RW
                      </span>
                    ) : null}
                  </div>
                  <div className="watch-meta-row">
                    <span className="watch-type">{variable.type}</span>
                    <span className="dot-sep" />
                    <span className="watch-address">{variable.addressHex}</span>
                  </div>
                </div>
                <div className="watch-signal">
                  <div className="watch-value">
                    {formatValue(latest[item.id], variable)}
                    {variable.unit ? <small>{variable.unit}</small> : null}
                  </div>
                  <Sparkline values={sparks[item.id] ?? []} color={item.color} />
                </div>
                <div className="watch-actions">
                  <button
                    type="button"
                    className="mini-icon"
                    onClick={() => onToggleHidden(item.id)}
                    title={isHidden ? "显示曲线" : "隐藏曲线"}
                  >
                    {isHidden ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                  {variable.writable ? (
                    <button
                      type="button"
                      className="mini-icon"
                      onClick={() => onWrite(item.id)}
                      title="写入变量"
                    >
                      <PencilLine size={14} />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="mini-icon danger"
                    onClick={() => onRemove(item.id)}
                    title="移除"
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="watch-footer">
        <span className="tiny-dot" />
        <span>通过 SWD 直接读取，无需固件埋点</span>
      </div>
    </section>
  );
}
