/**
 * Makes the check that lets a change of an address through once, and never
 * after a newer change of an address in it. The check returns nothing for a
 * change to ignore; for others it returns a function to call once the change
 * is handled.
 */
export declare const makeAddressChangeFilter: () => (from: string, to: string, timestamp?: number, otherAddresses?: (string | undefined)[]) => (() => void) | undefined;
