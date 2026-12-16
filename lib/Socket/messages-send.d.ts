import NodeCache from '@cacheable/node-cache';
import { Boom } from '@hapi/boom';
import type { LRUCache } from 'lru-cache';
import { proto } from 'protococktail';
import type { AnyMessageContent, MessageReceiptType, MessageRelayOptions, MiscMessageGenerationOptions, SendGroupHistoryOptions, SendGroupHistoryResult, SocketConfig, WAMediaUpload, WAMessage, WAMessageKey } from '../Types/index.js';
import { type MediaDownloadOptions, MessageRetryManager } from '../Utils/index.js';
import { type BinaryNode, type JidWithDevice } from '../WABinary/index.js';
import { USyncQuery } from '../WAUSync/index.js';
export type StatusMentionDeps = {
    logger: SocketConfig['logger'];
    config: SocketConfig;
    userJid: string;
    waUploadToServer: import('../Types/index.js').WAMediaUploadFunction;
    relayMessage: (jid: string, message: proto.IMessage, options: MessageRelayOptions) => Promise<string>;
    groupMetadata: (jid: string) => Promise<import('../Types/index.js').GroupMetadata>;
    cachedGroupMetadata?: SocketConfig['cachedGroupMetadata'];
    upsertMessage: (...args: any[]) => Promise<any>;
    messageMutex: {
        mutex: <T>(code: () => Promise<T> | T) => Promise<T>;
    };
};
/**
 * Status (story) mein contacts/groups ko mention karne ka wire flow.
 * Pehle status content `status@broadcast` par relay hota hai — `statusJidList` mein
 * tamam expanded participants aur `<meta><mentioned_users>` node mein asal mention
 * JIDs. Phir har mentioned JID/group ko alag `statusMentionMessage` /
 * `groupStatusMentionMessage` (protocolMessage type 25 = STATUS_MENTION_MESSAGE)
 * relay hota hai, ~1500ms pacing ke sath. Deps inject kiye jate hain taake socket
 * factory aur unit tests dono isi implementation ko istemal kar saken.
 */
/**
 * WhatsApp's own chat-theme colour schemes (the Minimal family) for use with
 * setChatTheme / the chatTheme message content. A catalog theme is applied by
 * sending its colorSchemeId ALONE: every client resolves the scheme against
 * its own bundled theme catalog (bubble colours + the scheme's background),
 * exactly like WhatsApp's own theme picker does. These nine ids are the ones
 * corroborated by the working forks that implement this protocol (plogme,
 * gurutechlab) — no other scheme ids are publicly documented, so none are
 * invented here.
 */
export declare const CHAT_THEMES: string[];
/**
 * Parse a colour into the numeric ARGB form the current ChatSolidColorWallpaper
 * schema carries on the wire (fixed32 fields — hex strings are NOT valid there
 * any more). Accepts a number, or a hex string with optional '#' / '0x', either
 * 6 digits (alpha FF assumed) or 8 digits (AARRGGBB). Returns undefined when
 * the value cannot be parsed.
 */
export declare const parseArgbHex: (value: string | number | undefined | null) => number | undefined;
/**
 * Normalize a setChatTheme argument into a ChatThemeSetting body, mirroring
 * how WhatsApp's own clients build the setting:
 *
 * - A string is a catalog colour-scheme id and is sent AS the whole setting
 *   (`{ colorSchemeId }`) — no wallpaper branch is attached. WhatsApp's theme
 *   picker applies a theme by its scheme id alone; each receiving client
 *   resolves the scheme against its bundled catalog (for the Minimal family
 *   that is the bubble colours over a plain background). Attaching a locally
 *   invented wallpaper branch is NOT what the official flow does.
 * - A setting object is passed through untouched, provided it carries at
 *   least one real component (colorSchemeId, clearTheme, or any branch of
 *   the wallpaper oneof: defaultWallpaper / solidColor / stockImage /
 *   customImage / animatedWallpaper). Callers building a wallpaper override
 *   (e.g. a catalog stock image next to a scheme) pass the full object.
 * - Anything else is a programming error and throws — no theme is ever
 *   silently substituted.
 */
