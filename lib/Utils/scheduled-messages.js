import { Boom } from '@hapi/boom';
import { randomBytes, randomUUID } from 'crypto';
import { proto } from 'protococktail';
import { getBinaryNodeChild, getBinaryNodeChildren, jidNormalizedUser } from '../WABinary/index.js';
import { aesDecryptGCM, aesEncryptGCM } from './crypto.js';
import { normalizeMessageContent } from './messages.js';
const REVEAL_KEY_BYTES = 32;
const REVEAL_IV_BYTES = 12;
/** How long pending scheduled messages / orphan keys are kept, in seconds (30 days). */
export const SCHEDULED_MESSAGE_RETENTION_SECONDS = 30 * 24 * 60 * 60;
/** Server NACK code when a chat already has as many scheduled messages as WhatsApp allows. */
export const SCHEDULED_MESSAGE_LIMIT_NACK_CODE = 419;
/**
 * The runtime proto must carry `conditionalRevealMessage` (Message field 120).
 * Fresh installs resolve a protococktail 3.x that has it; an old pinned copy does not,
 * and scheduling must fail loudly there instead of sending an unrevealable message.
 */
export const assertScheduledMessageProto = () => {
    if (!proto.Message.ConditionalRevealMessage?.ConditionalRevealMessageType) {
        throw new Boom('scheduled messages need a protococktail version with conditionalRevealMessage; update dependencies', { statusCode: 501 });
    }
};
const isViewOnceContent = (message) => {
    const inner = message?.ephemeralMessage?.message ?? message;
    const wrapped = (inner?.viewOnceMessage || inner?.viewOnceMessageV2 || inner?.viewOnceMessageV2Extension)?.message;
    return !!wrapped;
};
/**
 * Reads `<meta type="scheduled_message" st><key rkid>32 bytes</key></meta>` from a stanza.
 * The key bytes are present only on the sender's own devices.
 */
