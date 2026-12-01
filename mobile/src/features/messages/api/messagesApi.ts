/**
 * Messages a partner asked this agent to carry.
 *
 * Routes, from backend/src/routes/agent.routes.js:
 *   GET   /agent/messages                      the queue (listQuery + `all`)
 *   PATCH /agent/messages/:id/delivered        confirm it was passed on
 *
 * The list defaults to what is still waiting; `all=true` includes the
 * ones already delivered.
 */
import { api } from '../../../core/api/client';
import { endpoints } from '../../../core/api/endpoints';
import { parsePartnerMessage } from '../model/partnerMessage';

/** `PATCH /agent/messages/:id/delivered` */
export async function markDelivered(id: string, note?: string): Promise<void> {
  await api.patch<unknown>(endpoints.messageDelivered(id), note ? { note } : {});
}

/** The url + row parser `usePaginatedList` needs. */
export const messagesList = {
  url: endpoints.messages,
  parse: parsePartnerMessage,
} as const;