export declare const resolveChatThemeSetting: (theme: string | proto.Message.IChatThemeSetting) => proto.Message.IChatThemeSetting;
export type ChatThemeColorOptions = {
    /** ARGB hex string ('FFFF0000') or numeric ARGB for the light-mode background. */
    colorLight?: string | number;
    /** ARGB hex string ('FFFF0000') or numeric ARGB for the dark-mode background. */
    colorDark?: string | number;
    isDoodleEnabled?: boolean;
    /** Optional doodle pattern colours (same formats as colorLight). */
    doodleColorLight?: string | number;
    doodleColorDark?: string | number;
};
/**
 * Build the ChatThemeSetting body for a custom solid colour — the setting
 * behind the wallpaper picker's "Color" choice (a solid-colour chat
 * background). The current schema carries the colours as numeric fixed32
 * ARGB fields (backgroundLightArgb / backgroundDarkArgb / doodleLightArgb /
 * doodleDarkArgb); hex-string inputs are converted here.
 *
 * One colour may be given for both modes: when only the light or only the
 * dark colour is supplied, the other mode mirrors it (the convention of the
 * working implementations of this flow). When NO usable colour is supplied
 * the builder throws instead of inventing one.
 */
export declare const buildChatThemeColorSetting: (colorOptions?: ChatThemeColorOptions) => proto.Message.IChatThemeSetting;
/** Reference to an already-uploaded encrypted image, as carried by an ImageMessage. */
export type ChatWallpaperMedia = {
    directPath: string;
    mediaKey: Uint8Array;
    fileEncSha256: Uint8Array;
    fileSha256: Uint8Array;
    /** Optional brightness dimming level applied over the wallpaper. */
    dimLevel?: number;
};
/**
 * Build the ChatThemeSetting body for a custom photo wallpaper — the setting
 * behind the wallpaper picker's "Gallery" choice. The dimLevel field is
 * always carried (0 = no dimming), matching the working implementations of
 * this flow.
 */
export declare const buildChatWallpaperSetting: (media: ChatWallpaperMedia) => proto.Message.IChatThemeSetting;
export type ChatWallpaperDeps = {
    relayMessage: (jid: string, message: proto.IMessage, options: MessageRelayOptions) => Promise<string>;
};
/**
 * Set a custom photo wallpaper for a chat or group. The photo must already
 * be uploaded to WhatsApp's media servers (e.g. the media fields of an
 * existing ImageMessage); this relays the official CHAT_THEME_SETTING
 * protocol message with the customImage branch populated. Deps inject kiye
 * jate hain taake socket factory aur unit tests dono isi implementation ko
 * istemal kar saken.
 */
export declare const setChatWallpaperImpl: (deps: ChatWallpaperDeps, jid: string, media: ChatWallpaperMedia, options?: MessageRelayOptions) => Promise<string>;
export type ChatWallpaperUploadDeps = ChatWallpaperDeps & {
    /**
     * Encrypt + upload a wallpaper photo through WhatsApp's dedicated
     * chat-wallpaper media route and return the resulting media reference.
     */
    uploadWallpaperImage: (image: WAMediaUpload) => Promise<ChatWallpaperMedia>;
};
/**
 * Set a custom photo wallpaper from raw image data (buffer / URL / stream).
 * The photo is uploaded as WhatsApp chat-wallpaper media FIRST and only the
 * resulting reference is relayed: receiving clients resolve customImage
 * references through the chat-wallpaper media route (path
 * /mms/chat-wallpaper-image, HKDF info "WhatsApp Chat Wallpaper Keys"), so a
 * reference borrowed from a normal chat image — uploaded as regular image
 * media — is silently ignored by them even though the theme-change notice
 * still shows.
 */
