/**
 * Moved to `core/navigation/useRouteParams`.
 *
 * It is navigation plumbing, not a farmers concern — keeping it here is why
 * the cooperatives screens never found it and shipped without reading their
 * route params at all. Re-exported so the farmers screens that already import
 * from this path keep working.
 */
export { useRouteParams } from '../../../core/navigation/useRouteParams';
