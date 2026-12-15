import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import type { ToastItem } from "../types";

interface Props {
  items: ToastItem[];
  onDismiss: (id: string) => void;
}

export function Toasts({ items, onDismiss }: Props) {
  return (
    <div className="toast-stack" aria-live="polite">
      {items.map((item) => (
        <div className={`toast toast-${item.kind}`} key={item.id}>
          <span className="toast-icon">
            {item.kind === "success" ? (
              <CheckCircle2 size={17} />
            ) : item.kind === "error" ? (
              <AlertCircle size={17} />
            ) : (
              <Info size={17} />
            )}
          </span>
          <div className="toast-copy">
            <strong>{item.title}</strong>
            {item.message ? <p>{item.message}</p> : null}
          </div>
          <button
            type="button"
            className="toast-close"
            onClick={() => onDismiss(item.id)}
            aria-label="关闭提示"
          >
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
