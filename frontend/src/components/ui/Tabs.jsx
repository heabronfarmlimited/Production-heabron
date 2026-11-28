import { cn } from '@/lib/utils';

/**
 * The filter tabs above a list.
 *
 * There were three of these, one per page that needed them, and they did not
 * match: WalletsPage used rounded rectangles filled green, ChangeRequestsPage
 * used full pills with a border, ProductionsPage mapped its own buttons
 * inline. Three controls that do one job is how an interface stops feeling
 * like one product — and none of the three told a screen reader it was a
 * group of related filters.
 *
 * This is a segmented control rather than a row of pills: the segments share
 * one border, so they read as one control with a current selection instead
 * of several buttons that happen to sit together.
 *
 * `options` takes either plain values or `[value, label]` pairs, so a page
 * whose labels differ from its values — "Unverified" over `pending` — does
 * not need a parallel lookup.
 */
export function Tabs({ options, value, onChange, labels, ariaLabel = 'Filter', className }) {
  const items = (options || []).map((o) => (Array.isArray(o) ? o : [o, labels?.[o] ?? readable(o)]));

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn('inline-flex rounded-md border border-slate-200 bg-surface p-0.5', className)}
    >
      {items.map(([v, label]) => {
        const active = value === v;
        return (
          <button
            key={v || 'all'}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(v)}
            className={cn(
              'rounded-sm px-3 py-1.5 text-meta font-medium transition-colors',
              active ? 'bg-forest-500 text-white' : 'text-slate-600 hover:bg-slate-100 hover:text-ink'
            )}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}

function readable(value) {
  if (value === '' || value === null || value === undefined) return 'All';
  const text = String(value).replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
