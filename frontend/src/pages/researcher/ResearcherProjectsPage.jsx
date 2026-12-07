import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';

import api from '@/lib/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { DataTable, Pagination } from '@/components/ui/DataTable';
import { EmptyState, StatusPill } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Field, Input, Textarea } from '@/components/ui/Input';
import { formatDate, humanize } from '@/lib/utils';

/**
 * Projects are how a researcher's requests and queries hang together.
 *
 * Optional throughout — somebody answering one question should not have
 * to invent a project to do it — but a reviewer reading an access
 * request is better served by one that names the work it belongs to.
 */
const EMPTY = { title: '', objective: '', discipline: '', periodStart: '', periodEnd: '' };

export default function ResearcherProjectsPage() {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const { data, isLoading } = useQuery({
    queryKey: ['researcher-projects', page],
    queryFn: () => api.list('/researcher/projects', { params: { page, pageSize: 25 } }),
  });

  const create = useMutation({
    mutationFn: () =>
      api.post('/researcher/projects', {
        title: form.title.trim(),
        objective: form.objective.trim() || undefined,
        discipline: form.discipline.trim() || undefined,
        periodStart: form.periodStart || undefined,
        periodEnd: form.periodEnd || undefined,
      }),
    onSuccess: () => {
      toast.success('Project created.');
      setOpen(false);
      setForm(EMPTY);
      qc.invalidateQueries({ queryKey: ['researcher-projects'] });
    },
    onError: (e) => toast.error(e?.message || 'Could not create the project'),
  });

  const columns = [
    {
      key: 'title',
      label: 'Project',
      render: (r) => (
        <div className="min-w-0">
          <p className="truncate font-medium text-ink">{r.title}</p>
          {r.discipline && <p className="truncate text-meta text-slate-500">{r.discipline}</p>}
        </div>
      ),
    },
    {
      key: 'period',
      label: 'Period',
      width: 200,
      render: (r) =>
        r.period_start || r.period_end
          ? `${r.period_start ? formatDate(r.period_start) : '—'} to ${r.period_end ? formatDate(r.period_end) : '—'}`
          : '—',
    },
    { key: 'created_at', label: 'Created', width: 140, render: (r) => formatDate(r.created_at) },
    {
      key: 'status',
      label: 'Status',
      width: 130,
      render: (r) => <StatusPill status={r.status} label={humanize(r.status)} />,
    },
  ];

  return (
    <>
      <PageHeader
        title="Research projects"
        description="Group your access requests and queries under the work they belong to."
        actions={<Button onClick={() => setOpen(true)}>New project</Button>}
      />

      <DataTable
        columns={columns}
        rows={data?.data}
        loading={isLoading}
        caption="Research projects"
        empty={
          <EmptyState
            title="No projects yet"
            description="A project is optional, but it gives a reviewer the context behind a request."
            action={<Button onClick={() => setOpen(true)}>New project</Button>}
          />
        }
      />
      <Pagination
        page={data?.meta?.page || page}
        pageSize={data?.meta?.pageSize || 25}
        total={data?.meta?.total || 0}
        onPageChange={setPage}
      />

      <Modal open={open} onClose={() => setOpen(false)} title="New project" size="lg">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <Field label="Title" required>
            <Input value={form.title} onChange={(e) => set('title', e.target.value)} required />
          </Field>
          <Field label="Objective">
            <Textarea rows={3} value={form.objective} onChange={(e) => set('objective', e.target.value)} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Discipline">
              <Input value={form.discipline} onChange={(e) => set('discipline', e.target.value)} />
            </Field>
            <Field label="From">
              <Input type="date" value={form.periodStart} onChange={(e) => set('periodStart', e.target.value)} />
            </Field>
            <Field label="To">
              <Input type="date" value={form.periodEnd} onChange={(e) => set('periodEnd', e.target.value)} />
            </Field>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={create.isPending}>
              Create project
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
