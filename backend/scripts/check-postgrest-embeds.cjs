/*
 * Every PostgREST embed in the codebase, checked against a real schema cache.
 *
 * An embed is resolved from FOREIGN KEYS. Where a column has none — because
 * it points at auth.users, or is polymorphic like partner_data_grants.entity_id
 * — PostgREST rejects the whole request with PGRST200. That failure is
 * invisible in any code path that catches and logs, which is how researcher
 * notifications silently stopped working.
 */
const fs = require('fs'); const path = require('path');
const http = require('http');
const JWT = fs.readFileSync('/tmp/jwt.txt','utf8').trim();

function walk(d, out = []) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p, out); else if (p.endsWith('.js')) out.push(p);
  }
  return out;
}

const calls = [];
for (const file of walk('src')) {
  const src = fs.readFileSync(file, 'utf8');
  // .from('table') ... .select('...') on the same statement
  const re = /\.from\('([a-z_]+)'\)\s*(?:\r?\n\s*)*\.select\(\s*'([^']+)'/g;
  let m;
  while ((m = re.exec(src))) {
    const [, table, select] = m;
    if (!select.includes('(')) continue;               // no embed
    const line = src.slice(0, m.index).split('\n').length;
    calls.push({ file: file.replace('src/', ''), line, table, select });
  }
}

const get = (p) => new Promise((res) => {
  http.get({ host: '127.0.0.1', port: 3999, path: p, headers: { Authorization: `Bearer ${JWT}` } }, (r) => {
    let b = ''; r.on('data', (c) => (b += c)); r.on('end', () => res({ status: r.statusCode, body: b }));
  }).on('error', (e) => res({ status: 0, body: String(e) }));
});

(async () => {
  let bad = 0;
  const seen = new Set();
  for (const c of calls) {
    const key = c.table + '|' + c.select;
    if (seen.has(key)) continue;
    seen.add(key);
    const r = await get(`/${c.table}?select=${encodeURIComponent(c.select)}&limit=1`);
    if (r.status === 200) continue;
    let msg = r.body;
    try { const j = JSON.parse(r.body); msg = `${j.code || ''} ${j.message || ''}`.trim(); } catch {}
    // A missing COLUMN is a different (also real) problem; call out the
    // relationship failures, which are the silent ones.
    const kind = /PGRST200|relationship/i.test(msg) ? 'BROKEN EMBED' : 'other';
    if (kind === 'BROKEN EMBED') bad += 1;
    console.log(`${kind}  ${c.file}:${c.line}  ${c.table}`);
    console.log(`    select: ${c.select.slice(0, 110)}`);
    console.log(`    -> ${msg.slice(0, 150)}`);
  }
  console.log(`\n# ${seen.size} distinct embeds checked, ${bad} broken relationships`);
  process.exit(bad > 0 ? 1 : 0);
})();
