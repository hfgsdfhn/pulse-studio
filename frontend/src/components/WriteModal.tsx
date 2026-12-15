import { useEffect, useState } from "react";
import { AlertTriangle, Check, PencilLine, Power } from "lucide-react";
import { api, ApiError } from "../api";
import type { Mode, ReadValues, Variable } from "../types";
import { cn, formatValue } from "../utils";
import { Modal } from "./Modal";

interface Props {
  open: boolean;
  variable: Variable | null;
  latest: ReadValues;
  mode: Mode;
  onClose: () => void;
  onWritten: (variable: Variable, value: number | string | boolean) => void;
  onError: (message: string) => void;
}

export function WriteModal({
  open,
  variable,
  latest,
  mode,
  onClose,
  onWritten,
  onError,
}: Props) {
  const [value, setValue] = useState("");
  const [halt, setHalt] = useState(true);
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState("");

  const current = variable ? latest[variable.id] : undefined;

  useEffect(() => {
    if (!open || !variable) return;
    setError("");
    setWriting(false);
    setHalt(true);
    const initial = latest[variable.id];
    if (typeof initial === "boolean") {
      setValue(initial ? "1" : "0");
    } else if (typeof initial === "number") {
      setValue(variable.kind === "pointer" ? `0x${initial.toString(16)}` : String(initial));
    } else {
      setValue(initial === undefined ? "" : String(initial));
    }
    // Only seed when the dialog opens or switches to another variable. Live
    // samples must not overwrite what the user is typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, variable?.id]);

  if (!variable) return null;

  const submit = async () => {
    if (!variable.writable) {
      setError("该变量为只读，无法写入");
      return;
    }
    setWriting(true);
    setError("");
    let payload: string | number | boolean = value;
    if (variable.kind === "bool") payload = value === "1" || value === "true";
    else if (variable.kind === "enum") payload = Number(value);
    try {
      const result = await api.write(variable.id, payload, halt);
      onWritten(variable, result.value);
      onClose();
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "写入失败";
      setError(message);
      onError(message);
    } finally {
      setWriting(false);
    }
  };

  const enumEntries = variable.enumValues
    ? Object.entries(variable.enumValues).sort((a, b) => a[1] - b[1])
    : [];

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="写入变量"
      eyebrow="DEBUG MEMORY WRITE"
      size="sm"
      footer={
        <div className="modal-footer-actions full">
          <button type="button" className="ghost-button" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="primary-button"
            onClick={submit}
            disabled={writing || !variable.writable}
          >
            {writing ? <span className="button-spinner" /> : <PencilLine size={15} />}
            {writing ? "正在写入…" : "写入 RAM"}
          </button>
        </div>
      }
    >
      <div className="write-variable-head">
        <div>
          <h3>{variable.name}</h3>
          <p>
            {variable.type}
            <span className="dot-sep" />
            {variable.addressHex}
            <span className="dot-sep" />
            {variable.size} bytes
          </p>
        </div>
        <span className={cn("write-badge", variable.writable ? "rw" : "ro")}>
          {variable.writable ? "READ / WRITE" : "READ ONLY"}
        </span>
      </div>

      <div className="write-current">
        <span>当前值</span>
        <strong>{formatValue(current, variable, { withUnit: true })}</strong>
      </div>

      <div className="field">
        <span>新值</span>
        {variable.kind === "bool" ? (
          <div className="segmented">
            <button
              type="button"
              className={cn(value === "1" && "active")}
              onClick={() => setValue("1")}
            >
              开启 / 1
            </button>
            <button
              type="button"
              className={cn(value === "0" && "active")}
              onClick={() => setValue("0")}
            >
              关闭 / 0
            </button>
          </div>
        ) : variable.kind === "enum" && enumEntries.length > 0 ? (
          <select value={value} onChange={(event) => setValue(event.target.value)}>
            {enumEntries.map(([name, enumValue]) => (
              <option key={name} value={enumValue}>
                {name}（{enumValue}）
              </option>
            ))}
          </select>
        ) : (
          <input
            className="mono-input"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") submit();
            }}
            placeholder={variable.kind === "float" ? "例如 12.5" : "例如 1024 或 0x400"}
            autoFocus
          />
        )}
        <small className="field-hint">
          {variable.kind === "float"
            ? "支持小数与科学计数法，按 IEEE-754 写入"
            : variable.kind === "pointer"
              ? "可输入十六进制地址，例如 0x20000000"
              : "支持十进制、0x 十六进制、0b 二进制"}
        </small>
      </div>

      <label className="toggle-row">
        <span className="toggle-copy">
          <Power size={15} />
          <span>
            <strong>写入时暂停内核</strong>
            <small>写入后再恢复运行，避免读写竞争</small>
          </span>
        </span>
        <input
          type="checkbox"
          checked={halt}
          onChange={(event) => setHalt(event.target.checked)}
        />
        <span className="toggle-track">
          <span />
        </span>
      </label>

      <div className="write-note">
        <Check size={14} />
        <span>
          {mode === "demo"
            ? "演示模式下写入只会改变模拟器中的信号值。"
            : "通过 SWD 直接修改目标 RAM，无需在固件中添加任何调试代码。"}
        </span>
      </div>

      {error ? (
        <div className="inline-alert error">
          <AlertTriangle size={16} />
          <p>{error}</p>
        </div>
      ) : null}
    </Modal>
  );
}
