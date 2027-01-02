import type { Contact, WAMessage, WAMessageKey } from '../Types/index.js';
type ParentUpdate = {
    /** The original message, from your account's perspective. */
    key: WAMessageKey;
    /** The user who changed the message, without a device suffix. */
    actor: string;
    /** The ID of the change, used to order changes with the same timestamp. */
    id: string;
    /** When the actor made the change, in Unix milliseconds. */
    senderTimestampMs: number;
};
/** A change to whether a disappearing message stays in the chat. */
export type KeepUpdate = ParentUpdate & {
    /** Whether the actor kept the message or undid a keep. */
    action: 'keep' | 'undo';
    /** The original author undid a keep. Only the author can keep the message again. */
    authorVeto: boolean;
};
/**
 * Reads a keep or undo without changing the original message.
 * The sender of the change says who wrote that message. Compare `key` with the message you stored before you save the
 * result, or another member could make it look like the author undid a keep.
 *
 * @param message - the message carrying the change
 * @param me - your account, including its LID when available
 * @param previous - the last change for this message, to ignore older changes and respect an author's veto
 * @returns the change to apply, or `undefined` for unrelated, invalid or superseded messages
 */
export declare function getKeepUpdate(message: WAMessage, me: Pick<Contact, 'id' | 'lid'>, previous?: KeepUpdate): KeepUpdate | undefined;
export {};
