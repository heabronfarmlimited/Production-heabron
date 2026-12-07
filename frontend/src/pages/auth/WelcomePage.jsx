import { useNavigate } from 'react-router-dom';

// By name, not as a namespace. `import * as Icons` so a string could be
// looked up at runtime defeats tree-shaking and pulls the whole set —
// about 770 KB — into the bundle. AppShell carries the same note.
import { Building2, Microscope, ShieldCheck } from 'lucide-react';

import { BRAND } from '@/lib/brand';

/**
 * The front door.
 *
 * Three ways in, and they are not the same kind of thing — which is the
 * whole reason this page exists instead of one login box. An
 * administrator cannot self-register and is told so. A partner is
 * onboarded by Heabron. A researcher signs up here and waits to be
 * reviewed. Sending all three to a single form would mean two of them
 * discovering the rules only after being refused.
 *
 * The cards say what each path leads to, not just who it is for. "Sign
 * in" and "Apply for access" are different promises and a visitor should
 * know which one they are accepting before they click.
 */

const PATHS = [
  {
    key: 'admin',
    Icon: ShieldCheck,
    title: 'Administrator',
    blurb: 'Heabron staff. Accounts are created by a Super Admin — there is no sign-up.',
    action: 'Sign in',
    to: '/login',
  },
  {
    key: 'partner',
    Icon: Building2,
    title: 'Institutional partner',
    blurb:
      'Lenders, insurers, input manufacturers and off-takers. Heabron onboards your organisation, then you sign in here.',
    action: 'Sign in',
    to: '/login',
  },
  {
    key: 'researcher',
    Icon: Microscope,
    title: 'Researcher',
    blurb:
      'Academic and institutional researchers. Create an account, tell us about your work, and buy the data you are approved for.',
    action: 'Create an account',
    to: '/researcher/register',
    primary: true,
  },
];

export default function WelcomePage() {
  const navigate = useNavigate();

  return (
    <main className="min-h-screen bg-canvas">
      <div className="mx-auto w-full max-w-5xl px-4 py-12 sm:py-16">
        <header className="flex flex-col items-start gap-5 sm:flex-row sm:items-center">
          <img src={BRAND.logoUrl} alt="" className="h-14 w-auto max-w-[180px] object-contain object-left" />
          <div>
            <h1 className="text-display font-semibold text-ink">{BRAND.shortName}</h1>
            <p className="mt-1 max-w-xl text-lead text-slate-600">
              Credit scoring for Nigerian farming cooperatives — built from verified production,
              repayment and field-agent records.
            </p>
          </div>
        </header>

        <h2 className="mt-12 text-base font-medium uppercase tracking-wide text-slate-500">
          How are you using CoopScore?
        </h2>

        <div className="mt-4 grid gap-4 md:grid-cols-3">
          {PATHS.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => navigate(p.to)}
              className={[
                'card card-pad group flex flex-col items-start text-left transition-shadow',
                'hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest-600',
                p.primary ? 'border-forest-300 bg-forest-50/40' : '',
              ].join(' ')}
            >
              <span
                className={[
                  'flex h-11 w-11 items-center justify-center rounded-lg',
                  p.primary ? 'bg-forest-700 text-white' : 'bg-slate-100 text-slate-700',
                ].join(' ')}
              >
                <p.Icon size={22} strokeWidth={1.75} aria-hidden="true" />
              </span>
              <h3 className="mt-4 text-lead font-semibold text-ink">{p.title}</h3>
              <p className="mt-1.5 flex-1 text-base text-slate-600">{p.blurb}</p>
              <span
                className={[
                  'mt-4 text-base font-medium',
                  p.primary ? 'text-forest-800' : 'text-forest-700',
                  'group-hover:underline',
                ].join(' ')}
              >
                {p.action}
              </span>
            </button>
          ))}
        </div>

        <div className="mt-10 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-whisper pt-6 text-base text-slate-600">
          <button
            type="button"
            onClick={() => navigate('/login')}
            className="font-medium text-forest-700 hover:underline"
          >
            Already have an account? Sign in
          </button>
          <a href={`mailto:${BRAND.supportEmail}`} className="hover:underline">
            Help and support
          </a>
        </div>
      </div>
    </main>
  );
}
