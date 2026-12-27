import { X } from 'lucide-react';
import { useEffect, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';

function useIsMobileViewport(): boolean {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 639px)').matches : false
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 639px)');
    const onChange = () => setIsMobile(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return isMobile;
}

interface AdaptivePopoverProps {
  open: boolean;
  onClose: () => void;
  /** Wrapper ref containing the trigger + desktop popover (used for desktop outside-click detection) */
  anchorRef?: RefObject<HTMLElement | null>;
  /** Optional title displayed in the mobile bottom sheet header */
  sheetTitle?: string;
  /** Desktop positioning & sizing classes (e.g. "left-0 top-full mt-1.5 w-80") */
  desktopClassName?: string;
  /** Additional body container classes shared or tailored */
  children: ReactNode;
}

/**
 * Responsive Popover -> Native Mobile Bottom Sheet.
 * - On phones (< 640px): renders via portal as a full-width, safe-area-padded Bottom Sheet with
 *   dim backdrop so menus NEVER overflow past screen edges or cause horizontal screen shift.
 * - On desktop (>= 640px): renders as a crisp animated floating popover anchored to its trigger.
 */
export function AdaptivePopover({
  open,
  onClose,
  anchorRef,
  sheetTitle,
  desktopClassName = 'left-0 top-full mt-1.5 w-72',
  children,
}: AdaptivePopoverProps) {
  const isMobile = useIsMobileViewport();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onMouseDown = (e: MouseEvent) => {
      if (isMobile) return;
      if (anchorRef?.current && !anchorRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    if (!isMobile && anchorRef) {
      document.addEventListener('mousedown', onMouseDown);
    }
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [open, onClose, isMobile, anchorRef]);

  if (!open) return null;

  if (isMobile && typeof document !== 'undefined') {
    return createPortal(
      <div
        className="fixed inset-0 z-[75] flex flex-col justify-end bg-black/45 backdrop-blur-[2px] pgpt-fade-in"
        onClick={onClose}
        role="dialog"
        aria-modal="true"
        aria-label={sheetTitle || '选项菜单'}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="w-full max-h-[80dvh] rounded-t-[24px] border-t border-[var(--border-subtle)] bg-[var(--bg-main)] shadow-2xl flex flex-col overflow-hidden pgpt-sheet-up pb-[env(safe-area-inset-bottom,0px)]"
        >
          {/* Mobile grab handle + clean header */}
          <div className="shrink-0 pt-2.5 pb-1.5 px-4 flex flex-col items-center border-b border-[var(--border-subtle)]">
            <div className="w-9 h-1 rounded-full bg-[var(--border-strong)] mb-2" />
            <div className="w-full flex items-center justify-between gap-2 pb-1">
              <span className="text-[13.5px] font-semibold text-[var(--text-strong)] truncate">
                {sheetTitle || '选项'}
              </span>
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭"
                className="p-1 rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">{children}</div>
        </div>
      </div>,
      document.body
    );
  }

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className={`absolute z-50 max-w-[calc(100vw-24px)] rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-main)] shadow-xl overflow-hidden pgpt-pop ${desktopClassName}`}
    >
      {children}
    </div>
  );
}
