import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

export interface AppDialogField {
  key: string;
  label: string;
  placeholder?: string;
  defaultValue?: string;
  required?: boolean;
  multiline?: boolean;
}

export interface AppDialogConfig {
  title: string;
  description?: string;
  confirmText?: string;
  cancelText?: string;
  danger?: boolean;
  fields?: AppDialogField[];
  onConfirm: (values: Record<string, string>) => void | Promise<void>;
}

interface AppDialogProps {
  config: AppDialogConfig | null;
  onClose: () => void;
}

/**
 * Unified in-app animated dialog that completely replaces clunky browser native
 * window.prompt() and window.confirm() calls across desktop and mobile WebView.
 */
export function AppDialog({ config, onClose }: AppDialogProps) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!config) return;
    const init: Record<string, string> = {};
    for (const f of config.fields || []) {
      init[f.key] = f.defaultValue || '';
    }
    setValues(init);
    setBusy(false);
  }, [config]);

  useEffect(() => {
    if (!config) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [config, busy, onClose]);

  if (!config || typeof document === 'undefined') return null;

  const fields = config.fields || [];
  const missingRequired = fields.some((f) => f.required && !(values[f.key] || '').trim());

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (busy || missingRequired) return;
    setBusy(true);
    try {
      await config.onConfirm(values);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[85] flex items-center justify-center bg-black/48 backdrop-blur-[2px] p-4 pgpt-fade-in"
      onClick={() => {
        if (!busy) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label={config.title}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-main)] shadow-2xl overflow-hidden pgpt-pop"
      >
        <div className="px-5 pt-4 pb-3 flex items-center justify-between gap-2">
          <h3 className="text-[15px] font-semibold text-[var(--text-strong)] tracking-tight">
            {config.title}
          </h3>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="p-1 rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pb-4 space-y-3">
          {config.description && (
            <p className="text-[13px] text-[var(--text-secondary)] leading-relaxed">
              {config.description}
            </p>
          )}

          {fields.map((field, idx) => (
            <div key={field.key} className="space-y-1">
              <label className="block text-xs font-medium text-[var(--text-secondary)]">
                {field.label}
              </label>
              {field.multiline ? (
                <textarea
                  rows={3}
                  value={values[field.key] ?? ''}
                  onChange={(e) => setValues((prev) => ({ ...prev, [field.key]: e.target.value }))}
                  placeholder={field.placeholder}
                  autoFocus={idx === 0}
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-[13px] text-[var(--text-primary)] outline-none focus:border-[var(--text-strong)] resize-y"
                />
              ) : (
                <input
                  type="text"
                  value={values[field.key] ?? ''}
                  onChange={(e) => setValues((prev) => ({ ...prev, [field.key]: e.target.value }))}
                  placeholder={field.placeholder}
                  autoFocus={idx === 0}
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-[13px] text-[var(--text-primary)] outline-none focus:border-[var(--text-strong)]"
                />
              )}
            </div>
          ))}
        </div>

        <div className="px-5 py-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/45 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-full text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
          >
            {config.cancelText || '取消'}
          </button>
          <button
            type="submit"
            disabled={busy || missingRequired}
            className={`px-4 py-1.5 rounded-full text-xs font-medium transition-opacity cursor-pointer disabled:opacity-40 ${
              config.danger
                ? 'bg-rose-600 text-white hover:bg-rose-700'
                : 'bg-[var(--text-strong)] text-[var(--bg-main)] hover:opacity-90'
            }`}
          >
            {busy ? '处理中...' : config.confirmText || '确定'}
          </button>
        </div>
      </form>
    </div>,
    document.body
  );
}
