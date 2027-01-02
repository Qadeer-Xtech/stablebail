import { proto } from 'protococktail';
import type { BinaryNode } from '../WABinary/index.js';
import type { WAMessageKey } from '../Types/index.js';
/** How long pending scheduled messages / orphan keys are kept, in seconds (30 days). */
export declare const SCHEDULED_MESSAGE_RETENTION_SECONDS: number;
/** Server NACK code when a chat already has as many scheduled messages as WhatsApp allows. */
export declare const SCHEDULED_MESSAGE_LIMIT_NACK_CODE = 419;
/** Throws Boom 501 when the runtime proto has no `conditionalRevealMessage`. */
export declare const assertScheduledMessageProto: () => void;
export type ScheduledMessageMeta = {
    scheduledTimestamp: number;
    revealKeyId: string;
    /** Only present on the sender's own devices. */
    revealKey?: Uint8Array;
};
/** Reads `<meta type="scheduled_message" st><key rkid>32 bytes</key></meta>` from a stanza. */
export declare const parseScheduledMessageMeta: (stanza: BinaryNode) => ScheduledMessageMeta | undefined;
/** Decodes the URL-safe base64 reveal key from a reveal notification. */
export declare const decodeScheduledMessageRevealKey: (rk: string) => Uint8Array | undefined;
/** Decrypts a `conditionalRevealMessage` with its 32-byte reveal key (AES-256-GCM, no AAD). */
export declare const decryptConditionalRevealMessage: (message: proto.Message.IConditionalRevealMessage, revealKey: Uint8Array, outerMessageSecret?: Uint8Array | null) => proto.IMessage;
export declare const pendingScheduledMessageCacheKey: (revealKeyId: string) => string;
export declare const orphanRevealKeyCacheKey: (revealKeyId: string) => string;
export declare const sentScheduledMessageCacheKey: (chatJid: string, messageId: string) => string;
export declare const cancelledScheduledMessageCacheKey: (revealKeyId: string) => string;
/** Tells why a message can't be scheduled, or `undefined` if it can. */
export declare const getUnschedulableReason: (message: proto.IMessage) => string | undefined;
export declare const encryptScheduledMessage: (message: proto.IMessage) => {
    revealKey: Uint8Array;
    revealKeyId: string;
    encIv: Uint8Array;
    encPayload: Uint8Array;
    messageSecret: Uint8Array;
    wrapped: proto.IMessage;
};
/** Builds the `<meta>` node that schedules (with `schedule`) or unschedules a message. */
export declare const buildScheduledMessageMetaNode: (revealKeyId: string, schedule?: {
    scheduledTimestamp: number;
    revealKey: Uint8Array;
}) => BinaryNode;
/** A scheduled message whose reveal key has not arrived yet, kept in `scheduledMessageCache`. */
export type PendingScheduledMessage = {
    key: WAMessageKey;
    pushName?: string;
    verifiedBizName?: string;
    /** base64 */
    encPayload: string;
    /** base64 */
    encIv: string;
    /** base64 */
    outerMessageSecret?: string;
    /** base64; only for messages you scheduled yourself */
    revealKey?: string;
    scheduledTimestamp: number;
};
