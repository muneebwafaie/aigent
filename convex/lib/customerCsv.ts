import { ConvexError } from 'convex/values';

// A strict comma-separated reader. Parse on the server so direct callers get the same validation.
export function customerCsv(csv: string) {
  if (new TextEncoder().encode(csv).length > 128 * 1024) throw new ConvexError('Use a CSV of at most 128 KiB.');
  const records: string[][] = [];
  let record: string[] = [], cell = '', quoted = false, closed = false;
  const input = csv.replace(/^\uFEFF/, '');
  function finishCell() { record.push(cell); cell = ''; closed = false; }
  function finishRecord() { finishCell(); if (record.some(value => value.trim())) records.push(record); record = []; }
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"') {
        if (input[i + 1] === '"') { cell += '"'; i++; }
        else { quoted = false; closed = true; }
      } else cell += ch;
    } else if (ch === ',') finishCell();
    else if (ch === '\r' || ch === '\n') { if (ch === '\r' && input[i + 1] === '\n') i++; finishRecord(); }
    else if (ch === '"' && !cell && !closed) quoted = true;
    else if (closed || ch === '"') throw new ConvexError('Malformed CSV quoting. Export as comma-separated UTF-8 CSV.');
    else cell += ch;
  }
  if (quoted) throw new ConvexError('Malformed CSV quoting. Close every quoted cell.');
  if (cell || record.length || closed) finishRecord();
  const headers = records.shift()?.map(value => value.trim().toLowerCase()) ?? [];
  const allowed = ['external_id', 'name', 'phone', 'email', 'notes', 'customer_id'];
  if (!headers.includes('external_id') || !headers.includes('name') || new Set(headers).size !== headers.length || headers.some(value => !allowed.includes(value))) {
    throw new ConvexError('Use unique headers: external_id,name,phone,email,notes,customer_id. external_id and name are required.');
  }
  if (!records.length || records.length > 100) throw new ConvexError('Include between 1 and 100 customer rows. Split larger files.');
  return records.map((cells, index) => {
    const field = (key: string) => (cells[headers.indexOf(key)] ?? '').trim();
    return { row: index + 2, externalId: field('external_id'), name: field('name'), phone: field('phone'), email: field('email'), notes: field('notes'), customerId: field('customer_id'), wrongColumns: cells.length !== headers.length };
  });
}
