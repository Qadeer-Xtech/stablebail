import { randomBytes } from 'crypto';
import { LRUCache } from 'lru-cache';
import { areJidsSameUser, isHostedLidUser, isHostedPnUser, isJidBroadcast, isJidGroup, isLidUser, isPnUser, jidDecode } from '../WABinary/index.js';
import { jidLogFields } from './log-fields.js';
/**
 * Default number of sent messages kept in memory for retry receipts. Matches
 * whatsmeow's `recentMessagesSize` ring.
 */
export const DEFAULT_RECENT_MESSAGE_CACHE_SIZE = 256;
const MESSAGE_KEY_SEPARATOR = '\u0000';
/** Timeout for session recreation - 1 hour */
const RECREATE_SESSION_TIMEOUT = 60 * 60 * 1000; // 1 hour in milliseconds
const PHONE_REQUEST_DELAY = 3000;
// Retry reason codes matching WhatsApp Web's Signal error codes.
export var RetryReason;
(function (RetryReason) {
    RetryReason[RetryReason["UnknownError"] = 0] = "UnknownError";
    RetryReason[RetryReason["SignalErrorNoSession"] = 1] = "SignalErrorNoSession";
    RetryReason[RetryReason["SignalErrorInvalidKey"] = 2] = "SignalErrorInvalidKey";
    RetryReason[RetryReason["SignalErrorInvalidKeyId"] = 3] = "SignalErrorInvalidKeyId";
    /** MAC verification failed - most common cause of decryption failures */
    RetryReason[RetryReason["SignalErrorInvalidMessage"] = 4] = "SignalErrorInvalidMessage";
    RetryReason[RetryReason["SignalErrorInvalidSignature"] = 5] = "SignalErrorInvalidSignature";
    RetryReason[RetryReason["SignalErrorFutureMessage"] = 6] = "SignalErrorFutureMessage";
    /** Explicit MAC failure - session is definitely out of sync */
    RetryReason[RetryReason["SignalErrorBadMac"] = 7] = "SignalErrorBadMac";
    RetryReason[RetryReason["SignalErrorInvalidSession"] = 8] = "SignalErrorInvalidSession";
    RetryReason[RetryReason["SignalErrorInvalidMsgKey"] = 9] = "SignalErrorInvalidMsgKey";
    RetryReason[RetryReason["BadBroadcastEphemeralSetting"] = 10] = "BadBroadcastEphemeralSetting";
    RetryReason[RetryReason["UnknownCompanionNoPrekey"] = 11] = "UnknownCompanionNoPrekey";
    RetryReason[RetryReason["AdvFailure"] = 12] = "AdvFailure";
    RetryReason[RetryReason["StatusRevokeDelay"] = 13] = "StatusRevokeDelay";
})(RetryReason || (RetryReason = {}));
/** Error codes that indicate a MAC failure and require immediate session recreation */
const MAC_ERROR_CODES = new Set([RetryReason.SignalErrorInvalidMessage, RetryReason.SignalErrorBadMac]);
/**
 * Placeholder resend requests, kept by the cache they were asked through, so two
 * messages that share an ID (different chats, or different senders in one group)
 * never take each other's entry. The first request for an ID keeps the plain ID
 * as its cache key, so entries written before this (or by another socket sharing
 * the cache) still line up; a later, different message with that ID gets a
 * distinct key of its own.
 */
