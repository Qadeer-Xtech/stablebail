import { proto } from 'protococktail';
import { isJidGroup, jidNormalizedUser } from '../WABinary/index.js';
import { toNumber } from './generics.js';
import { normalizeMessageContent } from './messages.js';
function parentUpdate(message, me, parent, senderTimestampMs, previous) {
    const { key } = message;
    const remoteJid = jidNormalizedUser(key.remoteJid ?? undefined);
    if (!key.id || !remoteJid || !parent?.id || !Number.isSafeInteger(senderTimestampMs) || senderTimestampMs <= 0) {
        return undefined;
    }
    const group = isJidGroup(remoteJid);
    const mine = (jid) => !!jid && [jidNormalizedUser(me.id), jidNormalizedUser(me.lid)].includes(jid);
    const actor = jidNormalizedUser(key.fromMe ? (group ? (me.lid ?? me.id) : me.id) : group ? (key.participant ?? undefined) : remoteJid);
    if (!actor) {
        return undefined;
    }
    // A peer's direct-chat key names us as the remote user. Group keys always name the group.
    const chat = jidNormalizedUser(parent.remoteJid ?? undefined);
    if (parent.remoteJid && !chat) {
        return undefined;
    }
    if (chat && ![remoteJid, jidNormalizedUser(key.remoteJidAlt)].includes(chat) && (group || key.fromMe || !mine(chat))) {
        return undefined;
    }
    const author = jidNormalizedUser(parent.participant ?? undefined);
    if (parent.participant && !author) {
        return undefined;
    }
    const fromMe = key.fromMe ? !!parent.fromMe : !parent.fromMe && (!author || mine(author));
    const participant = parent.fromMe ? actor : author || (fromMe ? jidNormalizedUser(me.lid ?? me.id) : '');
    if (group && !participant) {
        return undefined;
    }
    const target = { remoteJid, id: parent.id, fromMe, ...(group ? { participant } : {}) };
    if (previous) {
        if (previous.key.id !== target.id ||
            ![remoteJid, jidNormalizedUser(key.remoteJidAlt)].includes(previous.key.remoteJid ?? '')) {
            return undefined;
        }
        if (senderTimestampMs < previous.senderTimestampMs ||
            (senderTimestampMs === previous.senderTimestampMs && key.id <= previous.id)) {
            return undefined;
        }
    }
    return { key: target, actor, id: key.id, senderTimestampMs };
}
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
export function getKeepUpdate(message, me, previous) {
    const keep = normalizeMessageContent(message.message)?.keepInChatMessage;
    if (Number(keep?.keepType) !== proto.KeepType.KEEP_FOR_ALL && Number(keep?.keepType) !== proto.KeepType.UNDO_KEEP_FOR_ALL) {
        return undefined;
    }
    const update = parentUpdate(message, me, keep.key, toNumber(keep.timestampMs), previous);
    if (!update) {
        return undefined;
    }
    const byAuthor = !!keep.key?.fromMe ||
        (!!update.key.participant &&
            [update.actor, jidNormalizedUser(message.key.participantAlt)].includes(update.key.participant));
    if (previous?.authorVeto &&
        (!byAuthor ||
            ![
                update.actor,
                jidNormalizedUser(message.key.participantAlt),
                jidNormalizedUser(message.key.remoteJidAlt)
            ].includes(previous.actor))) {
        return undefined;
    }
    const action = Number(keep.keepType) === proto.KeepType.KEEP_FOR_ALL ? 'keep' : 'undo';
    return { ...update, action, authorVeto: action === 'undo' && byAuthor };
}
