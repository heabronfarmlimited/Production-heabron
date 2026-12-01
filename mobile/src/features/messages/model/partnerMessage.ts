/**
 * A message a partner asked this agent to carry to a farmer.
 *
 * WHY THE AGENT IS IN THE MIDDLE
 *
 * A farmer has no account on Heabron, and their phone number is masked
 * from partners — an earlier endpoint returned NIN, BVN, phone and
 * address together and that was fixed. So when a supplier or an
 * aggregator needs to reach a farmer, the message lands here, with the
 * agent who holds that farmer's record, and the agent passes it on in
 * person on the next visit.
 *
 * The row carries no contact detail of any kind. If one ever appears in
 * this parser, something upstream has started sending it.
 */

export interface PartnerMessage {
  id: string;
  body: string;
  status: 'unrouted' | 'routed' | 'delivered' | 'closed';
  /** Who is asking — the organisation, not a person. */
  partnerName: string | null;
  /** The farmer or cooperative it is for. */
  subjectName: string | null;
  subjectKind: 'farmer' | 'cooperative' | null;
  subjectPublicId: string | null;
  /** ISO string; never empty — falls back to now, as the other parsers do. */
  createdAt: string;
  deliveredAt: string | null;
  deliveryNote: string | null;
}

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const orNull = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

const STATUSES = new Set(['unrouted', 'routed', 'delivered', 'closed']);

export function parsePartnerMessage(raw: unknown): PartnerMessage {
  const m = (raw ?? {}) as Record<string, unknown>;
  const subject = (m.subject ?? {}) as Record<string, unknown>;
  const partner = (m.partners ?? {}) as Record<string, unknown>;

  const createdRaw = str(m.created_at ?? m.createdAt);
  const created = createdRaw ? new Date(createdRaw) : null;
  const createdAt =
    created && !Number.isNaN(created.getTime())
      ? created.toISOString()
      : new Date().toISOString();

  const status = str(m.status);
  const kind = str(subject.kind);

  return {
    id: str(m.id),
    body: str(m.body),
    // An unknown status is treated as still waiting rather than dropped:
    // a message that vanishes from the queue because the server added a
    // label this build has not heard of is the worst of the options.
    status: (STATUSES.has(status) ? status : 'routed') as PartnerMessage['status'],
    partnerName: orNull(partner.organization_name),
    subjectName: orNull(subject.name),
    subjectKind: kind === 'farmer' || kind === 'cooperative' ? kind : null,
    subjectPublicId: orNull(subject.publicId),
    createdAt,
    deliveredAt: orNull(m.delivered_at),
    deliveryNote: orNull(m.delivery_note),
  };
}
