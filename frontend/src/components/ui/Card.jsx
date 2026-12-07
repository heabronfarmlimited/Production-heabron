import { useNavigate } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';

import { cn } from '@/lib/utils';

function useNavigateSafe() {
  try {
    return useNavigate();
  } catch {
    return null;
  }
}

export function Card({ className, children, padded = true, ...rest }) {
  return (
    <div className={cn('card', padded && 'card-pad', className)} {...rest}>
      {children}
    </div>
  );
}

/**
 * A credit grade.
 *
 * The one piece of boldness in the system. A lender opens a farmer's record
 * to read exactly this, so it is set as a square letter mark rather than a
 * pill — distinct in shape from every status in the product, so the eye
 * finds it without reading.
 */
const GRADE_CLASS = { A: 'grade-A', B: 'grade-B', C: 'grade-C', D: 'grade-D' };

export function TierPill({ tier, className, showLabel = true }) {
  /*
    Only A to D is a grade. Anything else — a status that reached this prop
    by mistake, a tier the model gains later — is "not yet scored" rather
    than a word crammed into a letter-sized square, which overlapped the
    label beside it and still read as a grade the platform had issued.
  */
  const raw = tier ? String(tier).toUpperCase() : null;
  const grade = raw && GRADE_CLASS[raw] ? raw : null;
  const cls = GRADE_CLASS[grade] || 'grade-none';

  if (!showLabel) {
    return (
      <span className={cn(cls, className)} title={grade ? `Grade ${grade}` : 'Not yet graded'}>
        {grade || '–'}
      </span>
    );
  }

  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <span className={cls}>{grade || '–'}</span>
      {/*
       * "Not yet scored", never "Tier D with a score of zero". A farmer who
       * has not been assessed is not the same as a farmer assessed badly,
       * and showing the worst grade for missing data is a judgement the
       * platform has not actually made.
       */}
      <span className="text-meta text-slate-600">{grade ? `Grade ${grade}` : 'Not yet scored'}</span>
    </span>
  );
}

/**
 * Every state in the product, in one shape.
 *
 * Four tones and nothing else: settled, waiting on someone, stopped, or
 * inactive. A dot carries the colour so the label itself stays near-black
 * and readable, and the mark is square-cornered so it never competes with
 * the grade.
 */
const STATE_TONE = {
  // Settled, verified, done.
  active: 'good',
  approved: 'good',
  verified: 'good',
  completed: 'good',
  disbursed: 'good',
  paid: 'good',
  collected: 'good',
  earned: 'good',
  granted: 'good',

  // Waiting on a person.
  pending: 'wait',
  // The LPO's middle stages. Each one is a thing somebody still has to do:
  // the farmer has to answer, pick the crop, or bring it in.
  sent: 'wait',
  accepted: 'wait',
  ready_for_pickup: 'wait',
  pending_verification: 'wait',
  partially_approved: 'wait',
  mismatch: 'wait',
  review: 'wait',
  starter: 'wait',
  open: 'wait',
  overdue: 'wait',

  // Stopped.
  rejected: 'stop',
  failed: 'stop',
  reversed: 'stop',
  defaulted: 'stop',
  frozen: 'stop',
  suspended: 'stop',
  withdrawn: 'stop',

  // Nothing has happened yet.
  unscored: 'idle',
  draft: 'idle',
  superseded: 'idle',
  cancelled: 'idle',
  released: 'idle',
  overridden: 'idle',
};

const TONE_CLASS = {
  good: 'state-good',
  wait: 'state-wait',
  stop: 'state-stop',
  idle: 'state-idle',
};

const DOT_CLASS = {
  good: 'bg-forest-500',
  wait: 'bg-amber-400',
  stop: 'bg-rust-500',
  idle: 'bg-slate-400',
};

