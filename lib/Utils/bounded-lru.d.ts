import { LRUCache } from 'lru-cache';
type BoundedLRUOptions<K extends {}, V extends {}> = Omit<LRUCache.OptionsBase<K, V, unknown>, 'max' | 'maxSize' | 'maxEntrySize' | 'sizeCalculation'>;
/**
 * An LRU cache of at most `maxEntries` entries that takes memory as it fills.
 * Read the limit back from `maxSize`; its `max` is 0.
 */
export declare const makeBoundedLRU: <K extends {}, V extends {}>(maxEntries: number, options?: BoundedLRUOptions<K, V>) => LRUCache<K, V, unknown>;
/**
 * A bounded cache for a socket, made with its first entry and released by
 * `clear()`, so sockets that never learn anything allocate nothing.
 */
export declare class OnDemandLRU<K extends {}, V extends {}> {
    private readonly maxEntries;
    private readonly options?;
    private cache;
    constructor(maxEntries: number, options?: BoundedLRUOptions<K, V> | undefined);
    get size(): number;
    get(key: K): V | undefined;
    peek(key: K): V | undefined;
    has(key: K): boolean;
    set(key: K, value: V): void;
    delete(key: K): boolean;
    clear(): void;
    keys(): Iterable<K>;
}
export {};
