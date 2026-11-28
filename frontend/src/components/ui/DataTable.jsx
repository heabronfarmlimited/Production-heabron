import { cn } from '@/lib/utils';
import { pageRange } from '@/lib/pagination';

/**
 * The table.
 *
 * Most of the admin portal is this component, so it carries most of the
 * visual language. Three things changed from the previous version:
 *
 *   Headers are sentence case, not tracked capitals. A column head that
 *   reads "Actual / expected" is faster than "ACTUAL / EXPECTED", because
 *   capitals strip the word of the outline a reader recognises it by.
 *
 *   The header sticks. These lists run to hundreds of rows and the previous
 *   one scrolled away, so by row forty an administrator was counting columns
 *   to work out which number they were looking at.
 *
 *   Numbers are tabular everywhere, not only in right-aligned columns. A
 *   column of naira with proportional digits is ragged, and the reader has
 *   to read each value instead of seeing which is largest.
 */
export function DataTable({ columns, rows, loading, empty, onRowClick, caption }) {
  // Every caller passes `rows` straight from a query result, so a failed or
  // pending fetch hands in `undefined` — and `rows.length` on undefined
  // white-screens the page instead of showing the empty state.
  const safeRows = Array.isArray(rows) ? rows : [];
  const safeColumns = Array.isArray(columns) ? columns : [];

  return (
    <div className="overflow-hidden rounded-md border border-slate-200 bg-surface">
      <div className="max-h-[70vh] overflow-auto">
        <table className="w-full border-collapse">
          {caption && <caption className="sr-only">{caption}</caption>}
          <thead>
            <tr>
              {safeColumns.map((c) => (
                <th
                  key={c.key}
                  scope="col"
                  className={cn(
                    't-head',
                    c.align === 'right' && 'text-right',
                    c.align === 'center' && 'text-center'
                  )}
                  style={{ width: c.width }}
                >
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading && safeRows.length === 0 && (
              <tr>
                <td colSpan={safeColumns.length} className="px-4 py-5">
                  <div className="space-y-2">
                    {Array.from({ length: 6 }).map((_, i) => (
                      <div key={i} className="skeleton h-8" />
                    ))}
                  </div>
                </td>
              </tr>
            )}

            {!loading && safeRows.length === 0 && (
              <tr>
                <td colSpan={safeColumns.length}>
                  {typeof empty === 'string' ? (
                    <p className="px-4 py-12 text-center text-base text-slate-500">{empty}</p>
                  ) : (
                    empty || <p className="px-4 py-12 text-center text-base text-slate-500">Nothing here yet.</p>
                  )}
                </td>
              </tr>
            )}

            {safeRows.map((row, i) => (
              <tr
                key={row.id || i}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                // Clickable rows were mouse-only. A tab stop and an
                // Enter/Space handler make them reachable from the keyboard.
                tabIndex={onRowClick ? 0 : undefined}
                role={onRowClick ? 'button' : undefined}
                onKeyDown={
                  onRowClick
                    ? (e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onRowClick(row);
                        }
                      }
                    : undefined
                }
                className={cn('t-row', onRowClick && 'cursor-pointer focus-visible:bg-slate-100')}
              >
                {safeColumns.map((c) => (
                  <td
                    key={c.key}
                    className={cn(
                      't-cell',
                      c.align === 'right' && 'text-right',
                      c.align === 'center' && 'text-center'
                    )}
                  >
                    {c.render ? c.render(row) : (row[c.key] ?? <span className="text-slate-400">—</span>)}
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

export function Pagination({ page, pageSize, total, onPageChange }) {
  const { page: shown, totalPages, first, last, total: count } = pageRange({ page, pageSize, total });
  if (totalPages <= 1) return null;

  return (
    <div className="mt-4 flex items-center justify-between gap-4">
      {/* "41–60 of 312" answers where you are; "page 3 of 16" does not. */}
      <p className="text-meta tabular-nums text-slate-600">
        {first.toLocaleString()}–{last.toLocaleString()} of {count.toLocaleString()}
      </p>
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={shown <= 1}
          onClick={() => onPageChange(shown - 1)}
          className="btn-secondary px-3 py-1.5 text-meta"
        >
          Previous
        </button>
        <button
          type="button"
          disabled={shown >= totalPages}
          onClick={() => onPageChange(shown + 1)}
          className="btn-secondary px-3 py-1.5 text-meta"
        >
          Next
        </button>
      </div>
    </div>
  );
}
