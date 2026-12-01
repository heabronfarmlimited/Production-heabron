/**
 * Route-parameter reader.
 *
 * The files under `src/app` export each screen as the default component, and
 * expo-router renders a default export WITHOUT PROPS — the ids arrive as
 * route params. So every screen behind a `[param]` route reads them here and
 * treats its own props as an optional override, which keeps it directly
 * testable and usable as a child component.
 *
 * It lived under `features/farmers/screens` and was used only there. The
 * cooperatives screens destructured an `id` prop that nothing passed, and
 * `undefined.length` inside the query hook took the whole app down on a
 * release build. Shared navigation plumbing belongs in `core/navigation`,
 * not inside one feature where the next module will not think to look.
 *
 * `useLocalSearchParams` hands back `string | string[] | undefined` per key
 * (a repeated query key yields an array); only the first string is useful.
 */
import { useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';

export function useRouteParams(): Record<string, string | undefined> {
  const raw = useLocalSearchParams();

  return useMemo(() => {
    const out: Record<string, string | undefined> = {};
    Object.entries(raw).forEach(([key, value]) => {
      const first = Array.isArray(value) ? value[0] : value;
      if (typeof first === 'string' && first.length > 0) out[key] = first;
    });
    return out;
  }, [raw]);
}