export const parseScheduledMessageMeta = (stanza) => {
    for (const meta of getBinaryNodeChildren(stanza, 'meta')) {
        if (meta.attrs.type !== 'scheduled_message') {
            continue;
        }
        const keyNode = getBinaryNodeChild(meta, 'key');
        const revealKeyId = keyNode?.attrs.rkid;
        if (!revealKeyId) {
            return undefined;
        }
        const st = Number(meta.attrs.st);
        const content = keyNode.content;
        const revealKey = content instanceof Uint8Array && content.length === REVEAL_KEY_BYTES ? new Uint8Array(content) : undefined;
        return {
            scheduledTimestamp: Number.isSafeInteger(st) && st > 0 ? st : 0,
            revealKeyId,
            ...(revealKey ? { revealKey } : {})
        };
    }
    return undefined;
};
/** Decodes the URL-safe base64 reveal key from a reveal notification. */
export const decodeScheduledMessageRevealKey = (rk) => {
    if (typeof rk !== 'string' || !rk) {
        return undefined;
    }
    const key = Buffer.from(rk.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    return key.length === REVEAL_KEY_BYTES ? new Uint8Array(key) : undefined;
};
/**
 * Decrypts a `conditionalRevealMessage` with its 32-byte reveal key:
 * AES-256-GCM, 12-byte IV, no additional data. The inner message is unwrapped
 * from `associatedChildMessage` keeping its `messageContextInfo`.
 */
export const decryptConditionalRevealMessage = (message, revealKey, outerMessageSecret) => {
    const { encIv, encPayload } = message;
    if (!encIv || !encPayload) {
        throw new Error('conditional reveal message is missing encIv or encPayload');
    }
    if (revealKey.length !== REVEAL_KEY_BYTES) {
        throw new Error(`invalid reveal key length ${revealKey.length}`);
    }
    if (encIv.length !== REVEAL_IV_BYTES) {
        throw new Error(`invalid conditional reveal IV length ${encIv.length}`);
    }
    const plaintext = aesDecryptGCM(encPayload, revealKey, encIv, new Uint8Array(0));
    let inner = proto.Message.decode(plaintext);
    const child = inner.associatedChildMessage?.message;
    if (child) {
        inner = { ...child, messageContextInfo: inner.messageContextInfo };
    }
    if (outerMessageSecret?.length && !inner.messageContextInfo?.messageSecret?.length) {
        inner = { ...inner, messageContextInfo: { ...inner.messageContextInfo, messageSecret: outerMessageSecret } };
    }
    return inner;
};
export const pendingScheduledMessageCacheKey = (revealKeyId) => `pending:${revealKeyId}`;
export const orphanRevealKeyCacheKey = (revealKeyId) => `orphan:${revealKeyId}`;
export const sentScheduledMessageCacheKey = (chatJid, messageId) => `sent:${jidNormalizedUser(chatJid)}:${messageId}`;
export const cancelledScheduledMessageCacheKey = (revealKeyId) => `cancelled:${revealKeyId}`;
/**
 * Tells why a message can't be scheduled. WhatsApp takes text, and one
 * image or video that isn't view once.
 */
export const getUnschedulableReason = (message) => {
    if (!message) {
        return 'the message is empty';
    }
    if (isViewOnceContent(message)) {
        return 'view once media cannot be scheduled';
    }
    const content = normalizeMessageContent(message);
    if (!content) {
        return 'the message is empty';
    }
    const kinds = Object.keys(content).filter(field => field !== 'messageContextInfo' &&
        content[field] !== null &&
        content[field] !== undefined);
    const [kind] = kinds;
    if (kinds.length !== 1 || !kind) {
        return 'only text, one image or one video can be scheduled';
    }
    if (kind === 'conversation') {
        return content.conversation?.trim() ? undefined : 'scheduled text cannot be empty';
    }
    if (kind === 'extendedTextMessage') {
        return content.extendedTextMessage?.text?.trim() ? undefined : 'scheduled text cannot be empty';
    }
    if (kind === 'imageMessage' || kind === 'videoMessage') {
        return undefined;
    }
    return 'only text, one image or one video can be scheduled';
};
/**
 * Encrypts a message for scheduling. Adds a `messageSecret` if it has none.
 * Returns the wrapped message to relay plus the reveal key and its ID;
 * the key itself only travels in the scheduled meta node (to the server).
 */
export const encryptScheduledMessage = (message) => {
    assertScheduledMessageProto();
    const revealKey = new Uint8Array(randomBytes(REVEAL_KEY_BYTES));
    const revealKeyId = randomUUID();
    const messageSecret = message.messageContextInfo?.messageSecret?.length
        ? message.messageContextInfo.messageSecret
        : new Uint8Array(randomBytes(32));
    const inner = { ...message, messageContextInfo: { ...message.messageContextInfo, messageSecret } };
    const encIv = new Uint8Array(randomBytes(REVEAL_IV_BYTES));
    const encPayload = new Uint8Array(aesEncryptGCM(proto.Message.encode(inner).finish(), revealKey, encIv, new Uint8Array(0)));
    const wrapped = {
        conditionalRevealMessage: {
            conditionalRevealMessageType: proto.Message.ConditionalRevealMessage.ConditionalRevealMessageType.SCHEDULED_MESSAGE,
            encIv,
            encPayload,
            revealKeyId
        },
        messageContextInfo: { messageSecret }
    };
    return { revealKey, revealKeyId, encIv, encPayload, messageSecret, wrapped };
};
/**
 * Builds the `<meta>` node that schedules (with `schedule`) or unschedules a message.
 */
export const buildScheduledMessageMetaNode = (revealKeyId, schedule) => ({
    tag: 'meta',
    attrs: schedule
        ? { type: 'scheduled_message', st: String(schedule.scheduledTimestamp) }
        : { type: 'scheduled_message' },
    content: [{ tag: 'key', attrs: { rkid: revealKeyId }, ...(schedule ? { content: schedule.revealKey } : {}) }]
});
