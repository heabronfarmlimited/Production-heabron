/**
 * Which rows am I looking at?
 *
 * Split out of the Pagination component so it can be tested without a DOM,
 * because the bug it had was arithmetic, not markup: the page number the
 * caller asked for was used as-is, and a page past the end of a shrunken
 * result set printed a backwards range — "41–23 of 23" on page 3 of a list a
 * filter had just cut to 23 rows. It had been there since the component was
 * written and nothing caught it; a screenshot did.
 *
 * @param {object} input
 * @param {number|string} input.page      the page the caller asked for
 * @param {number|string} input.pageSize  rows per page
 * @param {number|string} input.total     rows in the whole result set
 * @returns {{page: number, totalPages: number, first: number, last: number, total: number}}
 */
export function pageRange({ page, pageSize, total }) {
  // `total.toLocaleString()` threw whenever meta was missing (an error, or
  // the first render), and a missing or zero pageSize made totalPages
  // Infinity.
  const size = Number(pageSize) > 0 ? Number(pageSize) : 20;
  const count = Number.isFinite(Number(total)) && Number(total) > 0 ? Number(total) : 0;
  const asked = Number(page) > 0 ? Math.floor(Number(page)) : 1;

  const totalPages = Math.max(1, Math.ceil(count / size));
  // The page the caller asked for and the page that exists are not always the
  // same number. The label has to show the one that exists.
  const current = Math.min(asked, totalPages);

  return {
    page: current,
    totalPages,
    total: count,
    first: count === 0 ? 0 : (current - 1) * size + 1,
    last: Math.min(current * size, count),
  };
}
