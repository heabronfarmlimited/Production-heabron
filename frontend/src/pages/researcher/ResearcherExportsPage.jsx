import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileSpreadsheet, FileText, FileJson, FileDown } from 'lucide-react';

import api from '@/lib/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { DataTable, Pagination } from '@/components/ui/DataTable';
import { Card, EmptyState } from '@/components/ui/Card';
import { formatDateTime, formatNumber } from '@/lib/utils';

/**
 * Exports & Downloads — the brief's section 13.
 *
 * This page shows the researcher the same `research_exports` rows that
 * Heabron's audit reads. That is deliberate: a download history the
 * subject of the audit cannot see is a record kept about them rather
 * than with them, and the two copies could drift without anyone
 * noticing.
 *
 * There is no "download again" button here. Every download re-checks the
 * grant at the moment it happens, so a link on this page would either
 * have to re-run that check (in which case it belongs with the results,
 * where the query is) or skip it (in which case a revoked grant leaks
 * through an old row). It belongs with the query.
 */

const FORMATS = {
  csv: { label: 'CSV', Glyph: FileText, note: 'Comma-separated, opens anywhere' },
  xlsx: { label: 'Excel', Glyph: FileSpreadsheet, note: 'Workbook with a header row' },
  pdf: { label: 'PDF summary', Glyph: FileDown, note: 'Summary sheet, not the full records' },
  json: { label: 'JSON', Glyph: FileJson, note: 'For analysis in R or Python' },
};

export default function ResearcherExportsPage() {
  const [page, setPage] = useState(1);

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['researcher-exports', page],
    queryFn: () => api.list('/researcher/exports', { params: { page, pageSize: 25 } }),
  });

  const rows = data?.data || [];
  const meta = data?.meta;

  const columns = [
    {
      key: 'format',
      label: 'File',
      render: (r) => {
        const f = FORMATS[r.format] || { label: r.format, Glyph: FileDown, note: '' };
        const { Glyph } = f;
        return (
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-forest-50 text-forest-700">
              <Glyph className="size-4" />
            </span>
            <div className="min-w-0">
              <p className="font-medium text-ink">{f.label}</p>
              <p className="truncate text-meta text-slate-500">{f.note}</p>
            </div>
          </div>
        );
      },
    },
    {
      key: 'query',
      label: 'Query',
      render: (r) => (
        <div className="min-w-0">
          <p className="truncate font-medium text-ink">{r.research_queries?.query_no || '—'}</p>
          <p className="truncate text-meta text-slate-500">
            {r.research_queries?.research_datasets?.name || 'Dataset no longer listed'}
          </p>
        </div>
      ),
    },
    {
      key: 'row_count',
      label: 'Rows',
      align: 'right',
      render: (r) => <span className="tabular-nums">{formatNumber(r.row_count)}</span>,
    },
    {
      key: 'created_at',
      label: 'Downloaded',
      render: (r) => <span className="text-slate-600">{formatDateTime(r.created_at)}</span>,
    },
  ];

  return (
    <>
      <PageHeader
        title="Downloads"
        description="Every file you have taken off the platform, with the query it came from."
      />

      {isError && (
        <Card padded className="mb-4 border-red-200 bg-red-50/60">
          <p className="text-base text-red-800">
            {error?.message || 'Could not load your download history.'}
          </p>
        </Card>
      )}

      <DataTable
        columns={columns}
        rows={rows}
        loading={isLoading}
        caption="Export history"
        empty={
          <EmptyState
            title="Nothing downloaded yet"
            description="Files you export from a completed query are listed here, with their format and row count."
          />
        }
      />
      <Pagination
        page={meta?.page || page}
        pageSize={meta?.pageSize || 25}
        total={meta?.total || 0}
        onPageChange={setPage}
      />

      <p className="mt-4 max-w-prose text-meta text-slate-500">
        This is the same record Heabron&apos;s audit keeps. Access is re-checked
        every time a file is produced, so a download here reflects a grant that
        was live at that moment — not necessarily one that is live now.
      </p>
    </>
  );
}
