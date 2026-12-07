'use strict';

/**
 * A minimal .xlsx writer.
 *
 * WHY THIS EXISTS, rather than `exceljs`
 * --------------------------------------
 * The brief asks for "approved CSV/Excel and PDF summary exports". A real
 * .xlsx is a ZIP of five small XML parts, which is about a hundred lines
 * here. `exceljs` would have brought 139 packages and 23 MB into a Vercel
 * function that has a cold-start budget and no other use for any of it.
 *
 * The tests do not trust this file on its own: `verify-xlsx.js` writes a
 * workbook and reads it back with an INDEPENDENT reader (openpyxl), and
 * also converts it with LibreOffice, because a ZIP that this module is
 * happy with proves nothing about whether Excel will open it.
 *
 * Deliberate simplifications, all safe for a tabular export:
 *   - inline strings, so there is no shared-string table to keep in sync;
 *   - one sheet;
 *   - no styling beyond a bold header row;
 *   - no formulas.
 */

const zlib = require('zlib');

// --- CRC-32 -----------------------------------------------------------------
// The ZIP local header carries a CRC of the UNCOMPRESSED bytes. Computed
// here rather than pulled in, for the same reason as the rest of the file.
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ -1) >>> 0;
}

// --- XML --------------------------------------------------------------------
/*
 * Everything that reaches a cell goes through this. A farmer-free aggregate
 * still carries free text — a crop name, a state, an LGA, a column label
 * typed by an administrator — and one unescaped `&` makes the whole
 * workbook unreadable rather than merely wrong.
 *
 * The control-character strip is not cosmetic: XML 1.0 forbids most of
 * them outright, so a stray \u0001 arriving from a text column would
 * produce a file Excel refuses to open.
 */
function xmlEscape(value) {
  return String(value)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 0 -> A, 25 -> Z, 26 -> AA. Spreadsheets are base-26 with no zero digit. */
function columnName(index) {
  let n = index;
  let name = '';
  do {
    name = String.fromCharCode(65 + (n % 26)) + name;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return name;
}

/*
 * A number must be written as <v>, text as an inline string. Getting this
 * wrong is the usual cause of "Excel shows my totals left-aligned and
 * won't sum them".
 *
 * `null` and `''` become an EMPTY cell, never a zero: a farmer with no
 * recorded yield is not a farmer who harvested nothing, and that
 * distinction is the whole point of the engine's own null handling.
 */
function cell(ref, value) {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `<c r="${ref}"><v>${value}</v></c>`;
  }
  if (typeof value === 'boolean') {
    return `<c r="${ref}" t="b"><v>${value ? 1 : 0}</v></c>`;
  }
  return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
}

function sheetXml(headers, rows) {
  const lines = [];

  const headerCells = headers.map((h, i) => cell(`${columnName(i)}1`, h)).join('');
  lines.push(`<row r="1" s="1" customFormat="1">${headerCells}</row>`);

  rows.forEach((row, rowIndex) => {
    const r = rowIndex + 2;
    const cells = headers.map((h, i) => cell(`${columnName(i)}${r}`, row[h])).join('');
    lines.push(`<row r="${r}">${cells}</row>`);
  });

  // `cols` keeps the columns wide enough to read without the person having
  // to drag every boundary; the width is capped so one long free-text
  // column cannot push the rest off the screen.
  const cols = headers
    .map((h, i) => {
      const longest = rows.reduce((max, row) => {
        const v = row[h];
        return Math.max(max, v === null || v === undefined ? 0 : String(v).length);
      }, String(h).length);
      return `<col min="${i + 1}" max="${i + 1}" width="${Math.min(42, Math.max(10, longest + 2))}" customWidth="1"/>`;
    })
    .join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols>${cols}</cols>
<sheetData>${lines.join('')}</sheetData>
</worksheet>`;
}

const CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

const WORKBOOK_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

// Two cell formats: 0 is the default, 1 is the bold header row.
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border/></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
<dxfs count="0"/>
</styleSheet>`;

function workbookXml(sheetName) {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets><sheet name="${xmlEscape(sheetName)}" sheetId="1" r:id="rId1"/></sheets>
</workbook>`;
}

/*
 * Excel rejects a sheet name over 31 characters or containing any of
 * : \ / ? * [ ], so the caller's name is made safe rather than trusted.
 */
function safeSheetName(name) {
  const cleaned = String(name || 'Sheet1').replace(/[:\\/?*[\]]/g, ' ').trim();
  return (cleaned || 'Sheet1').slice(0, 31);
}

// --- ZIP --------------------------------------------------------------------
function zip(files) {
  const chunks = [];
  const central = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const raw = Buffer.from(file.data, 'utf8');
    const deflated = zlib.deflateRawSync(raw, { level: 9 });
    const crc = crc32(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); // local file header
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // flags: UTF-8 names
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(0, 10); // time
    local.writeUInt16LE(0, 12); // date
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(deflated.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28); // extra length

    chunks.push(local, nameBuf, deflated);

    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0); // central directory header
    dir.writeUInt16LE(20, 4); // version made by
    dir.writeUInt16LE(20, 6); // version needed
    dir.writeUInt16LE(0x0800, 8);
    dir.writeUInt16LE(8, 10);
    dir.writeUInt16LE(0, 12);
    dir.writeUInt16LE(0, 14);
    dir.writeUInt32LE(crc, 16);
    dir.writeUInt32LE(deflated.length, 20);
    dir.writeUInt32LE(raw.length, 24);
    dir.writeUInt16LE(nameBuf.length, 28);
    dir.writeUInt16LE(0, 30); // extra
    dir.writeUInt16LE(0, 32); // comment
    dir.writeUInt16LE(0, 34); // disk
    dir.writeUInt16LE(0, 36); // internal attrs
    dir.writeUInt32LE(0, 38); // external attrs
    dir.writeUInt32LE(offset, 42);

    central.push(dir, nameBuf);
    offset += local.length + nameBuf.length + deflated.length;
  }

  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4); // disk
  end.writeUInt16LE(0, 6); // disk with central dir
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20); // comment length

  return Buffer.concat([...chunks, centralBuf, end]);
}

/**
 * Build a one-sheet workbook.
 *
 * @param {object}   opts
 * @param {string}   opts.sheetName
 * @param {string[]} [opts.headers]  column order; derived from the rows when absent
 * @param {object[]} opts.rows
 * @returns {Buffer} the .xlsx bytes
 */
function buildWorkbook({ sheetName = 'Sheet1', headers, rows = [] } = {}) {
  const cols = headers && headers.length
    ? headers
    : [...new Set(rows.flatMap((r) => Object.keys(r || {})))];

  return zip([
    { name: '[Content_Types].xml', data: CONTENT_TYPES },
    { name: '_rels/.rels', data: ROOT_RELS },
    { name: 'xl/workbook.xml', data: workbookXml(safeSheetName(sheetName)) },
    { name: 'xl/_rels/workbook.xml.rels', data: WORKBOOK_RELS },
    { name: 'xl/styles.xml', data: STYLES },
    { name: 'xl/worksheets/sheet1.xml', data: sheetXml(cols, rows) },
  ]);
}

module.exports = { buildWorkbook, columnName, xmlEscape, crc32, safeSheetName };
