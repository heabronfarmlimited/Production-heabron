import { cn } from '@/lib/utils';

/**
 * The top of a page: what it is, and what you can do here.
 *
 * THE EYEBROW IS GONE, DELIBERATELY.
 *
 * Every page used to open with a tracked ALL-CAPS kicker above the
 * title — "CREDIT SCORING" over "Yield Verification", "ONBOARDING" over
 * "Field Agent Applications". It was the strongest single tell that these
 * screens were generated rather than designed, and it was telling the reader
 * something the sidebar already had highlighted two inches to the left.
 * Capitals are also slower to read, because the word loses its outline.
 *
 * What replaced it is nothing. The title stands on its own, and the
 * description below it says the one thing a newcomer would not guess.
 */
export function PageHeader({ title, description, actions, className }) {
  return (
    <header
      className={cn(
        'mb-6 flex flex-col gap-3 border-b border-slate-200 pb-5 md:flex-row md:items-start md:justify-between md:gap-6',
        className
      )}
    >
      <div className="min-w-0">
        <h1 className="page-title">{title}</h1>
        {description && <p className="page-sub">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}
