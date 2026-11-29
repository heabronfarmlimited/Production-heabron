import { useQuery } from '@tanstack/react-query';

import api from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { PageHeader } from '@/components/ui/PageHeader';
import { Card, Code, EmptyState, StatusPill } from '@/components/ui/Card';
import { DataTable } from '@/components/ui/DataTable';
import { ORG_ROLE_LABELS } from '@/lib/brand';
import { asRows, formatDateTime } from '@/lib/utils';

/**
 * Who else is in this organisation.
 *
 * Read-only, deliberately. Heabron creates the organisation and its first
 * administrator, and adds people to it — so a "Add teammate" button here
 * would be a button that cannot work. What an organisation admin actually
 * needs is the answer to a question they have no other way to ask: who has
 * access to our farmers' records, what can each of them do, and when was
 * each of them last here.
 *
 * The last column is the point of the page. An account that has not been
 * used in six months is the one to tell Heabron to close.
 */
export default function PartnerTeamPage() {
  const { partner } = useAuth();

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['partner-team'],
    queryFn: () => api.get('/partner/team'),
  });

  const members = asRows(data?.members);

  const columns = [
    {
      key: 'name',
      label: 'Name',
      render: (m) => (
        <div className="min-w-0">
          <p className="truncate font-medium text-ink">{m.name || 'Name not set'}</p>
          <p className="truncate text-meta text-slate-500">{m.email || '—'}</p>
        </div>
      ),
    },
    {
      key: 'publicId',
      label: 'ID',
      width: 170,
      render: (m) => (m.publicId ? <Code value={m.publicId} /> : <span className="text-slate-400">—</span>),
    },
    {
      key: 'orgRole',
      label: 'Can do',
      width: 190,
      render: (m) => (
        <span className="text-ink">
          {ORG_ROLE_LABELS[m.orgRole] || 'Full access'}
        </span>
      ),
    },
    {
      key: 'status',
      label: 'Account',
      width: 130,
      render: (m) => <StatusPill status={m.status} />,
    },
    {
      key: 'lastLoginAt',
      label: 'Last signed in',
      width: 170,
      render: (m) =>
        m.lastLoginAt ? (
          formatDateTime(m.lastLoginAt)
        ) : (
          <span className="text-slate-400">Never</span>
        ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Team"
        description={`Everyone who can sign in as ${
          partner?.organizationName || 'this organisation'
        }. Heabron adds and removes people — write to them to change this list.`}
      />

      {isError && (
        <p className="mb-4 rounded-md border border-rust-200 bg-rust-50 px-4 py-3 text-base text-rust-700">
          {error?.message || 'Could not load the team.'}
        </p>
      )}

      <DataTable
        columns={columns}
        rows={members}
        loading={isLoading}
        caption={`Team members at ${partner?.organizationName || 'this organisation'}`}
        empty={
          <EmptyState
            title="No one else yet"
            description="You are the only account on this organisation. Email Heabron to have colleagues added."
          />
        }
      />

      <Card className="mt-5">
        <p className="text-base font-medium text-ink">What each role can do</p>
        <dl className="mt-3 space-y-2.5">
          {[
            [
              'Organisation admin',
              'Everything below, plus editing the organisation’s registered details.',
            ],
            [
              'Decision maker',
              `Answers financing applications and asks Heabron for farmer records — ${
                DECISION_TITLE[partner?.orgType] || 'a credit officer'
              }, in your own words.`,
            ],
            ['Analyst', 'Reads records, reports and applications. Decides nothing.'],
            ['Finance officer', 'Disbursement, repayment and portfolio figures.'],
          ].map(([role, what]) => (
            <div key={role} className="sm:flex sm:gap-4">
              <dt className="w-44 shrink-0 text-base font-medium text-ink">{role}</dt>
              <dd className="text-base text-slate-600">{what}</dd>
            </div>
          ))}
        </dl>
      </Card>
    </>
  );
}

/** What the decision-maker is called in each trade. */
const DECISION_TITLE = {
  financial_institution: 'a credit officer',
  insurance: 'an underwriter',
  supplier: 'a procurement officer',
  processor: 'a buyer',
};
