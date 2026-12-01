/**
 * Confirming a message reached the farmer.
 *
 * Not optimistic. Every other mutation in this app patches the cache
 * first and rolls back on failure, which is right for a read flag — if
 * it fails, nothing was lost. This one is a claim that an agent spoke to
 * a farmer, and a partner reads it as the answer to a question they
 * asked. Showing "delivered" before the server has it, and quietly
 * un-showing it a second later on a flaky field connection, would leave
 * the agent believing they had reported something they had not.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';

import { AppError } from '../../../core/api/AppError';
import { showError, showSuccess } from '../../../core/utils/toast';
import { markDelivered } from '../api/messagesApi';

export function useMarkDelivered() {
  const qc = useQueryClient();

  const mutation = useMutation({
    mutationFn: ({ id, note }: { id: string; note?: string }) => markDelivered(id, note),
    onSuccess: () => {
      showSuccess('Marked as delivered');
      void qc.invalidateQueries({ queryKey: ['messages'] });
      // The badge counts this notification too.
      void qc.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (error) => {
      showError(error instanceof AppError ? error.message : 'Could not mark it delivered');
    },
  });

  return {
    markAsDelivered: (id: string, note?: string) => mutation.mutate({ id, note }),
    isPending: mutation.isPending,
  };
}