const PLACEHOLDER_OWN_KEY = randomBytes(8).toString('hex');
const placeholderRequestsByCache = new WeakMap();
const addressKind = (jid) => isLidUser(jid) || isHostedLidUser(jid) ? 'lid' : isPnUser(jid) || isHostedPnUser(jid) ? 'pn' : jidDecode(jid)?.server;
/** undefined when it can't be told, as one side has only the LID and the other only the phone number */
const isSameAddress = (first, second) => {
    let isSame;
    for (const a of first) {
        for (const b of second) {
            if (!a || !b) {
                continue;
            }
            if (addressKind(a) !== addressKind(b)) {
                // only a LID against a phone number can't be told apart;
                // anything else (group against newsletter, person against
                // group) is a different address for certain
                const kinds = [addressKind(a), addressKind(b)];
                if (!(kinds.includes('lid') && kinds.includes('pn'))) {
                    isSame = false;
                }
                continue;
            }
            // a person is the same on every device; anything else (a group, a
            // newsletter, a broadcast) is only the same as its whole address
            const kind = addressKind(a);
            if (kind === 'lid' || kind === 'pn' ? areJidsSameUser(a, b) : a === b) {
                return true;
            }
            isSame = false;
        }
    }
    return isSame;
};
/** Whether two keys belong to one message, or undefined when it can't be told. */
export const isSamePlaceholderMessage = (first, second) => {
    if (!first?.id || first.id !== second?.id) {
        return false;
    }
    if (!first.fromMe !== !second.fromMe) {
        return false;
    }
    const isSameChat = isSameAddress([first.remoteJid, first.remoteJidAlt], [second.remoteJid, second.remoteJidAlt]);
    const hasAuthor = isJidGroup(first.remoteJid) || isJidBroadcast(first.remoteJid);
    if (!isSameChat || !hasAuthor || first.fromMe) {
        return isSameChat;
    }
    return isSameAddress([first.participant, first.participantAlt], [second.participant, second.participantAlt]);
};
/**
 * Where a message has its entry in the placeholder cache: under its ID, unless
 * the phone was asked for another message with that ID before.
 */
export const getPlaceholderCacheKey = (cache, key) => {
    const requests = cache ? placeholderRequestsByCache.get(cache)?.get(key.id) : undefined;
    if (!requests) {
        return key.id;
    }
    const request = requests.find(request => isSamePlaceholderMessage(request.key, key));
    return request?.cacheKey ?? `${key.id}:${key.remoteJid}:${key.fromMe ? 'me' : key.participant || ''}:${PLACEHOLDER_OWN_KEY}`;
};
/** Remembers that the phone is asked for a message. `cacheKey` is where its cache entry goes. */
export const addPlaceholderRequest = (cache, key) => {
    const cacheKey = getPlaceholderCacheKey(cache, key);
    if (!cache) {
        return { key, cacheKey };
    }
    let byId = placeholderRequestsByCache.get(cache);
    if (!byId) {
        byId = new LRUCache({ max: 4096 });
        placeholderRequestsByCache.set(cache, byId);
    }
    const requests = byId.get(key.id) ?? [];
    let request = requests.find(request => request.cacheKey === cacheKey);
    if (!request) {
        request = { key, cacheKey };
        // at most 64 remembered requests for one ID, oldest dropped first
        byId.set(key.id, [...requests, request].slice(-64));
    }
    else {
        // a later sighting can carry the alternate address the first one lacked
        request.key = {
            ...request.key,
            remoteJidAlt: request.key.remoteJidAlt || key.remoteJidAlt,
            participantAlt: request.key.participantAlt || key.participantAlt
        };
    }
    return request;
};
/**
 * Takes what was saved about a message the phone sent, and leaves the entry of
 * another one with the same ID. The answer's request ID is matched first, as it
 * names the message even when its addresses can't be compared (LID against
 * phone number); the chat and sender are matched after that.
 */
export const takePlaceholder = async (cache, key, requestId) => {
    if (!cache || !key?.id) {
        return undefined;
    }
    const requests = placeholderRequestsByCache.get(cache)?.get(key.id) ?? [];
    const request = requests.find(request => requestId && request.requestId === requestId) ??
        requests.find(request => isSamePlaceholderMessage(request.key, key));
    const cacheKey = request?.cacheKey ?? key.id;
    const saved = await cache.get(cacheKey);
    // the entry can be older than the requests, e.g. from before a restart, so its own key comes first
    const savedKey = (saved && saved !== true && saved.key) || (request ?? requests[0])?.key;
    const isSame = savedKey && isSamePlaceholderMessage(savedKey, key);
    if (isSame === false || (!request && !isSame && requests.length > 1)) {
        return undefined;
    }
    await cache.del(cacheKey);
    return saved;
};
/** A retry counter / phone request key (`id:sender`) named for a log line: the message, server and device, never the sender. */
const retryKeyLogFields = (key) => {
    const separator = typeof key === 'string' ? key.indexOf(':') : -1;
    const sender = separator > -1 ? key.slice(separator + 1) : '';
    return sender.includes('@') ? { msgId: key.slice(0, separator), ...jidLogFields(sender) } : { msgId: key };
};

