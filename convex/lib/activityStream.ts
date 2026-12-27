import { QueryStream, type IndexBounds, type IndexKey } from 'convex-helpers/server/stream';

// Each source is already ordered by its indexed event time. Alias that key for
// a chronological union, with action + native creation time/ID as stable ties.
// Bounds translate back to the native index, including equal-time actions on
// one record. No growing recent prefix is reloaded to fetch an older page.
export class ActivityStream<T extends object> extends QueryStream<T> {
  constructor(private source: QueryStream<T>, private action: string, private creationTime = false) { super(); }
  getOrder() { return this.source.getOrder(); }
  getIndexFields() { return ['at', 'action', '_creationTime', '_id']; }
  getEqualityIndexFilter() { return []; }
  async *iterWithKeys(trackBandwidth = false): AsyncGenerator<[T | null, IndexKey, number], undefined> {
    const prefix = this.source.getEqualityIndexFilter().length;
    for await (const [event, key, bytes] of this.source.iterWithKeys(trackBandwidth)) {
      const suffix = key.slice(prefix);
      const at = suffix[0], created = this.creationTime ? at : suffix[1];
      const tail = suffix.slice(this.creationTime ? 1 : 2);
      // A flattened product/variant stream has a composite native record key.
      const record = tail.length === 1 ? tail[0] : tail.map(value => { if (value === undefined) throw new Error('Activity record key unavailable.'); return value; });
      yield [event, [at, this.action, created, record], bytes];
    }
  }
  narrow(bounds: IndexBounds): ActivityStream<T> {
    const prefix = this.source.getEqualityIndexFilter();
    const translate = (key: IndexKey, inclusive: boolean, lower: boolean) => {
      if (!key.length) return { key: [], inclusive };
      if (key.length > 1 && this.action !== key[1]) {
        // At the boundary timestamp, the action tie alone decides whether ALL
        // records from this source lie before or after that boundary.
        return { key: [...prefix, key[0]], inclusive: lower ? this.action > String(key[1]) : this.action < String(key[1]) };
      }
      const tail = key.length >= 4 ? Array.isArray(key[3]) ? key[3] : [key[3]] : [];
      const base = this.creationTime ? [key[0], ...tail] : [key[0], ...(key.length >= 3 ? [key[2]] : []), ...tail];
      return { key: [...prefix, ...base], inclusive };
    };
    const lower = translate(bounds.lowerBound, bounds.lowerBoundInclusive, true), upper = translate(bounds.upperBound, bounds.upperBoundInclusive, false);
    return new ActivityStream(this.source.narrow({ lowerBound: lower.key, lowerBoundInclusive: lower.inclusive, upperBound: upper.key, upperBoundInclusive: upper.inclusive }), this.action, this.creationTime);
  }
}
