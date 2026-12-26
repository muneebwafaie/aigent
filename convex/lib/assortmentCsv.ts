import { ConvexError, v } from 'convex/values';

export const importFields = ['product_key', 'variant_key', 'name', 'description', 'size', 'color', 'shared_price', 'price_override', 'online_total', 'intent', 'product_id', 'variant_id'] as const;
export type ImportField = typeof importFields[number];
export const mappingValidator = v.object({
  product_key: v.optional(v.number()), variant_key: v.optional(v.number()), name: v.optional(v.number()), description: v.optional(v.number()),
  size: v.optional(v.number()), color: v.optional(v.number()), shared_price: v.optional(v.number()), price_override: v.optional(v.number()),
  online_total: v.optional(v.number()), intent: v.optional(v.number()), product_id: v.optional(v.number()), variant_id: v.optional(v.number()),
});
export type ColumnMapping = Partial<Record<ImportField, number>>;

// Shared browser/server reader; server always parses and validates the original file again.
export function readAssortmentCsv(csv: string) {
  if (new TextEncoder().encode(csv).length > 128 * 1024) throw new ConvexError('Use a UTF-8 CSV of at most 128 KiB.');
  const records: { row: number; cells: string[] }[] = [];
  let cells: string[] = [], cell = '', quoted = false, closed = false, row = 1;
  const input = csv.replace(/^\uFEFF/, '');
  function finishCell() { cells.push(cell); cell = ''; closed = false; }
  function finishRecord() { finishCell(); if (cells.some(value => value.trim())) records.push({ row, cells }); cells = []; }
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"') {
        if (input[i + 1] === '"') { cell += '"'; i++; }
        else { quoted = false; closed = true; }
      } else cell += ch;
    } else if (ch === ',') finishCell();
    else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && input[i + 1] === '\n') i++;
      finishRecord(); row++;
    } else if (ch === '"' && !cell && !closed) quoted = true;
    else if (closed || ch === '"') throw new ConvexError('Malformed CSV quoting. Export comma-separated UTF-8 CSV.');
    else cell += ch;
  }
  if (quoted) throw new ConvexError('Malformed CSV quoting. Close every quoted cell.');
  if (cell || cells.length || closed) finishRecord();
  const headers = records.shift()?.cells.map(value => value.trim()) ?? [];
  if (!headers.length || headers.some(value => !value) || new Set(headers).size !== headers.length || headers.length > 40) throw new ConvexError('Use 1–40 unique, nonblank column headers.');
  if (!records.length || records.length > 100) throw new ConvexError('Include between 1 and 100 variant rows. Split larger files.');
  return { headers, records };
}

export function mappedAssortment(csv: string, mapping: ColumnMapping) {
  const { headers, records } = readAssortmentCsv(csv);
  const columns = Object.values(mapping);
  if (columns.some(index => !Number.isInteger(index) || index! < 0 || index! >= headers.length) || new Set(columns).size !== columns.length) throw new ConvexError('Map each selected column once, using a valid column.');
  if (['product_key', 'variant_key', 'name', 'size', 'color'].some(field => mapping[field as ImportField] === undefined)) throw new ConvexError('Map product key, variant key, name, size and color.');
  return records.map(({ row, cells }) => ({
    row, wrongColumns: cells.length !== headers.length,
    ...Object.fromEntries(importFields.map(field => [field, mapping[field] === undefined ? '' : (cells[mapping[field]!] ?? '').trim()])) as Record<ImportField, string>,
  }));
}

export function importPrice(value: string) {
  if (!value) return undefined;
  const price = Math.round(Number(value) * 100);
  if (!/^\d+(\.\d{1,2})?$/.test(value) || !Number.isSafeInteger(price) || price <= 0 || price > 100_000_000) throw new ConvexError('Use a positive INR price with at most two decimals, up to ₹10,00,000.');
  return price;
}
export function importTotal(value: string) {
  if (!value) return undefined;
  const quantity = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(quantity)) throw new ConvexError('Online total must be a nonnegative safe whole number.');
  return quantity;
}
