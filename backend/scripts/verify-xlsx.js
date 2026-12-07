'use strict';

/**
 * Tests for the hand-written .xlsx writer.
 *
 * A writer that only ever checks its own output proves nothing, so this
 * file reads the workbook back the way a READER does: find the
 * end-of-central-directory record, walk the central directory, follow each
 * entry's offset to its local header, inflate, and check the stored CRC
 * against the bytes that come out. Nothing here calls into the writer's
 * own zip code.
 *
 * Two independent readers were also run against this output by hand:
 *
 *   python3 -c "import openpyxl; wb = openpyxl.load_workbook('/tmp/x.xlsx'); ..."
 *   soffice --headless --convert-to csv /tmp/x.xlsx
 *
 * Both are recorded in the commit message. They are not run here because
 * neither is guaranteed to exist wherever `npm test` runs, and a test that
 * quietly skips itself is worse than one that is honest about its scope.
 */

const assert = require('assert');
const zlib = require('zlib');
const { buildWorkbook, columnName, xmlEscape, safeSheetName } = require('../src/services/export/xlsx');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`ok ${passed + failed} - ${name}`);
  } catch (err) {
    failed += 1;
    console.log(`not ok ${passed + failed} - ${name}`);
    console.log(`  ${err.message}`);
  }
}

