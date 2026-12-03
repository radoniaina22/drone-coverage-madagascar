import test from 'node:test';
import assert from 'node:assert/strict';
import { columnName, createXlsx, escapeXml, sanitizeSheetName, zip } from '../xlsx.mjs';

function entries(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  assert.equal(view.getUint32(end, true), 0x06054b50);
  const count = view.getUint16(end + 10, true);
  let offset = view.getUint32(end + 16, true);
  const result = new Map();
  const decoder = new TextDecoder();
  for (let i = 0; i < count; i++) {
    assert.equal(view.getUint32(offset, true), 0x02014b50);
    const size = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const local = view.getUint32(offset + 42, true);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    const dataStart = local + 30 + view.getUint16(local + 26, true);
    result.set(name, decoder.decode(bytes.subarray(dataStart, dataStart + size)));
    offset += 46 + nameLength;
  }
  return result;
}

test('column names follow spreadsheet lettering', () => {
  assert.deepEqual([0, 25, 26, 27, 701, 702].map(columnName), ['A', 'Z', 'AA', 'AB', 'ZZ', 'AAA']);
});

test('XML escaping removes control characters and escapes markup', () => {
  assert.equal(escapeXml('a<b>&"c"\u0001'), 'a&lt;b&gt;&amp;&quot;c&quot;');
});

test('sheet names are sanitized, truncated and unique', () => {
  const used = new Set();
  assert.equal(sanitizeSheetName('a/b:c', used), 'a b c');
  assert.equal(sanitizeSheetName('A B C', used), 'A B C 2');
  assert.equal(sanitizeSheetName('x'.repeat(40), used).length, 31);
});

test('zip archive contains the given files', () => {
  const files = entries(zip([{ name: 'é.txt', data: new TextEncoder().encode('bonjour') }]));
  assert.equal(files.get('é.txt'), 'bonjour');
});

test('workbook contains sheets, typed cells, header and filter', () => {
  const files = entries(createXlsx([
    { name: 'Établissements', columns: [{ header: 'Nom', width: 20 }, { header: 'Km', style: 'decimal1' }], rows: [['CSB1 <Test>', 12.34], ['CSB2', 3]] },
    { name: 'Paramètres', columns: [{ header: 'Clé' }, { header: 'Valeur' }], rows: [] }
  ]));
  for (const name of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml']) {
    assert.ok(files.has(name), name);
  }
  assert.match(files.get('xl/workbook.xml'), /<sheet name="Établissements" sheetId="1"/);
  const sheet = files.get('xl/worksheets/sheet1.xml');
  assert.match(sheet, /<c r="A1" t="inlineStr" s="1"><is><t xml:space="preserve">Nom<\/t>/);
  assert.match(sheet, /CSB1 &lt;Test&gt;/);
  assert.match(sheet, /<c r="B2" s="2"><v>12.34<\/v><\/c>/);
  assert.match(sheet, /<autoFilter ref="A1:B3"\/>/);
  assert.match(sheet, /state="frozen"/);
  assert.doesNotMatch(files.get('xl/worksheets/sheet2.xml'), /autoFilter/);
});

test('an empty workbook is rejected', () => {
  assert.throws(() => createXlsx([]));
});
