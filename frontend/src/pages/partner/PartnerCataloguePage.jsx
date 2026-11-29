import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';

import api from '@/lib/api';
import { PageHeader } from '@/components/ui/PageHeader';
import { DataTable, Pagination } from '@/components/ui/DataTable';
import { Card, Code, EmptyState } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Field, Input, Select, Textarea } from '@/components/ui/Input';
import { asRows, formatNaira } from '@/lib/utils';
import { statusValues } from '@/lib/statuses';

/**
 * The catalogue — what this supplier sells, and what it costs where.
 *
 * WHY A PRODUCT HAS MANY PRICES
 *
 * One price per product would be wrong within a month: Kano is not Oyo and
 * the dry season is not the wet one. So a price is a row with a state and a
 * season attached, prices are ADDED rather than edited, and the history
 * stays readable — "what were we charging in March" has an answer.
 *
 * A row with no state is the fallback everywhere, which is the common case
 * for a supplier who prices nationally.
 *
 * WHY PRODUCTS ARE RETIRED AND NOT DELETED
 *
 * Past orders name them. Deleting a product would either break those orders
 * or silently rewrite what somebody bought, so `active: false` takes it out
 * of the pickers and leaves the record intact.
 */

const PAGE_SIZE = 25;

const CATEGORIES = statusValues('supplier_product_category', [
  'seed',
  'fertiliser',
  'agrochemical',
  'equipment',
  'service',
  'other',
]);

const CATEGORY_LABELS = {
  seed: 'Seed',
  fertiliser: 'Fertiliser',
  agrochemical: 'Agrochemical',
  equipment: 'Equipment',
  service: 'Service',
  other: 'Other',
};

const EMPTY_PRODUCT = { sku: '', name: '', category: 'seed', unit: '50kg bag', description: '' };
const EMPTY_PRICE = { state: '', season: '', unitPrice: '', validFrom: '', validTo: '' };

