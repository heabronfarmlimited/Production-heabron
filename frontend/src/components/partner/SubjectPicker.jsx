import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import api from '@/lib/api';
import { Field, Input, Select } from '@/components/ui/Input';

/**
 * Choose the farmer or cooperative a policy, order or intake note is about.
 *
 * WHY THIS IS A PICKER AND NOT AN ID FIELD
 *
 * A partner can only write against records Heabron has disclosed to them.
 * The server enforces that — an undisclosed id is refused with the same 404
 * as one that does not exist, so the endpoint cannot be used to find out
 * which farmers are real. But a form with a bare "Farmer ID" box invites
 * somebody to paste an id they were given on the phone, get a 404, and
 * conclude the system is broken.
 *
 * So the form only ever offers what they already have. The list comes from
 * the same grant-scoped endpoints the Records pages use, which means the
 * choices here and the records they can read are the same set by
 * construction rather than by agreement.
 *
 * WHEN THE LIST IS EMPTY
 *
 * That is the normal state for a new partner, and it is the single most
 * likely moment for somebody to think the portal is broken. So the empty
 * case explains what has to happen — ask Heabron for records — rather than
 * showing an empty dropdown.
 */
export function SubjectPicker({ value, onChange, disabled, required }) {
  // `value` is { kind: 'farmer' | 'cooperative', id } or null.
  const [kind, setKind] = useState(value?.kind || 'cooperative');
  const [search, setSearch] = useState('');

  const { data, isLoading, isError } = useQuery({
    queryKey: ['partner-subjects', kind, search],
    queryFn: () =>
      api.list(kind === 'farmer' ? '/partner/farmers' : '/partner/cooperatives', {
        params: { search: search || undefined, pageSize: 50 },
      }),
    // A keystroke per request would be a request per keystroke; the list is
    // small and already scoped, so it is filtered on the server only when
    // the field settles.
    staleTime: 30_000,
  });

  const rows = data?.data || [];

  const pick = (id) => {
    onChange(id ? { kind, id } : null);
  };

  return (
    <div className="space-y-3">
      <Field label="This record is about" required={required}>
        <div className="flex gap-2">
          {[
            ['cooperative', 'A cooperative'],
            ['farmer', 'A farmer'],
          ].map(([k, label]) => (
            <button
              key={k}
              type="button"
              disabled={disabled}
              aria-pressed={kind === k}
              onClick={() => {
                setKind(k);
                setSearch('');
                // The previous choice belongs to the other list, so keeping
                // it would submit a cooperative id in the farmer field.
                onChange(null);
              }}
              className={`rounded-lg px-3 py-1.5 text-sm ${
                kind === k ? 'bg-forest-500 text-white' : 'bg-white text-smoke hover:bg-bone'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </Field>

      <Input
        placeholder={kind === 'farmer' ? 'Search name or FM-…' : 'Search name or CP-…'}
        value={search}
        disabled={disabled}
        onChange={(e) => setSearch(e.target.value)}
      />

      {isError ? (
        <p className="text-sm text-red-700">
          Could not load the records disclosed to you. Try again in a moment.
        </p>
      ) : isLoading ? (
        <p className="text-sm text-smoke">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          {search
            ? 'Nothing disclosed to you matches that.'
            : `No ${kind === 'farmer' ? 'farmers have' : 'cooperatives have'} been disclosed to your organisation yet. Ask Heabron for the records you need under Data requests, and they will appear here once approved.`}
        </p>
      ) : (
        <Select
          value={value?.id || ''}
          disabled={disabled}
          onChange={(e) => pick(e.target.value)}
          required={required}
        >
          <option value="">Choose…</option>
          {rows.map((r) => (
            <option key={r.id} value={r.id}>
              {/* The public ID is in the label because it is what gets
                  quoted back on the phone and written on the paperwork. */}
              {(r.full_name || r.name) ?? 'Unnamed'}
              {r.public_id ? ` · ${r.public_id}` : ''}
            </option>
          ))}
        </Select>
      )}
    </div>
  );
}

/** The `{ farmerId }` / `{ cooperativeId }` shape the API expects. */
export function subjectToBody(subject) {
  if (!subject?.id) return {};
  return subject.kind === 'farmer'
    ? { farmerId: subject.id }
    : { cooperativeId: subject.id };
}
