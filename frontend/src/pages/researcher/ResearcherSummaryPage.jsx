import { useEffect, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Printer } from 'lucide-react';

import api from '@/lib/api';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { formatDate, formatDateTime, formatNumber, humanize } from '@/lib/utils';
import { BRAND } from '@/lib/brand';

/**
 * The PDF summary export — the brief's "PDF summary exports".
 *
 * The document is laid out here and printed by the browser, which is how
 * this codebase already produces the credit report PDF and for the same
 * reason: a PDF engine on a serverless function is megabytes of
 * dependency to typeset one page.
 *
 * What matters for the brief happens on the server before this page has
 * anything to show. Fetching `?format=pdf` re-checks the dataset grant
 * and writes the export row and the audit entry; a researcher whose
 * access was withdrawn after the query ran gets a refusal here, not a
 * document. Nothing on this page is assembled from data the browser was
 * already holding.
 *
 * It is a SUMMARY: the figures, their provenance and their limitations.
 * Full records are what CSV and Excel are for.
 */
export default function ResearcherSummaryPage() {
  const { queryId } = useParams();
  const navigate = useNavigate();
  const printed = useRef(false);

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['researcher-summary', queryId],
    queryFn: () => api.get(`/researcher/queries/${queryId}/export`, { params: { format: 'pdf' } }),
    // Each fetch is a logged export, so this must not refetch behind the
    // researcher's back and write audit rows they did not ask for.
    refetchOnWindowFocus: false,
    refetchOnMount: false,
    staleTime: Infinity,
    retry: false,
  });

  // Opens the print dialogue once the document is actually on screen. The
  // guard matters: without it a re-render after the dialogue is dismissed
  // reopens it, which traps the page.
  useEffect(() => {
    if (!data || printed.current) return;
    printed.current = true;
    const t = setTimeout(() => window.print(), 350);
    return () => clearTimeout(t);
  }, [data]);

  if (isLoading) {
    return <p className="p-8 text-center text-base text-slate-500">Preparing the summary…</p>;
  }

  if (isError) {
    return (
      <Card padded className="m-6 max-w-xl border-red-200 bg-red-50/60">
        <h1 className="mb-1 text-lead font-semibold text-ink">Summary not available</h1>
        <p className="text-base text-red-800">
          {error?.message || 'This query could not be exported.'}
        </p>
        <Button variant="secondary" className="mt-4" onClick={() => navigate('/researcher/billing')}>
          <ArrowLeft className="size-4" /> Back to your queries
        </Button>
      </Card>
    );
  }

  const { summary, result, provenance } = data || {};
  const rows = result?.rows || [];
  // `suppressed` is the engine's own flag, not a figure. Printed as a
  // column it reads as a finding — a "Suppressed: Yes" against Zamfara —
  // when all it means is that the row has no numbers. The row is marked
  // instead, and the callout below says what the marking means.
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))]
    .filter((c) => c !== 'suppressed');

  return (
    <div className="mx-auto max-w-4xl p-6 print:p-0">
      <div className="no-print mb-6 flex flex-wrap items-center justify-between gap-3">
        <Button variant="secondary" onClick={() => navigate(-1)}>
          <ArrowLeft className="size-4" /> Back
        </Button>
        <Button onClick={() => window.print()}>
          <Printer className="size-4" /> Print or save as PDF
        </Button>
      </div>

      <header className="border-b-2 border-forest-700 pb-4">
        <p className="text-meta font-semibold text-forest-700">
          {BRAND.name} · Research extract
        </p>
        <h1 className="mt-1 text-2xl font-semibold text-ink">{provenance?.dataset}</h1>
        <p className="mt-1 text-base text-slate-600">
          Query {summary?.queryNo} · {humanize(summary?.aggregation || '')} level ·{' '}
          {formatNumber(summary?.rowCount)} {summary?.rowCount === 1 ? 'row' : 'rows'}
        </p>
      </header>

      <section className="mt-6">
        <h2 className="mb-2 text-lead font-semibold text-ink">Coverage</h2>
        <dl className="grid gap-x-8 gap-y-2 text-base sm:grid-cols-2">
          <Row label="States">{listOrAll(provenance?.coverage?.states)}</Row>
          <Row label="Crops">{listOrAll(provenance?.coverage?.crops)}</Row>
          <Row label="Period">
            {provenance?.coverage?.periodStart || provenance?.coverage?.periodEnd
              ? `${formatDate(provenance.coverage.periodStart) || 'earliest'} — ${formatDate(provenance.coverage.periodEnd) || 'latest'}`
              : 'All available records'}
          </Row>
          <Row label="Retrieved">{formatDateTime(provenance?.retrievedAt)}</Row>
          <Row label="Source tables">{provenance?.source || '—'}</Row>
          <Row label="Data last refreshed">
            {provenance?.lastRefreshedAt ? formatDateTime(provenance.lastRefreshedAt) : 'Not recorded'}
          </Row>
        </dl>
      </section>

      {rows.length > 0 && (
        <section className="mt-6">
          <h2 className="mb-2 text-lead font-semibold text-ink">Figures</h2>
          <table className="w-full border-collapse text-base">
            <thead>
              <tr className="border-b border-slate-300">
                {columns.map((c) => (
                  <th key={c} className="py-1.5 pr-3 text-left font-semibold text-slate-600">
                    {prettyColumn(c)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr
                  key={r.group || i}
                  className={`border-b border-slate-100 ${r.suppressed ? 'text-slate-500' : ''}`}
                >
                  {columns.map((c, ci) => (
                    <td key={c} className="py-1.5 pr-3 tabular-nums text-ink">
                      {cell(r[c])}
                      {ci === 0 && r.suppressed && (
                        <span className="ml-1.5 text-meta text-amber-700">withheld</span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {result?.suppressed > 0 && (
        <p className="mt-4 border-l-2 border-amber-400 bg-amber-50 py-2 pl-3 text-base text-ink">
          {formatNumber(result.suppressed)}{' '}
          {result.suppressed === 1 ? 'group covers' : 'groups cover'} too few farmers to report
          without identifying them. They appear with their counts and no figures.
        </p>
      )}

      <section className="mt-6 border-t border-slate-200 pt-4">
        <h2 className="mb-2 text-lead font-semibold text-ink">Provenance and limitations</h2>
        <p className="max-w-prose text-base text-slate-700">
          {provenance?.verificationNote
            || 'No verification note is recorded for this dataset.'}
        </p>
        {provenance?.limitations && (
          <p className="mt-2 max-w-prose text-base text-slate-700">{provenance.limitations}</p>
        )}
        <p className="mt-3 max-w-prose text-meta text-slate-500">
          Figures reported by farmers or field agents are described as such and are
          not independently verified. This extract was produced for the research
          purpose it was approved against and is subject to the data-use terms
          accepted by the named researcher.
        </p>
      </section>

      <footer className="mt-8 border-t border-slate-200 pt-3 text-meta text-slate-500">
        {BRAND.name} · {summary?.queryNo} · generated {formatDateTime(provenance?.retrievedAt)}
      </footer>
    </div>
  );
}

function Row({ label, children }) {
  return (
    <div>
      {/* Sentence case, matching `.label` in index.css. The house style
          dropped tracked capitals from field labels deliberately: a word
          in capitals loses its shape and is measurably slower to read. */}
      <dt className="text-meta font-medium text-slate-600">{label}</dt>
      <dd className="text-ink">{children}</dd>
    </div>
  );
}

function listOrAll(v) {
  if (Array.isArray(v)) return v.length ? v.join(', ') : 'All';
  return v || 'All';
}

function prettyColumn(c) {
  if (!c.includes('__')) return humanize(c);
  const [field, stat] = c.split('__');
  return `${humanize(field)} — ${stat}`;
}

function cell(v) {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number') return formatNumber(v);
  return String(v);
}
