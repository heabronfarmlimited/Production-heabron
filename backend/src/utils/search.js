'use strict';

/**
 * Escape the characters PostgREST treats as special inside an `ilike` pattern.
 *
 * FIXED — every search endpoint interpolated the user's term straight into
 * `` `%${search}%` ``:
 *
 *   farmers.list, cooperatives.list, partner.search,
 *   partner.browseCooperatives, partner.browseFarmers,
 *   admin.agents.listAgents, admin.partners.listPartners
 *
 * In a PostgREST filter value:
 *   `%` and `_` are SQL LIKE wildcards — searching "100%" or "_" matched
 *       every row, so the UI showed the whole table as if it were a result.
 *   `,` separates values in the query string — a name with a comma
 *       ("Okafor, Emeka") terminated the filter early and produced a
 *       malformed query, which came back as a 400 that the dashboards
 *       rendered as "no results".
 *   `\` is the escape character itself.
 *
 * This is not an injection into SQL (supabase-js parameterises the request),
 * but it is an injection into the filter grammar, and it made search
 * unreliable in exactly the cases users notice.
 */
function escapeLikePattern(term) {
  return String(term ?? '').replace(/[\\%_,]/g, (c) => `\\${c}`);
}

/** `%term%` — a contains-match pattern with the term's metacharacters escaped. */
function containsPattern(term) {
  return `%${escapeLikePattern(term)}%`;
}

/**
 * "Name or ID" — one search box that matches either.
 *
 * Every record now carries a readable public ID (CP-OY-0007,
 * FM-OY-000317-4), and the whole point of giving an agent an ID they can
 * read over the phone is that someone on the other end can type it back in.
 * A search that only looks at the name makes the ID write-only.
 *
 * Returns a PostgREST `or` expression. The term's metacharacters are already
 * escaped by `containsPattern`, including the comma that separates the two
 * branches — a name like "Okafor, Emeka" would otherwise terminate the
 * expression early and produce a 400.
 *
 * @param {string} term
 * @param {string} nameColumn  'full_name' for farmers, 'name' for cooperatives
 * @returns {string} e.g. `full_name.ilike.%ade%,public_id.ilike.%ade%`
 */
function nameOrPublicId(term, nameColumn) {
  const pattern = containsPattern(term);
  return `${nameColumn}.ilike.${pattern},public_id.ilike.${pattern}`;
}

module.exports = { escapeLikePattern, containsPattern, nameOrPublicId };