export declare const setChatWallpaperFromImageImpl: (deps: ChatWallpaperUploadDeps, jid: string, image: WAMediaUpload, options?: MessageRelayOptions & {
    dimLevel?: number;
}) => Promise<string>;
export declare const sendStatusMentionImpl: (deps: StatusMentionDeps, jidList: string[], content: AnyMessageContent, options?: MiscMessageGenerationOptions & {
    delayMs?: number;
}) => Promise<WAMessage>;
export type PendingNewsletterAck = {
    mutation: boolean;
    result: Promise<BinaryNode | Boom>;
    finish: (ack?: BinaryNode | Boom) => void;
    cancelExpiry?: () => void;
    /** Callers currently waiting for this ACK. Retention does not end the entry while one is waiting. */
    waiters?: number;
    /** Retention ran out while someone was waiting; the last waiter to leave ends the entry. */
    expired?: boolean;
};
export declare const newsletterAckKey: (jid: string, id: string) => string;
export declare const messageAckKey: (jid: string, id: string) => string;
export declare const makeMessagesSocket: (config: SocketConfig, pendingMessageAcks?: Map<string, PendingNewsletterAck>, newsletterServerIds?: LRUCache<string, string>) => {
    userDevicesCache: import("../index.js").PossiblyExtendedCacheStore | NodeCache<JidWithDevice[]>;
    devicesMutex: {
        mutex<T>(code: () => Promise<T> | T): Promise<T>;
    };
    issuePrivacyTokens: (jids: string[], timestamp?: number) => Promise<any>;
    assertSessions: (jids: string[], force?: boolean) => Promise<boolean>;
    relayMessage: (jid: string, message: proto.IMessage, options: MessageRelayOptions) => Promise<string>;
    sendGroupHistory: (groupJid: string, receivers: string[], messages: WAMessage[], options?: SendGroupHistoryOptions) => Promise<SendGroupHistoryResult>;
    resetGroupSenderKeyMemory: (jid: string) => Promise<void>;
    sendReceipt: (jid: string, participant: string | undefined, messageIds: string[], type: MessageReceiptType, receiptClass?: "status") => Promise<void>;
    sendReceipts: (keys: WAMessageKey[], type: MessageReceiptType) => Promise<void>;
    readMessages: (keys: WAMessageKey[]) => Promise<void>;
    refreshMediaConn: (forceGet?: boolean) => Promise<import("../index.js").MediaConnInfo>;
    getMediaHost: () => string;
    /** Build a media URL using the socket's current `media_conn` host. */
    getMediaUrl: (directPath: string) => string;
    /**
     * Download a media message via the per-socket `media_conn` host. Same
     * signature as the standalone utility; pass `options.host` to
     * override the auto-injected default.
     */
    downloadMediaMessage: <Type extends "buffer" | "stream">(message: WAMessage, type: Type, options: MediaDownloadOptions, ctx?: {
        reuploadRequest: (msg: WAMessage) => Promise<WAMessage>;
        logger: import("../Utils/logger.js").ILogger;
    } | undefined) => Promise<Type extends "buffer" ? Buffer<ArrayBufferLike> : import("node:stream").Transform>;
    /**
     * Lower-level helper if you already have a `DownloadableMessage`
     * (e.g. extracted from a quoted message). Auto-injects the
     * socket's `mediaHost`.
     */
    downloadContentFromMessage: ({ mediaKey, directPath, url }: import("../index.js").DownloadableMessage, type: import("../index.js").MediaType, opts?: MediaDownloadOptions) => Promise<import("node:stream").Transform>;
    waUploadToServer: import("../index.js").WAMediaUploadFunction;
    fetchPrivacySettings: (force?: boolean) => Promise<{
        [_: string]: string;
    }>;
    sendPeerDataOperationMessage: (pdoMessage: proto.Message.IPeerDataOperationRequestMessage) => Promise<string>;
    createParticipantNodes: (recipientJids: string[], message: proto.IMessage, extraAttrs?: BinaryNode["attrs"], dsmMessage?: proto.IMessage, optional?: boolean) => Promise<{
        nodes: BinaryNode[];
        shouldIncludeDeviceIdentity: boolean;
        failures?: undefined;
    } | {
        nodes: BinaryNode[];
        shouldIncludeDeviceIdentity: boolean;
        failures: {
            jid: string;
            cause: unknown;
        }[];
    }>;
    getUSyncDevices: (jids: string[], useCache: boolean, ignoreZeroDevices: boolean) => Promise<(JidWithDevice & {
        jid: string;
    })[]>;
    messageRetryManager: MessageRetryManager | null;
    updateMemberLabel: (jid: string, memberLabel: string) => Promise<string>;
    setChatTheme: (jid: string, theme: string | proto.Message.IChatThemeSetting, options?: MessageRelayOptions) => Promise<string>;
    setChatThemeColor: (jid: string, colorOptions?: ChatThemeColorOptions, options?: MessageRelayOptions) => Promise<string>;
    setChatWallpaper: (jid: string, media: ChatWallpaperMedia, options?: MessageRelayOptions) => Promise<string>;
    uploadChatWallpaperImage: (image: WAMediaUpload) => Promise<ChatWallpaperMedia>;
    setChatWallpaperFromImage: (jid: string, image: WAMediaUpload, options?: MessageRelayOptions & {
        dimLevel?: number;
    }) => Promise<string>;
    sendStatusMention: (jidList: string[], content: AnyMessageContent, options?: MiscMessageGenerationOptions & {
        delayMs?: number;
    }) => Promise<WAMessage>;
    updateMediaMessage: (message: WAMessage) => Promise<WAMessage>;
    sendMessage: (jid: string, content: AnyMessageContent, options?: MiscMessageGenerationOptions) => Promise<WAMessage | undefined>;
    newsletterCreate: (name: string, description?: string) => Promise<import("../index.js").NewsletterMetadata>;
    newsletterUpdate: (jid: string, updates: import("../index.js").NewsletterUpdate) => Promise<unknown>;
    newsletterSubscribers: (jid: string) => Promise<{
        subscribers: number;
    }>;
    newsletterSubscribed: () => Promise<unknown>;
    newsletterFetchAllSubscribe: () => Promise<unknown>;
    newsletterMetadata: (type: "invite" | "jid", key: string) => Promise<import("../index.js").NewsletterMetadata | null>;
    newsletterFromUrl: (url: string) => Promise<import("../index.js").NewsletterMetadata | null>;
    newsletterFollow: (jid: string) => Promise<unknown>;
    newsletterUnfollow: (jid: string) => Promise<unknown>;
    newsletterMute: (jid: string) => Promise<unknown>;
    newsletterUnmute: (jid: string) => Promise<unknown>;
    newsletterUpdateName: (jid: string, name: string) => Promise<unknown>;
    newsletterUpdateDescription: (jid: string, description: string) => Promise<unknown>;
    newsletterUpdatePicture: (jid: string, content: WAMediaUpload) => Promise<unknown>;
    newsletterRemovePicture: (jid: string) => Promise<unknown>;
    newsletterReactionMode: (jid: string, mode: string) => Promise<unknown>;
    newsletterReactMessage: (jid: string, serverId: string, reaction?: string) => Promise<void>;
    newsletterFetchMessages: (typeOrJid: string, keyOrCount: string | number, count?: number | undefined, after?: number | undefined, before?: number | undefined) => Promise<any>;
    newsletterFetchUpdates: (jid: string, count?: number, after?: number, since?: number) => Promise<{
        server_id: string;
        views: number;
        reactions: {
            count: number;
            code: string;
        }[];
    }[]>;
    subscribeNewsletterUpdates: (jid: string) => Promise<{
        duration: string;
    } | null>;
    newsletterAdminCount: (jid: string) => Promise<number>;
    newsletterChangeOwner: (jid: string, newOwnerJid: string) => Promise<void>;
    newsletterDemote: (jid: string, userJid: string) => Promise<void>;
    newsletterDelete: (jid: string) => Promise<void>;
    groupMetadata: (jid: string) => Promise<import("../index.js").GroupMetadata>;
    groupCreate: (subject: string, participants: string[], options?: import("../index.js").GroupCreateOptions) => Promise<import("../index.js").GroupMetadata>;
    groupLeave: (id: string) => Promise<void>;
    groupUpdateSubject: (jid: string, subject: string) => Promise<void>;
    groupRequestParticipantsList: (jid: string) => Promise<{
        [key: string]: string;
    }[]>;
    groupRequestParticipantsUpdate: (jid: string, participants: string[], action: "approve" | "reject") => Promise<{
        status: string;
        jid: string | undefined;
    }[]>;
    groupParticipantsUpdate: (jid: string, participants: string[], action: import("../index.js").ParticipantAction) => Promise<{
        content: BinaryNode;
        phoneNumber?: string | undefined;
        status: string;
        jid: string | undefined;
    }[]>;
    groupUpdateDescription: (jid: string, description?: string) => Promise<void>;
    groupInviteCode: (jid: string) => Promise<string | undefined>;
    groupRevokeInvite: (jid: string) => Promise<string | undefined>;
    groupAcceptInvite: (code: string) => Promise<string | undefined>;
    groupRevokeInviteV4: (groupJid: string, invitedJid: string) => Promise<boolean>;
    groupAcceptInviteV4: (key: string | WAMessageKey, inviteMessage: proto.Message.IGroupInviteMessage) => Promise<any>;
    groupGetInviteInfo: (code: string) => Promise<import("../index.js").GroupMetadata>;
    groupToggleEphemeral: (jid: string, ephemeralExpiration: number) => Promise<void>;
    groupSettingUpdate: (jid: string, setting: "announcement" | "not_announcement" | "locked" | "unlocked") => Promise<void>;
    groupMemberAddMode: (jid: string, mode: "admin_add" | "all_member_add") => Promise<void>;
    groupMemberShareHistoryMode: (jid: string, mode: "admin_share" | "all_member_share") => Promise<void>;
    groupJoinApprovalMode: (jid: string, mode: "on" | "off") => Promise<void>;
    groupFetchAllParticipating: () => Promise<{
        [_: string]: import("../index.js").GroupMetadata;
    }>;
    serverProps: {
        privacyTokenOn1to1: boolean;
        profilePicPrivacyToken: boolean;
        lidTrustedTokenIssueToLid: boolean;
    };
    messageSecretStore: import("../index.js").MessageSecretStore;
    createCallLink: (type: "audio" | "video", event?: {
        startTime: number;
    }, timeoutMs?: number) => Promise<string | undefined>;
    getBotListV2: () => Promise<import("../index.js").BotListInfo[]>;
    messageMutex: import("../Utils/make-mutex.js").KeyedMutex;
    receiptMutex: import("../Utils/make-mutex.js").KeyedMutex;
    appStatePatchMutex: import("../Utils/make-mutex.js").KeyedMutex;
    notificationMutex: {
        mutex<T>(code: () => Promise<T> | T): Promise<T>;
    };
    findUserId: (pnLid: string) => Promise<{
        lid?: string;
        phoneNumber?: string;
    }>;
    upsertMessage: (msg: WAMessage, type: import("../index.js").MessageUpsertType) => Promise<void>;
    appPatch: (patchCreate: import("../index.js").WAPatchCreate) => Promise<void>;
    sendPresenceUpdate: (type: import("../index.js").WAPresence, toJid?: string) => Promise<void>;
    presenceSubscribe: (toJid: string) => Promise<void>;
    profilePictureUrl: (jid: string, type?: "preview" | "image", timeoutMs?: number) => Promise<string | undefined>;
    fetchBlocklist: () => Promise<(string | undefined)[]>;
    fetchStatus: (...jids: string[]) => Promise<import("../index.js").USyncQueryResultList[] | undefined>;
    fetchDisappearingDuration: (...jids: string[]) => Promise<import("../index.js").USyncQueryResultList[] | undefined>;
    updateProfilePicture: (jid: string, content: WAMediaUpload, dimensions?: {
        width: number;
        height: number;
    }) => Promise<void>;
    removeProfilePicture: (jid: string) => Promise<void>;
    updateProfileStatus: (status: string) => Promise<void>;
    updateProfileName: (name: string) => Promise<void>;
    updateBlockStatus: (jid: string, action: "block" | "unblock") => Promise<void>;
    updateDisableLinkPreviewsPrivacy: (isPreviewsDisabled: boolean) => Promise<void>;
    updateCallPrivacy: (value: import("../index.js").WAPrivacyCallValue) => Promise<void>;
    updateMessagesPrivacy: (value: import("../index.js").WAPrivacyMessagesValue) => Promise<void>;
    updateLastSeenPrivacy: (value: import("../index.js").WAPrivacyValue) => Promise<void>;
    updateOnlinePrivacy: (value: import("../index.js").WAPrivacyOnlineValue) => Promise<void>;
    updateProfilePicturePrivacy: (value: import("../index.js").WAPrivacyValue) => Promise<void>;
    updateStatusPrivacy: (value: import("../index.js").WAPrivacyValue) => Promise<void>;
    updateReadReceiptsPrivacy: (value: import("../index.js").WAReadReceiptsValue) => Promise<void>;
    updateGroupsAddPrivacy: (value: import("../index.js").WAPrivacyGroupAddValue) => Promise<void>;
    updateDefaultDisappearingMode: (duration: number) => Promise<void>;
    getBusinessProfile: (jid: string) => Promise<import("../index.js").WABusinessProfile | void>;
    resyncAppState: (collections: readonly ("critical_unblock_low" | "regular_high" | "regular_low" | "critical_block" | "regular")[], isInitialSync: boolean) => Promise<void>;
    chatModify: (mod: import("../index.js").ChatModification, jid: string) => Promise<void>;
    cleanDirtyBits: (type: "account_sync" | "groups", fromTimestamp?: number | string) => Promise<void>;
    addOrEditContact: (jid: string, contact: proto.SyncActionValue.IContactAction) => Promise<void>;
    removeContact: (jid: string) => Promise<void>;
    placeholderResendCache: import("../index.js").CacheStore;
    getAgents: () => Promise<import("../index.js").BusinessAgent[]>;
    getChatAssignment: (jid: string) => Promise<import("../index.js").BusinessAgent | undefined>;
    getAssignedChats: (agent: string | import("../index.js").BusinessAgent) => Promise<string[]>;
    assignChat: (jid: string, agent: string | import("../index.js").BusinessAgent) => Promise<void>;
    unassignChat: (jid: string) => Promise<void>;
    addLabel: (jid: string, labels: import("../Types/Label.js").LabelActionBody) => Promise<void>;
    addChatLabel: (jid: string, labelId: string) => Promise<void>;
    removeChatLabel: (jid: string, labelId: string) => Promise<void>;
    addMessageLabel: (jid: string, messageId: string, labelId: string) => Promise<void>;
    removeMessageLabel: (jid: string, messageId: string, labelId: string) => Promise<void>;
    star: (jid: string, messages: {
        id: string;
        fromMe?: boolean;
    }[], star: boolean) => Promise<void>;
    addOrEditQuickReply: (quickReply: import("../Types/Bussines.js").QuickReplyAction) => Promise<void>;
    removeQuickReply: (timestamp: string) => Promise<void>;
    type: "md";
    ws: import("./Client/index.js").WebSocketClient;
    ev: import("../index.js").BaileysEventEmitter<import("../index.js").BaileysEventMap> & {
        process(handler: (events: Partial<import("../index.js").BaileysEventMap>) => void | Promise<void>): () => void;
        buffer(): void;
        createBufferedFunction<A extends any[], T>(work: (...args: A) => Promise<T>): (...args: A) => Promise<T>;
        flush(): boolean;
        isBuffering(): boolean;
        destroy(): void;
    };
    authState: {
        creds: import("../index.js").AuthenticationCreds;
        keys: import("../index.js").SignalKeyStoreWithRecordTransaction;
    };
    signalRepository: import("../index.js").SignalRepositoryWithLIDStore;
    user: import("../index.js").Contact | undefined;
    generateMessageTag: () => string;
    query: (node: BinaryNode, timeoutMs?: number) => Promise<any>;
    waitForMessage: <T>(msgId: string, timeoutMs?: number | undefined) => Promise<T>;
    waitForSocketOpen: () => Promise<void>;
    sendRawMessage: (data: Uint8Array | Buffer) => Promise<void>;
    sendNode: (frame: BinaryNode) => Promise<void>;
    logout: (msg?: string) => Promise<void>;
    end: (error: Error | undefined) => Promise<void>;
    connect: () => Promise<void>;
    disconnect: (error?: Error) => Promise<void>;
    destroy: (error?: Error) => Promise<void>;
    getStatus: () => import("../index.js").SocketStatus;
    registerSocketEndHandler: (handler: (error: Error | undefined) => void | Promise<void>) => void;
    registerConnectionEndHandler: (handler: (error: Error | undefined) => void | Promise<void>) => void;
    onUnexpectedError: (err: Error | Boom, msg: string) => void;
    uploadPreKeys: (count?: number) => Promise<void>;
    uploadPreKeysToServerIfRequired: () => Promise<void>;
    digestKeyBundle: () => Promise<void>;
    rotateSignedPreKey: () => Promise<void>;
    requestPairingCode: (phoneNumber: string, customPairingCode?: string) => Promise<string>;
    updateServerTimeOffset: ({ attrs }: BinaryNode) => void;
    sendUnifiedSession: () => Promise<void>;
    wamBuffer: import("../index.js").BinaryInfo;
    waitForConnectionUpdate: (check: (update: Partial<import("../index.js").ConnectionState>) => Promise<boolean | undefined>, timeoutMs?: number) => Promise<void>;
    sendWAMBuffer: (wamBuffer: Buffer) => Promise<any>;
    executeUSyncQuery: (usyncQuery: USyncQuery) => Promise<import("../index.js").USyncQueryResult | undefined>;
    onWhatsApp: (...phoneNumber: string[]) => Promise<{
        jid: string;
        exists: boolean;
        lid?: string;
    }[] | undefined>;
    getLIDForPN: (pn: string, options?: {
        useUSync?: boolean;
    }) => Promise<string | null>;
    getPNForLID: (lid: string) => Promise<string | null>;
    fetchAccountReachoutTimelock: () => Promise<import("../index.js").ReachoutTimelockState>;
    fetchNewChatMessageCap: () => Promise<import("../index.js").NewChatMessageCapInfo>;
};