export default function PartnerCataloguePage() {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [category, setCategory] = useState('');
  const [search, setSearch] = useState('');
  const [includeInactive, setIncludeInactive] = useState(false);
  const [adding, setAdding] = useState(false);
  const [pricing, setPricing] = useState(null); // the product being priced
  const [product, setProduct] = useState(EMPTY_PRODUCT);
  const [price, setPrice] = useState(EMPTY_PRICE);

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['partner-catalogue', category, search, includeInactive, page],
    queryFn: () =>
      api.list('/partner/catalogue', {
        params: {
          category: category || undefined,
          search: search || undefined,
          includeInactive: includeInactive || undefined,
          page,
          pageSize: PAGE_SIZE,
        },
      }),
  });

  const addProduct = useMutation({
    mutationFn: (body) => api.post('/partner/catalogue', body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['partner-catalogue'] });
      setAdding(false);
      setProduct(EMPTY_PRODUCT);
      toast.success('Product added');
    },
    onError: (e) => toast.error(e?.message || 'Could not add the product'),
  });

  const retire = useMutation({
    mutationFn: ({ id, active }) => api.patch(`/partner/catalogue/${id}`, { active }),
    onSuccess: (_d, vars) => {
      qc.invalidateQueries({ queryKey: ['partner-catalogue'] });
      toast.success(vars.active ? 'Product is back in the catalogue' : 'Product retired');
    },
    onError: (e) => toast.error(e?.message || 'Could not update the product'),
  });

  const addPrice = useMutation({
    mutationFn: ({ id, body }) => api.post(`/partner/catalogue/${id}/prices`, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['partner-catalogue'] });
      setPricing(null);
      setPrice(EMPTY_PRICE);
      toast.success('Price added');
    },
    onError: (e) => toast.error(e?.message || 'Could not add the price'),
  });

  const rows = data?.data || [];
  const meta = data?.meta;

  /** The price that applies now: a state-specific one beats the fallback. */
  const currentPrice = (p) => {
    const prices = asRows(p.supplier_prices);
    if (prices.length === 0) return null;
    const sorted = [...prices].sort(
      (a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0),
    );
    return sorted[0];
  };

  return (
    <>
      <PageHeader
        title="Catalogue"
        description="What you supply, and what it costs by state and season."
        actions={<Button onClick={() => setAdding(true)}>Add a product</Button>}
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-pressed={category === ''}
          onClick={() => { setCategory(''); setPage(1); }}
          className={`rounded-lg px-3 py-1.5 text-sm ${
            category === '' ? 'bg-forest-500 text-white' : 'bg-white text-smoke hover:bg-bone'
          }`}
        >
          All
        </button>
        {CATEGORIES.map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={category === c}
            onClick={() => { setCategory(c); setPage(1); }}
            className={`rounded-lg px-3 py-1.5 text-sm ${
              category === c ? 'bg-forest-500 text-white' : 'bg-white text-smoke hover:bg-bone'
            }`}
          >
            {CATEGORY_LABELS[c]}
          </button>
        ))}
        <Input
          className="ml-auto max-w-56"
          placeholder="Name or SKU"
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
        />
        <label className="flex items-center gap-2 text-sm text-smoke">
          <input
            type="checkbox"
            checked={includeInactive}
            onChange={(e) => { setIncludeInactive(e.target.checked); setPage(1); }}
          />
          Show retired
        </label>
      </div>

      {isError && (
        <Card padded className="mb-4 border-red-200 bg-red-50/60">
          <p className="text-sm text-red-700">
            Could not load your catalogue{error?.message ? `: ${error.message}` : ''}.
          </p>
        </Card>
      )}

      <DataTable
        loading={isLoading}
        empty={
          <EmptyState
            title="Nothing in the catalogue yet"
            description="Add what you supply so financing requests can be costed against your real prices."
          />
        }
        columns={[
          {
            key: 'name',
            label: 'Product',
            render: (r) => (
              <div className="min-w-0">
                <p className="truncate font-medium text-ink">
                  {r.name}
                  {!r.active && <span className="ml-2 text-xs text-slate-400">retired</span>}
                </p>
                {r.sku ? <Code value={r.sku} className="text-xs" /> : null}
              </div>
            ),
          },
          { key: 'category', label: 'Category', render: (r) => CATEGORY_LABELS[r.category] || r.category },
          { key: 'unit', label: 'Unit', render: (r) => r.unit || '—' },
          {
            key: 'price',
            label: 'Latest price',
            align: 'right',
            render: (r) => {
              const p = currentPrice(r);
              if (!p) return <span className="text-slate-400">Not priced</span>;
              return (
                <div>
                  <p className="font-semibold tabular">{formatNaira(p.unit_price)}</p>
                  <p className="text-xs text-smoke">
                    {p.state || 'All states'}
                    {p.season ? ` · ${p.season}` : ''}
                  </p>
                </div>
              );
            },
          },
          {
            key: 'prices',
            label: 'Prices',
            align: 'right',
            render: (r) => (r.supplier_prices?.length || 0),
          },
          {
            key: 'act',
            label: '',
            render: (r) => (
              <div className="flex justify-end gap-1">
                <Button variant="ghost" onClick={() => { setPricing(r); setPrice(EMPTY_PRICE); }}>
                  Add price
                </Button>
                <Button
                  variant="ghost"
                  onClick={() => retire.mutate({ id: r.id, active: !r.active })}
                >
                  {r.active ? 'Retire' : 'Restore'}
                </Button>
              </div>
            ),
          },
        ]}
        rows={rows}
      />
      <Pagination
        page={meta?.page || page}
        pageSize={meta?.pageSize || PAGE_SIZE}
        total={meta?.total || 0}
        onPageChange={setPage}
      />

      <Modal
        open={adding}
        onClose={() => setAdding(false)}
        title="Add a product"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setAdding(false)}>Cancel</Button>
            <Button
              loading={addProduct.isPending}
              disabled={product.name.trim().length < 2}
              onClick={() =>
                addProduct.mutate({
                  sku: product.sku || undefined,
                  name: product.name.trim(),
                  category: product.category,
                  unit: product.unit || undefined,
                  description: product.description || undefined,
                })
              }
            >
              Add product
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <Field label="Name" required>
            <Input
              value={product.name}
              onChange={(e) => setProduct((p) => ({ ...p, name: e.target.value }))}
              placeholder="Hybrid maize seed"
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="SKU" hint="Your own code, if you use one.">
              <Input value={product.sku} onChange={(e) => setProduct((p) => ({ ...p, sku: e.target.value }))} />
            </Field>
            <Field label="Category">
              <Select
                value={product.category}
                onChange={(e) => setProduct((p) => ({ ...p, category: e.target.value }))}
              >
                {CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
              </Select>
            </Field>
            <Field label="Sold by" hint="However you actually sell it.">
              <Input
                value={product.unit}
                onChange={(e) => setProduct((p) => ({ ...p, unit: e.target.value }))}
                placeholder="50kg bag"
              />
            </Field>
          </div>
          <Field label="Description">
            <Textarea
              rows={3}
              value={product.description}
              onChange={(e) => setProduct((p) => ({ ...p, description: e.target.value }))}
            />
          </Field>
        </div>
      </Modal>

      <Modal
        open={Boolean(pricing)}
        onClose={() => setPricing(null)}
        title={pricing ? `Price ${pricing.name}` : ''}
        description="Prices are added, not replaced, so past quotes stay readable."
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setPricing(null)}>Cancel</Button>
            <Button
              loading={addPrice.isPending}
              disabled={price.unitPrice === ''}
              onClick={() =>
                addPrice.mutate({
                  id: pricing.id,
                  body: {
                    state: price.state || undefined,
                    season: price.season || undefined,
                    unitPrice: Number(price.unitPrice),
                    validFrom: price.validFrom || undefined,
                    validTo: price.validTo || undefined,
                  },
                })
              }
            >
              Add price
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <Field label={`Price per ${pricing?.unit || 'unit'} (₦)`} required>
            <Input
              type="number"
              min="0"
              step="0.01"
              value={price.unitPrice}
              onChange={(e) => setPrice((p) => ({ ...p, unitPrice: e.target.value }))}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="State" hint="Leave empty to price everywhere.">
              <Input
                value={price.state}
                onChange={(e) => setPrice((p) => ({ ...p, state: e.target.value }))}
                placeholder="Oyo"
              />
            </Field>
            <Field label="Season">
              <Input
                value={price.season}
                onChange={(e) => setPrice((p) => ({ ...p, season: e.target.value }))}
                placeholder="2026 wet"
              />
            </Field>
            <Field label="Valid from">
              <Input
                type="date"
                value={price.validFrom}
                onChange={(e) => setPrice((p) => ({ ...p, validFrom: e.target.value }))}
              />
            </Field>
            <Field label="Valid to">
              <Input
                type="date"
                min={price.validFrom || undefined}
                value={price.validTo}
                onChange={(e) => setPrice((p) => ({ ...p, validTo: e.target.value }))}
              />
            </Field>
          </div>
        </div>
      </Modal>
    </>
  );
}
