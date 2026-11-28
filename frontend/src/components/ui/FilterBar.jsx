import { Search } from 'lucide-react';

import { cn } from '@/lib/utils';

/**
 * The row of filters above a list.
 *
 * Five pages wrapped theirs in a bordered Card and five did not, so half the
 * lists in the product had a box above the table and half had the controls
 * sitting on the page. Neither is wrong; having both is. A box around a
 * search field also reads as a container holding something, which it is not
 * — the table below is the container.
 *
 * So: no box. The controls sit directly above the table they filter, and the
 * table's own border is the only one on the screen.
 */
export function FilterBar({ children, className }) {
  return (
    <div className={cn('mb-4 flex flex-wrap items-center gap-2', className)}>{children}</div>
  );
}

/**
 * The search field, with its icon.
 *
 * Every list has one and each had built its own — the icon positioned by
 * hand, the left padding guessed, and three different placeholders for the
 * same job ("Search by name...", "Search farmers", "Search…").
 */
export function SearchField({ value, onChange, placeholder = 'Search by name', label, className }) {
  return (
    <div className={cn('relative min-w-[16rem] flex-1', className)}>
      <Search
        className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400"
        aria-hidden="true"
      />
      <input
        type="search"
        className="input pl-9"
        aria-label={label || placeholder}
        placeholder={placeholder}
        value={value}
        onChange={onChange}
      />
    </div>
  );
}

/**
 * The grade filter.
 *
 * The product said "tier" in some places and "grade" in others, for the same
 * A–D mark — the scoring documents call it a grade, so that is what it is
 * called everywhere now. The qualifiers are gone too: "Tier A — Excellent"
 * is the platform's judgement of a farmer printed in a dropdown, and
 * "Moderate" told an administrator nothing that "C" did not.
 */
export function GradeFilter({ value, onChange, className }) {
  return (
    <select
      className={cn('input max-w-[12rem]', className)}
      aria-label="Filter by credit grade"
      value={value}
      onChange={onChange}
    >
      <option value="">Any grade</option>
      <option value="A">Grade A</option>
      <option value="B">Grade B</option>
      <option value="C">Grade C</option>
      <option value="D">Grade D</option>
    </select>
  );
}