/** Sentence case, with the underscores a database column leaves behind. */
function readable(value) {
  const text = String(value).replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function StatusPill({ status, label, className }) {
  if (status === null || status === undefined || status === '') {
    return <span className={cn('state-idle', className)}>Not set</span>;
  }
  const tone = STATE_TONE[status] || 'idle';
  return (
    <span className={cn(TONE_CLASS[tone], className)}>
      <span className={cn('state-dot', DOT_CLASS[tone])} aria-hidden="true" />
      {label || readable(status)}
    </span>
  );
}

/**
 * A reference code.
 *
 * Public IDs, registration numbers and request references get read out over
 * the phone and compared character by character. A fixed advance is what
 * makes a transposed digit visible, which is the one place a monospace face
 * earns its keep in this interface.
 */
export function Code({ value, className }) {
  if (!value) return <span className="text-slate-400">—</span>;
  return <span className={cn('code', className)}>{value}</span>;
}

/**
 * An empty screen is an invitation, not an apology.
 *
 * The icon tile is gone: a large decorative glyph above every empty table
 * was the same furniture repeated whatever the screen, and it pushed the one
 * useful sentence below the fold on a laptop.
 */
export function EmptyState({ title, description, action }) {
  return (
    <div className="px-6 py-14 text-center">
      <p className="text-lead font-semibold text-ink">{title}</p>
      {description && (
        <p className="mx-auto mt-1.5 max-w-[46ch] text-base text-slate-600">{description}</p>
      )}
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}

export function Skeleton({ className }) {
  return <div className={cn('skeleton', className)} />;
}

/**
 * A figure on a dashboard.
 *
 * The number leads and the label sits under it, because someone scanning a
 * row of these is looking for the value and reads the label only once they
 * have found something interesting. The old version put a tracked ALL-CAPS
 * label above the number and an icon tile beside it; the icon said nothing
 * the label did not.
 */
export function MetricCard({ label, value, sub, tone = 'default', to, onClick, icon: Glyph }) {
  const navigate = useNavigateSafe();
  const clickable = Boolean(to || onClick);

  const handle = () => {
    if (onClick) return onClick();
    if (to && navigate) navigate(to);
  };

  // A clickable card is a button: focusable, operable from the keyboard and
  // announced as actionable. (A real <button> would be cleaner, but the body
  // contains <p> elements, which are not valid children of one.)
  return (
    <div
      role={clickable ? 'button' : undefined}
      tabIndex={clickable ? 0 : undefined}
      aria-label={clickable ? `${label}: ${value}` : undefined}
      onClick={clickable ? handle : undefined}
      onKeyDown={
        clickable
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                handle();
              }
            }
          : undefined
      }
      className={cn(
        'group relative rounded-md border p-4 transition-colors',
        // `alert` is for a figure that is bad news when it is high — a loss
        // ratio over its threshold, say. The card carries the warning so
        // that a number which needs acting on cannot be read as routine.
        tone === 'primary'
          ? 'border-forest-600 bg-forest-500 text-white'
          : tone === 'alert'
            ? 'border-rust-300 bg-rust-50'
            : 'border-slate-200 bg-surface',
        clickable && 'cursor-pointer hover:border-forest-300'
      )}
    >
      {/* Optional, and placed where it cannot push the figure around:
          absolutely positioned, so a card with an icon and one without
          line up on the same grid. Decorative — the label already says
          what the number is — so it is hidden from assistive tech. */}
      {Glyph && !clickable && (
        <Glyph
          aria-hidden="true"
          strokeWidth={1.75}
          className={cn(
            'absolute right-4 top-4 size-5',
            tone === 'primary' ? 'text-forest-100' : tone === 'alert' ? 'text-rust-400' : 'text-slate-400'
          )}
        />
      )}
      <p
        className={cn(
          'font-display text-figure font-bold tabular-nums',
          tone === 'primary' ? 'text-white' : tone === 'alert' ? 'text-rust-600' : 'text-ink'
        )}
      >
        {value}
      </p>
      <p
        className={cn(
          'mt-1 text-base font-medium',
          tone === 'primary' ? 'text-forest-50' : tone === 'alert' ? 'text-rust-700' : 'text-slate-600'
        )}
      >
        {label}
      </p>
      {sub && (
        <p className={cn('mt-0.5 text-meta', tone === 'primary' ? 'text-forest-100' : tone === 'alert' ? 'text-rust-500' : 'text-slate-500')}>
          {sub}
        </p>
      )}
      {clickable && (
        <ArrowUpRight
          aria-hidden="true"
          className={cn(
            'absolute right-3 top-3 size-4 opacity-0 transition-opacity group-hover:opacity-100',
            tone === 'primary' ? 'text-white' : 'text-forest-500'
          )}
        />
      )}
    </div>
  );
}