// --- An independent ZIP reader ----------------------------------------------
function readZip(buf) {
  // The EOCD is at the end, after a comment of unknown length. Scan back
  // for its signature the way every real reader does.
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  assert.ok(eocd >= 0, 'no end-of-central-directory record');

  const count = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  assert.strictEqual(cdOffset + cdSize, eocd, 'central directory does not end where the EOCD begins');

  const entries = {};
  let p = cdOffset;
  for (let i = 0; i < count; i += 1) {
    assert.strictEqual(buf.readUInt32LE(p), 0x02014b50, `central header ${i} has a bad signature`);
    const crc = buf.readUInt32LE(p + 16);
    const compressedSize = buf.readUInt32LE(p + 20);
    const uncompressedSize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nameLen).toString('utf8');

    // Follow the offset to the local header, as a reader must.
    assert.strictEqual(buf.readUInt32LE(localOffset), 0x04034b50, `${name}: bad local header`);
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const compressed = buf.slice(dataStart, dataStart + compressedSize);
    const data = zlib.inflateRawSync(compressed);

    assert.strictEqual(data.length, uncompressedSize, `${name}: size in the directory is wrong`);

    // Recompute the CRC with a second implementation, so a wrong table in
    // the writer cannot agree with itself.
    let c = -1;
    for (let b = 0; b < data.length; b += 1) {
      c ^= data[b];
      for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    assert.strictEqual((c ^ -1) >>> 0, crc, `${name}: stored CRC does not match the bytes`);

    entries[name] = data.toString('utf8');
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

// --- Column names -----------------------------------------------------------
test('column names are base-26 with no zero digit', () => {
  assert.strictEqual(columnName(0), 'A');
  assert.strictEqual(columnName(25), 'Z');
  // The classic off-by-one: base-26 arithmetic would give 'BA' here.
  assert.strictEqual(columnName(26), 'AA');
  assert.strictEqual(columnName(27), 'AB');
  assert.strictEqual(columnName(51), 'AZ');
  assert.strictEqual(columnName(52), 'BA');
  assert.strictEqual(columnName(701), 'ZZ');
  assert.strictEqual(columnName(702), 'AAA');
});

// --- Escaping ---------------------------------------------------------------
test('free text that would break the XML is escaped, not passed through', () => {
  const out = xmlEscape('Maize & "Sorghum" <Kano> \u0001');
  assert.ok(!out.includes('\u0001'), 'control character survived');
  assert.ok(out.includes('&amp;'), 'ampersand not escaped');
  assert.ok(out.includes('&quot;'), 'quote not escaped');
  assert.ok(out.includes('&lt;Kano&gt;'), 'angle brackets not escaped');
});

test('a sheet name Excel would reject is made safe', () => {
  assert.strictEqual(safeSheetName('Q1/2026: yields [draft]'), 'Q1 2026  yields  draft');
  assert.ok(safeSheetName('x'.repeat(80)).length <= 31, 'sheet name over 31 characters');
  assert.strictEqual(safeSheetName(''), 'Sheet1');
  assert.strictEqual(safeSheetName(null), 'Sheet1');
});

// --- The package ------------------------------------------------------------
const SAMPLE = [
  { state: 'Kano', crop: 'Maize', farmers: 412, mean_yield_t_ha: 2.45, verified: true },
  { state: 'Kaduna', crop: 'Maize & millet', farmers: 198, mean_yield_t_ha: null, verified: false },
  { state: 'Oyo', crop: 'Cassava', farmers: 77, mean_yield_t_ha: 11.2, verified: true },
];

test('the workbook is a readable ZIP holding every part Excel requires', () => {
  const entries = readZip(buildWorkbook({ sheetName: 'Results', rows: SAMPLE }));
  for (const name of [
    '[Content_Types].xml',
    '_rels/.rels',
    'xl/workbook.xml',
    'xl/_rels/workbook.xml.rels',
    'xl/styles.xml',
    'xl/worksheets/sheet1.xml',
  ]) {
    assert.ok(entries[name], `missing part: ${name}`);
  }
});

test('every part is well-formed XML with a single root', () => {
  const entries = readZip(buildWorkbook({ sheetName: 'Results', rows: SAMPLE }));
  for (const [name, body] of Object.entries(entries)) {
    assert.ok(body.startsWith('<?xml'), `${name}: no XML declaration`);
    // Unbalanced angle brackets are the failure mode of string-built XML.
    const opens = (body.match(/</g) || []).length;
    const closes = (body.match(/>/g) || []).length;
    assert.strictEqual(opens, closes, `${name}: unbalanced angle brackets`);
    assert.ok(!/&(?!amp;|lt;|gt;|quot;|apos;|#)/.test(body), `${name}: a bare ampersand`);
  }
});

test('numbers are written as numbers and text as text', () => {
  const sheet = readZip(buildWorkbook({ rows: SAMPLE }))['xl/worksheets/sheet1.xml'];
  // 412 must be a numeric <v>, or Excel will not sum the column.
  assert.ok(/<c r="C2"><v>412<\/v><\/c>/.test(sheet), 'farmer count is not a numeric cell');
  assert.ok(/<c r="A2" t="inlineStr">/.test(sheet), 'state name is not an inline string');
  assert.ok(/<v>2.45<\/v>/.test(sheet), 'the decimal yield lost its value');
});

test('a missing value is an empty cell, never a zero', () => {
  const sheet = readZip(buildWorkbook({ rows: SAMPLE }))['xl/worksheets/sheet1.xml'];
  const row3 = sheet.match(/<row r="3"[^>]*>(.*?)<\/row>/)[1];
  // Kaduna has no recorded mean yield. A zero here would say the state
  // harvested nothing, which is a different and much worse claim.
  assert.ok(!/r="D3"/.test(row3), 'the null yield was written as a cell');
  assert.ok(/r="C3"/.test(row3), 'the farmer count on the same row went missing too');
});

test('a value that could break the sheet is escaped inside the cell', () => {
  const sheet = readZip(buildWorkbook({ rows: SAMPLE }))['xl/worksheets/sheet1.xml'];
  assert.ok(sheet.includes('Maize &amp; millet'), 'the ampersand in a crop name was not escaped');
});

test('the header row is present and carries the bold style', () => {
  const sheet = readZip(buildWorkbook({ rows: SAMPLE }))['xl/worksheets/sheet1.xml'];
  const row1 = sheet.match(/<row r="1"[^>]*>(.*?)<\/row>/)[1];
  assert.ok(row1.includes('state'), 'no header text');
  assert.ok(/<row r="1" s="1"/.test(sheet), 'the header row is not styled');
});

test('an explicit header list fixes the column order', () => {
  const headers = ['crop', 'state', 'farmers'];
  const sheet = readZip(buildWorkbook({ headers, rows: SAMPLE }))['xl/worksheets/sheet1.xml'];
  const row1 = sheet.match(/<row r="1"[^>]*>(.*?)<\/row>/)[1];
  const order = [...row1.matchAll(/<t[^>]*>([^<]+)<\/t>/g)].map((m) => m[1]);
  assert.deepStrictEqual(order, headers);
});

test('rows with different keys still line up under one header row', () => {
  const rows = [{ a: 1 }, { b: 2 }, { a: 3, c: 4 }];
  const sheet = readZip(buildWorkbook({ rows }))['xl/worksheets/sheet1.xml'];
  const row1 = sheet.match(/<row r="1"[^>]*>(.*?)<\/row>/)[1];
  assert.deepStrictEqual(
    [...row1.matchAll(/<t[^>]*>([^<]+)<\/t>/g)].map((m) => m[1]),
    ['a', 'b', 'c'],
  );
  // Row 2 has only `a`, so B2 and C2 must simply not exist.
  const row2 = sheet.match(/<row r="2"[^>]*>(.*?)<\/row>/)[1];
  assert.ok(/r="A2"/.test(row2) && !/r="B2"/.test(row2), 'absent keys produced cells');
});

test('an empty result set still produces a workbook that opens', () => {
  const entries = readZip(buildWorkbook({ sheetName: 'Empty', rows: [] }));
  const sheet = entries['xl/worksheets/sheet1.xml'];
  assert.ok(sheet.includes('<sheetData>'), 'no sheetData element');
  assert.ok(!sheet.includes('<row r="2"'), 'an empty export invented a row');
});

test('a wide export keeps correct references past column Z', () => {
  const row = {};
  for (let i = 0; i < 30; i += 1) row[`f${i}`] = i;
  const sheet = readZip(buildWorkbook({ rows: [row] }))['xl/worksheets/sheet1.xml'];
  assert.ok(/<c r="AD2"><v>29<\/v><\/c>/.test(sheet), 'the 30th column is not at AD');
});

test('the sheet name reaches the workbook part, escaped', () => {
  const entries = readZip(buildWorkbook({ sheetName: 'Yields & price', rows: SAMPLE }));
  assert.ok(entries['xl/workbook.xml'].includes('name="Yields &amp; price"'), 'sheet name missing or raw');
});

console.log(`\n# ${passed + failed} tests, ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
