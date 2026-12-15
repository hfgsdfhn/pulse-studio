import { useEffect, useMemo, useState } from "react";
import {
  Braces,
  ChevronDown,
  PencilLine,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { api } from "../api";
import type { PulseStatus, ReadValues, Variable } from "../types";
import {
  cn,
  formatValue,
  seriesColor,
  shortVariableName,
} from "../utils";

interface Props {
  status: PulseStatus | null;
  variables: Variable[];
  selectedIds: string[];
  latest: ReadValues;
  onAdd: (ids: string[]) => void;
  onRemove: (id: string) => void;
  onWrite: (id: string) => void;
}

const PAGE = 100;

export function VariablesView({
  status,
  variables,
  selectedIds,
  latest,
  onAdd,
  onRemove,
  onWrite,
}: Props) {
  const [query, setQuery] = useState("");
  const [root, setRoot] = useState("");
  const [visible, setVisible] = useState(PAGE);
  const [preview, setPreview] = useState<ReadValues>({});

  const roots = useMemo(() => {
    const map = new Map<string, number>();
    for (const variable of variables) {
      map.set(variable.root, (map.get(variable.root) ?? 0) + 1);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [variables]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return variables
      .filter((variable) => {
        if (root && variable.root !== root) return false;
        if (!needle) return true;
        return (
          variable.name.toLowerCase().includes(needle) ||
          variable.type.toLowerCase().includes(needle) ||
          variable.addressHex.toLowerCase().includes(needle) ||
          variable.source.toLowerCase().includes(needle)
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [variables, query, root]);

  const shown = filtered.slice(0, visible);

  useEffect(() => {
    setVisible(PAGE);
  }, [query, root]);

  useEffect(() => {
    if (!status?.connected || shown.length === 0) return;
    let cancelled = false;
    const ids = shown.slice(0, 48).map((variable) => variable.id);
    const load = async () => {
      try {
        const result = await api.read(ids);
        if (!cancelled) {
          setPreview((current) => ({ ...current, ...result.values }));
        }
      } catch {
        // A single failed preview read is non-fatal; the status bar shows the
        // real sampling health.
      }
    };
    load();
    const timer = window.setInterval(load, 1400);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [status?.connected, shown.map((item) => item.id).join("|")]);

  const valueOf = (variable: Variable) =>
    latest[variable.id] ?? preview[variable.id];
  const selectedCount = selectedIds.length;

  return (
    <div className="variables-view fade-up">
      <section className="panel variables-hero">
        <div className="variables-hero-copy">
          <span className="eyebrow">SYMBOL TABLE</span>
          <h2>固件里的每一个变量，都在这里</h2>
          <p>
            地址和类型来自 ELF 的 DWARF 调试信息。加入观测后通过 SWD 采样，
            可写变量可以直接修改 RAM，无需重新编译。
          </p>
        </div>
        <div className="variables-hero-stats">
          <div>
            <span>全局变量</span>
            <strong>{variables.length}</strong>
          </div>
          <div>
            <span>已观测</span>
            <strong>{selectedCount}</strong>
          </div>
          <div>
            <span>分组</span>
            <strong>{roots.length}</strong>
          </div>
        </div>
      </section>

      <section className="panel variables-table-card">
        <div className="table-toolbar">
          <label className="search-field wide">
            <Search size={15} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索变量名、类型、地址或源文件"
            />
            {query ? (
              <button type="button" onClick={() => setQuery("")} aria-label="清空搜索">
                <X size={13} />
              </button>
            ) : null}
          </label>
          <div className="root-select-wrap">
            <SlidersHorizontal size={14} />
            <select value={root} onChange={(event) => setRoot(event.target.value)}>
              <option value="">全部分组</option>
              {roots.map(([name, count]) => (
                <option key={name} value={name}>
                  {name}（{count}）
                </option>
              ))}
            </select>
            <ChevronDown size={13} />
          </div>
          <span className="table-count">{filtered.length} 个变量</span>
        </div>

        {roots.length > 0 ? (
          <div className="root-chips table-chips">
            <button
              type="button"
              className={cn("root-chip", !root && "active")}
              onClick={() => setRoot("")}
            >
              全部
              <span>{variables.length}</span>
            </button>
            {roots.slice(0, 14).map(([name, count]) => (
              <button
                key={name}
                type="button"
                className={cn("root-chip", root === name && "active")}
                onClick={() => setRoot(root === name ? "" : name)}
              >
                {name}
                <span>{count}</span>
              </button>
            ))}
          </div>
        ) : null}

        {variables.length === 0 ? (
          <div className="table-empty">
            <span className="table-empty-icon">
              <Braces size={24} />
            </span>
            <strong>变量库还是空的</strong>
            <p>
              在“烧录同步”中导入带 DWARF 信息的 ELF/AXF，或连接设备后同步符号。
            </p>
          </div>
        ) : (
          <>
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th className="col-curve">曲线</th>
                    <th>变量</th>
                    <th>类型</th>
                    <th>地址</th>
                    <th className="col-value">当前值</th>
                    <th className="col-actions">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((variable) => {
                    const selected = selectedIds.includes(variable.id);
                    const color = selected
                      ? seriesColor(selectedIds.indexOf(variable.id))
                      : undefined;
                    const value = valueOf(variable);
                    return (
                      <tr
                        key={variable.id}
                        className={cn(selected && "is-selected")}
                      >
                        <td className="col-curve">
                          <button
                            type="button"
                            className={cn("curve-toggle", selected && "on")}
                            style={selected ? { background: color, borderColor: color } : undefined}
                            onClick={() =>
                              selected ? onRemove(variable.id) : onAdd([variable.id])
                            }
                            title={selected ? "从曲线移除" : "加入曲线"}
                          >
                            {selected ? <span /> : <Plus size={12} />}
                          </button>
                        </td>
                        <td>
                          <div className="var-cell">
                            <strong>{shortVariableName(variable)}</strong>
                            <span>
                              {variable.root}
                              {variable.source ? ` · ${variable.source}` : ""}
                            </span>
                          </div>
                        </td>
                        <td>
                          <span className="type-badge">{variable.type}</span>
                        </td>
                        <td>
                          <span className="addr-text">{variable.addressHex}</span>
                        </td>
                        <td className="col-value">
                          <span className={cn("table-value", value === undefined && "empty")}>
                            {formatValue(value, variable)}
                            {variable.unit ? <small>{variable.unit}</small> : null}
                          </span>
                        </td>
                        <td className="col-actions">
                          <button
                            type="button"
                            className="mini-icon"
                            onClick={() => onWrite(variable.id)}
                            disabled={!variable.writable}
                            title={variable.writable ? "写入变量" : "只读变量"}
                          >
                            <PencilLine size={14} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {visible < filtered.length ? (
              <div className="load-more">
                <button
                  type="button"
                  className="soft-button"
                  onClick={() => setVisible((count) => count + PAGE)}
                >
                  显示更多
                  <span>{filtered.length - visible} 个</span>
                </button>
              </div>
            ) : null}
          </>
        )}

        <div className="table-foot">
          <span>
            <Sparkles size={13} />
            点击左侧圆点即可快速加入/移除曲线
          </span>
          <span>
            {status?.demo
              ? "演示模式 · 数值由内置信号模型生成"
              : status?.connected
                ? "SWD 在线 · 预览值每 1.4s 刷新"
                : "未连接 · 仅显示符号信息"}
          </span>
        </div>
      </section>
    </div>
  );
}
