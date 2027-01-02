import { LRUCache } from 'lru-cache';
const countEntry = () => 1;
/**
 * An LRU cache of at most `maxEntries` entries that takes memory as it fills.
 * With `max`, lru-cache allocates its arrays for the whole limit in the
 * constructor; a size limit where each entry counts as 1 evicts the same
 * entries but lets the arrays grow. Read the limit back from `maxSize`;
 * its `max` is 0.
 */
export const makeBoundedLRU = (maxEntries, options) => new LRUCache({ ...options, maxSize: maxEntries, sizeCalculation: countEntry });
/**
 * A bounded cache for a socket, made with its first entry and released by
 * `clear()`, so sockets that never learn anything allocate nothing.
 */
export class OnDemandLRU {
    constructor(maxEntries, options) {
        this.maxEntries = maxEntries;
        this.options = options;
    }
    get size() {
        return this.cache?.size ?? 0;
    }
    get(key) {
        return this.cache?.get(key);
    }
    peek(key) {
        return this.cache?.peek(key);
    }
    has(key) {
        return !!this.cache?.has(key);
    }
    set(key, value) {
        this.cache ?? (this.cache = makeBoundedLRU(this.maxEntries, this.options));
        this.cache.set(key, value);
    }
    delete(key) {
        return !!this.cache?.delete(key);
    }
    clear() {
        this.cache?.clear();
        this.cache = undefined;
    }
    keys() {
        return this.cache?.keys() ?? [];
    }
}
