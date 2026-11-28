import { Link } from 'react-router-dom';

import { PageHeader } from '@/components/ui/PageHeader';
import { Card } from '@/components/ui/Card';

/**
 * A module this organisation type will get, and does not have yet.
 *
 * Heabron's partner portal was built for lenders. Insurers, input suppliers
 * and processors can now be onboarded as their own organisation types, and
 * each has work the platform does not do yet — an insurer's policies and
 * claims, a supplier's catalogue and orders, a processor's intake and
 * batches. None of that has a backend.
 *
 * So this page says so. The alternative was a screen of plausible-looking
 * rows, and a partner who plans around a feature that does not exist is
 * worse off than one who was told the truth on the first click. It is still
 * written to be useful: what the module will do, and what this organisation
 * can do on the platform today.
 */
const MODULES = {
  policies: {
    title: 'Policies',
    summary:
      'Index-based and multi-peril cover written against the farmers and cooperatives disclosed to you, with premiums tied to verified acreage and a farmer’s credit grade.',
    instead: 'Read the credit files you have been granted, and ask for the records you need.',
  },
  claims: {
    title: 'Claims',
    summary:
      'Claims raised against a policy, with the season’s verified yield and the field agent’s notes attached to each one.',
    instead: 'Yield verification history already sits on each farmer’s record.',
  },
  catalogue: {
    title: 'Catalogue',
    summary:
      'The inputs you supply — seed, fertiliser, agrochemicals — priced per state and season, so a financing request can be costed against what you actually sell.',
    instead: 'Heabron’s input cost benchmarks already price loan limits per crop and state.',
  },
  orders: {
    title: 'Orders',
    summary:
      'Input orders placed against approved financing, through to delivery confirmation by the field agent.',
    instead: 'Deliveries against financed inputs are recorded by Heabron and visible on each request.',
  },
  intake: {
    title: 'Intake',
    summary:
      'Produce received at your facility, weighed against the cooperative that supplied it and the season it came from.',
    instead: 'Offtake history is on each farmer’s record under market access.',
  },
  batches: {
    title: 'Batches',
    summary:
      'Intake grouped into batches, traceable back to the farms and seasons that make them up.',
    instead: 'Cooperative records carry the member farms and their verified seasons.',
  },
};

export default function PartnerModulePage({ module }) {
  const m = MODULES[module] || {
    title: 'Not available yet',
    summary: 'This part of the portal has not been built.',
  };

  return (
    <>
      <PageHeader title={m.title} description="Not available yet." />

      <Card className="max-w-[62ch]">
        <p className="text-base text-slate-700">{m.summary}</p>
        <p className="mt-4 text-base text-slate-700">
          It is not built yet, so there is nothing here to show you — rather than a screen of
          sample rows that would read as real.
        </p>
        {m.instead && (
          <>
            <p className="mt-5 text-base font-medium text-ink">In the meantime</p>
            <p className="mt-1 text-base text-slate-600">{m.instead}</p>
          </>
        )}
        <div className="mt-5 flex flex-wrap gap-4">
          <Link to="/partner/farmers" className="text-base font-medium text-forest-700 underline">
            Farmers you can see
          </Link>
          <Link
            to="/partner/data-requests"
            className="text-base font-medium text-forest-700 underline"
          >
            Request records
          </Link>
        </div>
      </Card>
    </>
  );
}
