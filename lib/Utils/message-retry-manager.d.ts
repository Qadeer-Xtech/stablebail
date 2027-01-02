import type { proto } from 'protococktail';
import type { RecentMessageCacheOptions } from '../Types/Socket.js';
import type { ILogger } from './logger.js';
/**
 * Default number of sent messages kept in memory for retry receipts. Matches
 * whatsmeow's `recentMessagesSize` ring.
 */
export declare const DEFAULT_RECENT_MESSAGE_CACHE_SIZE = 256;
export interface RecentMessageKey {
    to: string;
    id: string;
}
export interface RecentMessage {
    message: proto.IMessage;
    timestamp: number;
    /** the original send was flagged as a group status; unwrapped addons need it to resend the flag */
    groupStatus?: boolean;
    /** scheduled meta (no reveal key) to re-attach on a retry resend */
    scheduledMeta?: {
        revealKeyId: string;
        scheduledTimestamp: number;
    };
}
export interface SessionRecreateHistory {
    [jid: string]: number;
}
export interface RetryCounter {
    /** by `id:sender` for the messages you received, so one sender never spends another's retries */
    [messageId: string]: number;
}
/** A message the phone was asked for, and where its placeholder cache entry goes. */
export interface PlaceholderRequest {
    key: {
        remoteJid?: string | null;
        remoteJidAlt?: string | null;
        fromMe?: boolean | null;
        id?: string | null;
        participant?: string | null;
        participantAlt?: string | null;
    };
    cacheKey: string;
    /** the stanza ID of the request to the phone, which its answer names back */
    requestId?: string;
}
/** Whether two keys belong to one message, or undefined when it can't be told (LID against phone number). */
export declare const isSamePlaceholderMessage: (first: PlaceholderRequest['key'], second: PlaceholderRequest['key']) => boolean | undefined;
/** Where a message has its entry in the placeholder cache: under its ID, unless another message with that ID was asked for before. */
export declare const getPlaceholderCacheKey: (cache: object | undefined, key: PlaceholderRequest['key']) => string;
/** Remembers that the phone is asked for a message, at most 64 remembered requests for one ID. */
export declare const addPlaceholderRequest: (cache: object | undefined, key: PlaceholderRequest['key']) => PlaceholderRequest;
/** Takes what was saved about a message the phone sent, matching its request ID first, then its chat and sender. */
export declare const takePlaceholder: <T extends {
    key?: PlaceholderRequest['key'];
}>(cache: {
    get: (key: string) => Promise<T | true | undefined>;
    del: (key: string) => Promise<unknown>;
} | undefined, key: PlaceholderRequest['key'], requestId?: string | null) => Promise<T | true | undefined>;
export type PendingPhoneRequest = Record<string, ReturnType<typeof setTimeout>>;
export interface RetryStatistics {
    totalRetries: number;
    successfulRetries: number;
    failedRetries: number;
    mediaRetries: number;
    sessionRecreations: number;
    phoneRequests: number;
}
export declare enum RetryReason {
    UnknownError = 0,
    SignalErrorNoSession = 1,
    SignalErrorInvalidKey = 2,
    SignalErrorInvalidKeyId = 3,
    /** MAC verification failed - most common cause of decryption failures */
    SignalErrorInvalidMessage = 4,
    SignalErrorInvalidSignature = 5,
    SignalErrorFutureMessage = 6,
    /** Explicit MAC failure - session is definitely out of sync */
    SignalErrorBadMac = 7,
    SignalErrorInvalidSession = 8,
    SignalErrorInvalidMsgKey = 9,
    BadBroadcastEphemeralSetting = 10,
    UnknownCompanionNoPrekey = 11,
    AdvFailure = 12,
    StatusRevokeDelay = 13
}
export declare class MessageRetryManager {
    private logger;
    private recentMessagesMap;
    private messageKeyIndex;
    private sessionRecreateHistory;
    private retryCounters;
    private baseKeys;
    /**
     * Chat and message IDs of messages sent as group status addons. Kept separately so retries can still
     * carry `is_group_status` after the cached payload is evicted.
     */
    private groupStatusIds;
    private pendingPhoneRequests;
    private readonly maxMsgRetryCount;
    private statistics;
    constructor(logger: ILogger, maxMsgRetryCount: number, recentMessageCache?: RecentMessageCacheOptions);
    /**
     * Add a recent message to the cache for retry handling
     */
    addRecentMessage(to: string, id: string, message: proto.IMessage, options?: {
        groupStatus?: boolean;
        scheduledMeta?: {
            revealKeyId: string;
            scheduledTimestamp: number;
        };
    }): void;
    /**
     * Drop a message from the cache, e.g. once it is revoked, so a later retry
     * receipt cannot resend its content
     */
    deleteRecentMessage(to: string, id: string): void;
    /**
     * Get a recent message from the cache
     */
    getRecentMessage(to: string, id: string): RecentMessage | undefined;
    /** True when the message was sent as a group status, even after its cache entry was removed */
    isGroupStatusMessage(to: string, id: string): boolean;
    /**
     * Check if a session should be recreated based on retry count, history, and error code.
     * MAC errors (codes 4 and 7) trigger immediate session recreation regardless of timeout.
     */
    shouldRecreateSession(jid: string, hasSession: boolean, errorCode?: RetryReason): {
        reason: string;
        recreate: boolean;
    };
    /**
     * Parse error code from retry receipt's retry node.
     * Returns undefined if no error code is present.
     */
    parseRetryErrorCode(errorAttr: string | undefined): RetryReason | undefined;
    /**
     * Check if an error code indicates a MAC failure
     */
    isMacError(errorCode: RetryReason | undefined): boolean;
    /**
     * Increment retry counter for a message
     */
    incrementRetryCount(messageId: string): number;
    /**
     * Get retry count for a message
     */
    getRetryCount(messageId: string): number;
    /** Restore a persisted retry count, without lowering the in-memory one */
    restoreRetryCount(messageId: string, retryCount: number): void;
    /**
     * Check if message has exceeded maximum retry attempts
     */
    hasExceededMaxRetries(messageId: string): boolean;
    /**
     * Atomic check-and-increment: returns `{ proceed: true, count }` if the
     * retry attempt is allowed (and the counter was incremented), or
     * `{ proceed: false, count }` if the message is already at or past the
     * retry limit. JavaScript's single-threaded execution model means the
     * read+increment happens within one sync block — no external await can
     * interleave. Prefer this over calling `hasExceededMaxRetries` followed
     * by `incrementRetryCount` separately (M12 fold).
     */
    tryIncrement(messageId: string): {
        proceed: boolean;
        count: number;
    };
    /**
     * Mark retry as successful. `keep` leaves the message in the cache for the other devices of a direct chat.
     */
    markRetrySuccess(messageId: string, destination?: string, keep?: boolean): void;
    /**
     * Mark retry as failed. The counter and any pending phone request stay until they expire.
     */
    markRetryFailed(messageId: string): void;
    /**
     * Schedule a phone request with delay
     */
    schedulePhoneRequest(messageId: string, callback: () => void, delay?: number): void;
    /**
     * Cancel pending phone request
     */
    cancelPendingPhoneRequest(messageId: string): void;
    clear(): void;
    saveBaseKey(addr: string, msgId: string, baseKey: Uint8Array): void;
    hasSameBaseKey(addr: string, msgId: string, baseKey: Uint8Array): boolean;
    deleteBaseKey(addr: string, msgId: string): void;
    private keyToString;
    private removeRecentMessage;
}
