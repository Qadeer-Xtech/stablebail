import { OnDemandLRU } from './bounded-lru.js';
/**
 * Makes the check that lets a change of an address through once, and never
 * after a newer change of an address in it. The server can send a notification
 * again, and an old one must not undo what came later. It remembers only the
 * last changes of this socket.
 *
 * The check returns nothing for a change to ignore. For others it returns a
 * function to call once the change is handled: until then the same change is
 * let through again.
 */
export const makeAddressChangeFilter = () => {
    /** the time of the last change of each address; apart from `handled`, which would push them out */
    const lastChanges = new OnDemandLRU(8192);
    const handled = new OnDemandLRU(2048);
    return (from, to, timestamp = 0, otherAddresses = []) => {
        const change = `${from}>${to}@${timestamp}`;
        const addresses = [from, to, ...otherAddresses].filter(address => address !== undefined);
        if (handled.has(change) || addresses.some(address => timestamp < (lastChanges.get(address) ?? 0))) {
            return undefined;
        }
        for (const address of addresses) {
            lastChanges.set(address, timestamp);
        }
        return () => {
            handled.set(change, true);
        };
    };
};
