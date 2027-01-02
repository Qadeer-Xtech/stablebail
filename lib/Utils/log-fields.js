import { jidDecode } from '../WABinary/jid-utils.js';
const NO_TEXT = 'an error without a text';
const text = (value) => (typeof value === 'string' ? value : undefined);
/**
 * The part of an error that is safe to log at the default levels.
 *
 * A store, a socket or an HTTP layer can attach the command that failed, the
 * stanza it was answering or the payload it was told to save to the error it
 * throws, so only the plain describing fields are kept: name, message, code,
 * status code and stack. The stack stays, so a real failure still shows in
 * full in the bot log; everything hung off the error object does not.
 */
export const describeError = (error) => {
    try {
        const { name, message, code, stack, status, statusCode, output } = Object(error);
        const statusNumber = [output?.statusCode, statusCode, status].find((value) => typeof value === 'number');
        return {
            name: text(name),
            message: text(message) ?? (error === null || error === undefined || Object(error) === error ? NO_TEXT : String(error)),
            code: typeof code === 'number' ? code : text(code),
            statusCode: statusNumber,
            stack: text(stack)
        };
    }
    catch {
        // anything can be thrown, and describing it must not hide it behind an error of its own
        return { message: NO_TEXT };
    }
};
/**
 * How a JID is named in a default-level log line: the server it belongs to
 * and the device it names, never the user part. `123:4@s.whatsapp.net` logs
 * as `{ server: 's.whatsapp.net', device: 4 }`, a group as
 * `{ server: 'g.us', device: 0 }`. Anything that is not a JID logs no server.
 */
export const jidLogFields = (jid) => {
    const decoded = typeof jid === 'string' ? jidDecode(jid) : undefined;
    return { server: decoded?.server, device: decoded?.device ?? 0 };
};
/**
 * How a message is named in a log line: its id only. A whole message key
 * carries the chat and the participant, so it is never logged as it stands.
 * Accepts a key, or an id that is already on its own.
 */
export const messageLogFields = (key) => ({
    msgId: typeof key === 'string' ? key : key?.id
});
const ADDRESS_FIELDS = new Set([
    'jid',
    'remoteJid',
    'chatJid',
    'groupJid',
    'from',
    'participant',
    'sender',
    'author',
    'chatId',
    'contactId',
    'lid',
    'pn',
    'myPN',
    'myLID',
    'user',
    'phone',
    'number'
]);
const looksLikeJid = (value) => typeof value === 'string' && /^[^\s@]+@[a-z0-9.-]+$/i.test(value) && !!jidDecode(value)?.server;
/**
 * A caller-supplied log context, reduced to fields that are safe at the
 * default levels: plain values pass through, an address becomes its server
 * and device, a message key becomes the message id, an error is shortened
 * with `describeError`, and anything else (a node, a frame, a payload) is
 * dropped rather than dumped.
 */
export const safeLogContext = (context) => {
    const safe = {};
    if (!context || typeof context !== 'object') {
        return safe;
    }
    for (const [field, value] of Object.entries(context)) {
        if (field === 'err' || field === 'error') {
            safe[field] = describeError(value);
        }
        else if (field === 'key') {
            Object.assign(safe, messageLogFields(value));
        }
        else if (ADDRESS_FIELDS.has(field) || looksLikeJid(value)) {
            const { server, device } = jidLogFields(value);
            if (safe.server === undefined) {
                safe.server = server;
                safe.device = device;
            }
        }
        else if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) {
            safe[field] = value;
        }
        else if (Array.isArray(value)) {
            safe[`${field}Count`] = value.length;
        }
        // objects are left out: a node, attrs or a payload can carry addresses and content
    }
    return safe;
};
