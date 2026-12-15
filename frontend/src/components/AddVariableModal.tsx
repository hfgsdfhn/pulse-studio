import { useEffect, useMemo, useState } from "react";
import { Check, Plus, Search, Sparkles } from "lucide-react";
import type { Variable } from "../types";
import { cn } from "../utils";
import { Modal } from "./Modal";

interface Props {
  open: boolean;
  variables: Variable[];
  selectedIds: string[];
  max: number;
  onClose: () => void;
  onAdd: (ids: string[]) => void;
}

export function AddVariableModal({
  open,
  variables,
  selectedIds,
  max,
  onClose,
  onAdd,
}: Props) {
  const [query, setQuery] = useState("");
  const [root, setRoot] = useState("");
  const [staged, setStaged] = useState<string[]>([]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setRoot("");
      setStaged([]);
    }
  }, [open]);

  const plottable = useMemo(
    () => variables.filter((variable) => variable.plottable),
    [variables],
  );
  const roots = useMemo(() => {
    const map = new Map<string, number>();
    for (const variable of plottable) {
      map.set(variable.root, (map.get(variable.root) ?? 0) + 1);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [plottable]);

  const remaining = Math.max(0, max - selectedIds.length);
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return plottable.filter((variable) => {
      if (root && variable.root !== root) return false;
      if (!needle) return true;
      return (
        variable.name.toLowerCase().includes(needle) ||
        variable.type.toLowerCase().includes(needle) ||
        variable.addressHex.toLowerCase().includes(needle)
      );
    });
  }, [plottable, query, root]);

  const grouped = useMemo(() => {
    const map = new Map<string, Variable[]>();
    for (const variable of filtered) {
      const list = map.get(variable.root) ?? [];
      list.push(variable);
      map.set(variable.root, list);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [filtered]);

  const toggle = (id: string) => {
    if (selectedIds.includes(id)) return;
    setStaged((current) => {
      if (current.includes(id)) return current.filter((item) => item !== id);
      if (current.length >= remaining) return current;
      return [...current, id];
    });
  };

  const toggleVisible = () => {
    const available = filtered
      .filter((variable) => !selectedIds.includes(variable.id))
      .slice(0, remaining);
    const allSelected = available.every((variable) => staged.includes(variable.id));
    if (allSelected) {
      const visibleIds = new Set(available.map((variable) => variable.id));
      setStaged((current) => current.filter((id) => !visibleIds.has(id)));
    } else {
      setStaged((current) => {
        const next = new Set(current);
        for (const variable of available) {
          if (next.size >= remaining) break;
          next.add(variable.id);
        }
        return [...next];
      });
    }
  };

  const confirm = () => {
    onAdd(staged);
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="添加观测变量"
      eyebrow="VARIABLE LIBRARY"
      size="lg"
      footer={
        <>
          <span className="modal-footer-note">
            已选 {selectedIds.length} / {max} 个曲线
          </span>
          <div className="modal-footer-actions">
            <button type="button" className="ghost-button" onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="primary-button"
              onClick={confirm}
              disabled={staged.length === 0}
            >
              <Plus size={15} />
              添加 {staged.length > 0 ? `${staged.length} 个` : ""}
            </button>
          </div>
        </>
      }
    >
      <div className="add-toolbar">
        <label className="search-field">
          <Search size={15} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索变量名、类型或地址"
            autoFocus
          />
        </label>
        <button type="button" className="text-button subtle" onClick={toggleVisible}>
          {filtered.length > 0 &&
          filtered
            .filter((variable) => !selectedIds.includes(variable.id))
            .slice(0, Math.max(1, remaining))
            .every((variable) => staged.includes(variable.id))
            ? "取消当前"
            : "全选当前"}
        </button>
      </div>

      <div className="root-chips">
        <button
          type="button"
          className={cn("root-chip", !root && "active")}
          onClick={() => setRoot("")}
        >
          全部
          <span>{plottable.length}</span>
        </button>
        {roots.map(([name, count]) => (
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

      <div className="variable-picker">
        {grouped.length === 0 ? (
          <div className="picker-empty">
            <Sparkles size={20} />
            <strong>没有匹配的变量</strong>
            <p>试试清空搜索，或换一个分组。</p>
          </div>
        ) : (
          grouped.map(([groupName, items]) => (
            <div className="picker-group" key={groupName}>
              <div className="picker-group-head">
                <span>{groupName}</span>
                <span>{items.length}</span>
              </div>
              {items.map((variable) => {
                const added = selectedIds.includes(variable.id);
                const checked = staged.includes(variable.id);
                const blocked = !added && !checked && staged.length >= remaining;
                return (
                  <button
                    type="button"
                    key={variable.id}
                    className={cn(
                      "picker-row",
                      checked && "checked",
                      added && "added",
                      blocked && "blocked",
                    )}
                    onClick={() => toggle(variable.id)}
                    disabled={added || blocked}
                  >
                    <span className={cn("picker-check", checked && "on")}>
                      {checked || added ? <Check size={12} /> : null}
                    </span>
                    <span className="picker-name">{variable.name}</span>
                    <span className="picker-type">{variable.type}</span>
                    {variable.unit ? (
                      <span className="picker-unit">{variable.unit}</span>
                    ) : null}
                    <span className="picker-address">{variable.addressHex}</span>
                    {added ? <span className="picker-added">已添加</span> : null}
                  </button>
                );
              })}
            </div>
          ))
        )}
      </div>

      {remaining === 0 ? (
        <div className="add-limit-note">
          已达到 {max} 条曲线上限，移除一些变量后再添加。
        </div>
      ) : null}
    </Modal>
  );
}