export class MessageRetryManager {
    constructor(logger, maxMsgRetryCount, recentMessageCache = {}) {
        this.logger = logger;
        this.messageKeyIndex = new Map();
        this.sessionRecreateHistory = new LRUCache({
            // M12: bound the cache. Without a max, a server that targets us with a
            // stream of unique-jid identity changes could grow this map without
            // bound. 10k entries × ~32 bytes per jid + timestamp = ~320 KB ceiling.
            max: 10000,
            ttl: RECREATE_SESSION_TIMEOUT * 2,
            ttlAutopurge: true
        });
        this.retryCounters = new LRUCache({
            // M12: bound the cache (see sessionRecreateHistory above).
            max: 10000,
            ttl: 15 * 60 * 1000,
            ttlAutopurge: true,
            updateAgeOnGet: true
        }); // 15 minutes TTL
        this.baseKeys = new LRUCache({
            max: 1024,
            ttl: 15 * 60 * 1000,
            ttlAutopurge: true
        });
        /**
         * Chat and message IDs of messages sent as group status addons. Kept separately so retries can still
         * carry `is_group_status` after the cached payload is evicted.
         */
        this.groupStatusIds = new LRUCache({
            max: 1024,
            ttl: 15 * 60 * 1000,
            ttlAutopurge: true
        });
        this.pendingPhoneRequests = {};
        this.maxMsgRetryCount = 5;
        this.statistics = {
            totalRetries: 0,
            successfulRetries: 0,
            failedRetries: 0,
            mediaRetries: 0,
            sessionRecreations: 0,
            phoneRequests: 0
        };
        this.maxMsgRetryCount = maxMsgRetryCount;
        let max = DEFAULT_RECENT_MESSAGE_CACHE_SIZE;
        const { maxMessages, ttlMs } = recentMessageCache;
        if (maxMessages !== undefined) {
            if (Number.isFinite(maxMessages) && maxMessages >= 1) {
                max = Math.floor(maxMessages);
            }
            else {
                logger.warn({ maxMessages }, 'invalid recentMessageCache.maxMessages, using the default');
            }
        }
        const ttl = ttlMs !== undefined && Number.isFinite(ttlMs) && ttlMs > 0 ? Math.ceil(ttlMs) : undefined;
        this.recentMessagesMap = new LRUCache({
            max,
            ...(ttl ? { ttl, ttlAutopurge: true } : {}),
            dispose: (_value, key) => {
                const separatorIndex = key.lastIndexOf(MESSAGE_KEY_SEPARATOR);
                if (separatorIndex > -1) {
                    const messageId = key.slice(separatorIndex + MESSAGE_KEY_SEPARATOR.length);
                    // another chat can hold a newer message with this ID; only drop the index entry that points here
                    if (this.messageKeyIndex.get(messageId) === key) {
                        this.messageKeyIndex.delete(messageId);
                    }
                }
            }
        });
    }
    /**
     * Add a recent message to the cache for retry handling
     */
    addRecentMessage(to, id, message, options) {
        const key = { to, id };
        const keyStr = this.keyToString(key);
        // Add new message
        this.recentMessagesMap.set(keyStr, {
            message,
            timestamp: Date.now(),
            ...(options?.groupStatus ? { groupStatus: true } : {}),
            // scheduled meta without the reveal key: a retry resend must re-attach
            // <meta type="scheduled_message" st><key rkid/></meta> or the copy is unrevealable
            ...(options?.scheduledMeta ? { scheduledMeta: options.scheduledMeta } : {})
        });
        this.messageKeyIndex.set(id, keyStr);
        if (options?.groupStatus) {
            this.groupStatusIds.set(keyStr, true);
        }
        this.logger.debug({ msgId: id, ...(isJidGroup(to) ? { group: true } : {}) }, 'added message to retry cache');
    }
    /**
     * Drop a message from the cache, e.g. once it is revoked, so a later retry
     * receipt cannot resend its content
     */
    deleteRecentMessage(to, id) {
        const keyStr = this.keyToString({ to, id });
        this.recentMessagesMap.delete(keyStr);
        if (this.messageKeyIndex.get(id) === keyStr)
            this.messageKeyIndex.delete(id);
    }
    /**
     * Get a recent message from the cache
     */
    getRecentMessage(to, id) {
        const key = { to, id };
        const keyStr = this.keyToString(key);
        return this.recentMessagesMap.get(keyStr);
    }
    /** True when the message was sent as a group status, even after its cache entry was removed */
    isGroupStatusMessage(to, id) {
        return this.groupStatusIds.has(this.keyToString({ to, id }));
    }
    /**
     * Check if a session should be recreated based on retry count, history, and error code.
     * MAC errors (codes 4 and 7) trigger immediate session recreation regardless of timeout.
     */
    shouldRecreateSession(jid, hasSession, errorCode) {
        // If we don't have a session, always recreate
        if (!hasSession) {
            this.sessionRecreateHistory.set(jid, Date.now());
            this.statistics.sessionRecreations++;
            return {
                reason: "we don't have a Signal session with them",
                recreate: true
            };
        }
        // IMMEDIATE recreation for MAC errors - session is definitely out of sync
        if (errorCode !== undefined && MAC_ERROR_CODES.has(errorCode)) {
            this.sessionRecreateHistory.set(jid, Date.now());
            this.statistics.sessionRecreations++;
            this.logger.warn({ ...jidLogFields(jid), errorCode: RetryReason[errorCode] }, 'MAC error detected, forcing immediate session recreation');
            return {
                reason: `MAC error (code ${errorCode}: ${RetryReason[errorCode]}), immediate session recreation`,
                recreate: true
            };
        }
        const now = Date.now();
        const prevTime = this.sessionRecreateHistory.get(jid);
        // If no previous recreation or it's been more than an hour
        if (!prevTime || now - prevTime > RECREATE_SESSION_TIMEOUT) {
            this.sessionRecreateHistory.set(jid, now);
            this.statistics.sessionRecreations++;
            return {
                reason: 'retry count > 1 and over an hour since last recreation',
                recreate: true
            };
        }
        return { reason: '', recreate: false };
    }
    /**
     * Parse error code from retry receipt's retry node.
     * Returns undefined if no error code is present.
     */
    parseRetryErrorCode(errorAttr) {
        if (errorAttr === undefined || errorAttr === '') {
            return undefined;
        }
        const code = parseInt(errorAttr, 10);
        if (Number.isNaN(code)) {
            return undefined;
        }
        // Validate it's a known RetryReason
        if (code >= RetryReason.UnknownError && code <= RetryReason.StatusRevokeDelay) {
            return code;
        }
        return RetryReason.UnknownError;
    }
    /**
     * Check if an error code indicates a MAC failure
     */
    isMacError(errorCode) {
        return errorCode !== undefined && MAC_ERROR_CODES.has(errorCode);
    }
    /**
     * Increment retry counter for a message
     */
    incrementRetryCount(messageId) {
        this.retryCounters.set(messageId, (this.retryCounters.get(messageId) || 0) + 1);
        this.statistics.totalRetries++;
        return this.retryCounters.get(messageId);
    }
    /**
     * Get retry count for a message
     */
    getRetryCount(messageId) {
        return this.retryCounters.get(messageId) || 0;
    }
    /** Restore a persisted retry count, without lowering the in-memory one */
    restoreRetryCount(messageId, retryCount) {
        if (retryCount > this.getRetryCount(messageId)) {
            this.retryCounters.set(messageId, retryCount);
        }
    }
    /**
     * Check if message has exceeded maximum retry attempts
     */
    hasExceededMaxRetries(messageId) {
        return this.getRetryCount(messageId) >= this.maxMsgRetryCount;
    }
    /**
     * Atomic check-and-increment: returns `{ proceed: true, count }` if the
     * retry attempt is allowed (and the counter was incremented), or
     * `{ proceed: false, count }` if the message is already at or past the
     * retry limit. JavaScript's single-threaded execution model means the
     * read+increment happens within one sync block — no external await can
     * interleave. Prefer this over calling `hasExceededMaxRetries` followed
     * by `incrementRetryCount` separately (M12 fold).
     */
    tryIncrement(messageId) {
        const current = this.getRetryCount(messageId);
        if (current >= this.maxMsgRetryCount) {
            return { proceed: false, count: current };
        }
        const next = current + 1;
        this.retryCounters.set(messageId, next);
        this.statistics.totalRetries++;
        return { proceed: true, count: next };
    }
    /**
     * Mark retry as successful. `keep` leaves the message in the cache for the
     * other devices of a direct chat, which can still ask for it on their own.
     * Counters and phone requests are keyed `id:sender`, so a bare ID here
     * (a message we sent) clears neither a received message's counter nor its
     * pending phone request when the two share an ID.
     */
    markRetrySuccess(messageId, destination, keep = false) {
        this.statistics.successfulRetries++;
        // Clean up retry counter for successful message
        this.retryCounters.delete(messageId);
        this.cancelPendingPhoneRequest(messageId);
        // Other devices in a group can request the same message independently.
        if (destination === undefined)
            this.removeRecentMessage(messageId);
        else if (!keep && !isJidGroup(destination))
            this.deleteRecentMessage(destination, messageId);
    }
    /**
     * Mark retry as failed. The counter stays until it expires, so that another
     * delivery of the same message does not start over. A pending phone request
     * stays too: the phone can still have a message its sender no longer resends.
     * Keyed `id:sender`, this also leaves a sent message with the same ID in
     * the retry cache, as the bare-ID index has no such key.
     */
    markRetryFailed(messageId) {
        this.statistics.failedRetries++;
        this.removeRecentMessage(messageId);
    }
    /**
     * Schedule a phone request with delay
     */
    schedulePhoneRequest(messageId, callback, delay = PHONE_REQUEST_DELAY) {
        // Cancel any existing request for this message
        this.cancelPendingPhoneRequest(messageId);
        this.pendingPhoneRequests[messageId] = setTimeout(() => {
            delete this.pendingPhoneRequests[messageId];
            this.statistics.phoneRequests++;
            callback();
        }, delay);
        this.logger.debug({ ...retryKeyLogFields(messageId), delayMs: delay }, 'scheduled phone request for message');
    }
    /**
     * Cancel pending phone request
     */
    cancelPendingPhoneRequest(messageId) {
        const timeout = this.pendingPhoneRequests[messageId];
        if (timeout) {
            clearTimeout(timeout);
            delete this.pendingPhoneRequests[messageId];
            this.logger.debug(retryKeyLogFields(messageId), 'cancelled pending phone request for message');
        }
    }
    clear() {
        this.recentMessagesMap.clear();
        this.messageKeyIndex.clear();
        this.sessionRecreateHistory.clear();
        this.retryCounters.clear();
        this.baseKeys.clear();
        this.groupStatusIds.clear();
        for (const messageId of Object.keys(this.pendingPhoneRequests)) {
            this.cancelPendingPhoneRequest(messageId);
        }
        this.statistics = {
            totalRetries: 0,
            successfulRetries: 0,
            failedRetries: 0,
            mediaRetries: 0,
            sessionRecreations: 0,
            phoneRequests: 0
        };
    }
    saveBaseKey(addr, msgId, baseKey) {
        this.baseKeys.set(`${addr}:${msgId}`, baseKey);
    }
    hasSameBaseKey(addr, msgId, baseKey) {
        const stored = this.baseKeys.get(`${addr}:${msgId}`);
        if (stored?.length !== baseKey.length) {
            return false;
        }
        for (let i = 0; i < stored.length; i++) {
            if (stored[i] !== baseKey[i])
                return false;
        }
        return true;
    }
    deleteBaseKey(addr, msgId) {
        this.baseKeys.delete(`${addr}:${msgId}`);
    }
    keyToString(key) {
        return `${key.to}${MESSAGE_KEY_SEPARATOR}${key.id}`;
    }
    removeRecentMessage(messageId) {
        const keyStr = this.messageKeyIndex.get(messageId);
        if (!keyStr) {
            return;
        }
        this.recentMessagesMap.delete(keyStr);
        this.messageKeyIndex.delete(messageId);
    }
}
