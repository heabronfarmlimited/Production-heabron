/**
 * The agent's message queue.
 *
 * Defaults to what is still waiting to be carried. `all` includes the
 * ones already delivered, for an agent checking what they reported.
 */
import { useState } from 'react';

import { qk } from '../../../core/api/queryClient';
import { usePaginatedList } from '../../../core/hooks/usePaginatedList';
import { messagesList } from '../api/messagesApi';
import type { PartnerMessage } from '../model/partnerMessage';

export function useMessages() {
  const [showAll, setShowAll] = useState(false);

  const list = usePaginatedList<PartnerMessage>({
    queryKey: qk.messages({ all: showAll }),
    url: messagesList.url,
    params: showAll ? { all: true } : undefined,
    select: messagesList.parse,
  });

  return { ...list, showAll, setShowAll };
}
