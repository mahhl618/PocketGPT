import { Table2 } from 'lucide-react';
import type { ComparisonWidget } from '../../types';
import { MarkdownContent } from '../MarkdownContent';

export function ComparisonCard({ widget }: { widget: ComparisonWidget }) {
  const cols = widget.columns || [];
  const rows = widget.rows || [];
  if (cols.length === 0 && rows.length === 0) return null;

  return (
    <div className="pgpt-card my-3">
      <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Table2 className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
            <span className="text-[14px] font-semibold text-[var(--text-strong)] tracking-tight truncate">
              {widget.title}
            </span>
          </div>
          {widget.subtitle && (
            <p className="text-xs text-[var(--text-muted)] mt-0.5 pl-6">{widget.subtitle}</p>
          )}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-[13px]">
          {cols.length > 0 && (
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/45">
                <th className="px-4 py-2.5 text-[11.5px] font-medium text-[var(--text-muted)] whitespace-nowrap w-[120px]">
                  维度
                </th>
                {cols.map((col, i) => (
                  <th
                    key={i}
                    className="px-4 py-2.5 text-[12.5px] font-semibold text-[var(--text-strong)] min-w-[130px]"
                  >
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
          )}
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {rows.map((row, rIdx) => (
              <tr
                key={rIdx}
                className={
                  row.highlight
                    ? 'bg-[var(--bg-surface)]/55'
                    : 'hover:bg-[var(--bg-surface)]/30 transition-colors'
                }
              >
                <td className="px-4 py-3 font-medium text-[var(--text-strong)] align-top whitespace-nowrap">
                  <div className="flex items-center gap-2">
                    {row.highlight && (
                      <span className="w-1.5 h-1.5 rounded-full bg-[var(--text-strong)] shrink-0" />
                    )}
                    <span>{row.label}</span>
                  </div>
                </td>
                {(row.values || []).map((val, cIdx) => (
                  <td key={cIdx} className="px-4 py-3 align-top text-[var(--text-secondary)]">
                    <MarkdownContent content={val} compact />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
