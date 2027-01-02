import { proto } from 'protococktail';
import type { Readable } from 'stream';
import type { URL } from 'url';
import type { MediaType } from '../Defaults/index.js';
import type { BinaryNode } from '../WABinary/index.js';
import type { GroupMetadata } from './GroupMetadata.js';
import type { InteractiveMessageOptions, ListOptions, NativeFlowResponseOptions, ReplyButtonsOptions, TemplateOptions } from './Interactive.js';
import type { WAMessageAssociationType } from './MessageAssociation.js';
import type { CacheStore } from './Socket.js';
export { proto as WAProto };
export type { WAMessageAssociationType } from './MessageAssociation.js';
/**
 * `Message.PollAddOptionMessage` (Message field 121 in WhatsApp Web): an option added to a
 * poll after it was created. protococktail does not ship it yet, so Baileys codes it by hand
 * where it reads one (group history bundles).
 */
export type PollAddOptionMessage = {
    pollCreationMessageKey?: proto.IMessageKey;
    addOption?: {
        optionName?: string;
        optionHash?: string;
        optionDatetime?: number;
    };
    metadata?: {
        pollNameHash?: Uint8Array;
        lastEditStanzaId?: string;
    };
};
export type WAMessage = proto.IWebMessageInfo & {
    key: WAMessageKey;
    /** A publication audience, never inferred from a quoted status or mention. */
    statusKind?: 'personal' | 'group' | 'channel';
    messageStubParameters?: any;
    category?: string;
    retryCount?: number;
    /**
     * Set when the message is a group status post, or an addon (reaction, revoke) the server
     * flagged as belonging to a group status. `key.remoteJid` is the group and `key.participant`
     * the author. Not part of the protobuf, so stores that serialise `WebMessageInfo` drop it;
     * `isGroupStatusMessage` also checks the `groupStatusMessageV2` wrapper.
     */
    isGroupStatus?: boolean;
    /** the added poll option of a poll add-option message imported from a group history bundle */
    pollAddOption?: PollAddOptionMessage;
};
export type WAMessageContent = proto.IMessage;
export type WAContactMessage = proto.Message.IContactMessage;
export type WAContactsArrayMessage = proto.Message.IContactsArrayMessage;
export type WAMessageKey = proto.IMessageKey & {
    remoteJidAlt?: string;
    remoteJidUsername?: string;
    participantAlt?: string;
    participantUsername?: string;
    server_id?: string;
    addressingMode?: string;
    isViewOnce?: boolean;
};
export type WATextMessage = proto.Message.IExtendedTextMessage;
export type WAContextInfo = proto.IContextInfo;
export type WALocationMessage = proto.Message.ILocationMessage;
export type WAGenericMediaMessage = proto.Message.IVideoMessage | proto.Message.IImageMessage | proto.Message.IAudioMessage | proto.Message.IDocumentMessage | proto.Message.IStickerMessage;
export declare const WAMessageStubType: typeof proto.WebMessageInfo.StubType;
export declare const WAMessageStatus: typeof proto.WebMessageInfo.Status;
import type { ILogger } from '../Utils/logger.js';
export type WAMediaPayloadURL = {
    url: URL | string;
};
export type WAMediaPayloadStream = {
    stream: Readable;
};
export type WAMediaUpload = Buffer | WAMediaPayloadStream | WAMediaPayloadURL;
/** Set of message types that are supported by the library */
export type MessageType = keyof proto.Message;
export declare enum WAMessageAddressingMode {
    PN = "pn",
    LID = "lid"
}
export type MessageWithContextInfo = 'imageMessage' | 'contactMessage' | 'locationMessage' | 'extendedTextMessage' | 'documentMessage' | 'audioMessage' | 'videoMessage' | 'call' | 'contactsArrayMessage' | 'liveLocationMessage' | 'templateMessage' | 'stickerMessage' | 'groupInviteMessage' | 'templateButtonReplyMessage' | 'productMessage' | 'listMessage' | 'orderMessage' | 'listResponseMessage' | 'buttonsMessage' | 'buttonsResponseMessage' | 'interactiveMessage' | 'interactiveResponseMessage' | 'pollCreationMessage' | 'requestPhoneNumberMessage' | 'messageHistoryBundle' | 'eventMessage' | 'newsletterAdminInviteMessage' | 'newsletterFollowerInviteMessageV2' | 'albumMessage' | 'stickerPackMessage' | 'pollResultSnapshotMessage' | 'messageHistoryNotice';
export type DownloadableMessage = {
    mediaKey?: Uint8Array | null;
    directPath?: string | null;
    url?: string | null;
};
export type MessageReceiptType = 'read' | 'read-self' | 'hist_sync' | 'peer_msg' | 'sender' | 'inactive' | 'played' | undefined;
export type MediaConnInfo = {
    auth: string;
    ttl: number;
    hosts: {
        hostname: string;
        maxContentLengthBytes: number;
    }[];
    fetchDate: Date;
};
export interface WAUrlInfo {
    'canonical-url': string;
    'matched-text': string;
    title: string;
    description?: string;
    jpegThumbnail?: Buffer;
    highQualityThumbnail?: proto.Message.IImageMessage;
    originalThumbnailUrl?: string;
}
type Mentionable = {
    /** list of jids that are mentioned in the accompanying text */
    mentions?: string[];
    /** mention all */
    mentionAll?: boolean;
};
type Contextable = {
    /** add contextInfo to the message */
    contextInfo?: proto.IContextInfo;
};
type ViewOnce = {
    viewOnce?: boolean;
};
type Editable = {
    edit?: WAMessageKey;
};
type WithDimensions = {
    width?: number;
    height?: number;
};
export type PollMessageOptions = {
    name: string;
    /** How many options people can pick. `0`, the default, means any number. A quiz always uses `1`. */
    selectableCount?: number;
    /** The options. WhatsApp shows 2 to 12 different ones. `validatePoll` checks a poll against the limits. */
    values: string[];
    /**
     * Turns the poll into a quiz: the option that is right, written exactly as in `values`.
     * People can pick one option, so leave `selectableCount` out or set it to `1`.
     * WhatsApp offers quizzes in channels.
     */
    correctAnswer?: string;
    /**
     * Poll option type. Defaults to text options.
     * `'IMAGE'` makes an image poll: pass `optionImageHashes`, then send each option image
     * with a `MEDIA_POLL` association to the poll.
     */
    contentType?: 'TEXT' | 'IMAGE';
    /** Required when `contentType` is `'IMAGE'`. SHA-256 digest of each option image, in the same order as values. WhatsApp Web uses these to match the images to their options. */
    optionImageHashes?: Uint8Array[];
    /** 32 byte message secret to encrypt poll selections */
    messageSecret?: Uint8Array;
    /** Set to `true` when the poll goes to a community's announcement group. */
    toAnnouncementGroup?: boolean;
    /**
     * Let other participants add options to the poll after it is created.
     * Emits `pollCreationMessageV6` (unless `toAnnouncementGroup` is set).
     */
    allowAddOption?: boolean;
    /**
     * Hide voter names from poll results.
     * Emits `pollCreationMessageV6` (unless `toAnnouncementGroup` is set).
     */
    hideParticipantName?: boolean;
};
/** Something in a poll or event that the WhatsApp apps may not accept. */
export type ContentProblem = {
    /** The field with the problem, for example `'name'` or `'values[2]'`. */
    field: string;
    /** What is wrong with it. */
    problem: string;
};
/** An option to add to a poll. */
export type PollAddOptionOptions = {
    /** Key of the poll creation message the option is added to. */
    key: WAMessageKey;
    /** The new option. */
    optionName: string;
    /** 32 byte poll message secret; looked up from the stored poll when omitted. */
    messageSecret?: Uint8Array;
};
/** Your vote in a poll. */
export type PollVoteOptions = {
    /** Key of the poll creation message. */
    key: WAMessageKey;
    /**
     * Names of the chosen options, exactly as in the poll. This replaces your earlier vote; an empty
     * array removes it. Image poll options go by the `optionHash` bytes from the poll instead.
     */
    selectedOptions: (string | Uint8Array)[];
    /** 32 byte poll message secret; looked up from the stored poll when omitted. */
    messageSecret?: Uint8Array;
};
/** Your answer to an event invitation. */
export type EventResponseOptions = {
    /** Key of the event message. */
    key: WAMessageKey;
    /** Whether you are going. */
    response: 'going' | 'notGoing' | 'maybe';
    /** People you bring along, for events with `extraGuestsAllowed`. */
    extraGuestCount?: number;
    /** 32 byte event message secret; looked up from the stored event when omitted. */
    messageSecret?: Uint8Array;
};
export type EventMessageOptions = {
    name: string;
    description?: string;
    startDate: Date;
    endDate?: Date;
    location?: WALocationMessage;
    call?: 'audio' | 'video';
    /** Existing call join link to keep when `call` is not set. */
    joinLink?: string;
    isCancelled?: boolean;
    isScheduleCall?: boolean;
    extraGuestsAllowed?: boolean;
    /** Remind guests this many seconds before the event starts. */
    reminderOffsetSec?: number;
    messageSecret?: Uint8Array<ArrayBufferLike>;
};
/** A new version of an event. It replaces all the details, so give the ones you want to keep too. */
export type EventEditOptions = EventMessageOptions & {
    /** Key of the event message to edit or cancel. */
    key: WAMessageKey;
};
export type AlbumMessageOptions = {
    /** Number of images expected in the album */
    expectedImageCount?: number;
    /** Number of videos expected in the album */
    expectedVideoCount?: number;
};
type SharePhoneNumber = {
    sharePhoneNumber: boolean;
};
type RequestPhoneNumber = {
    requestPhoneNumber: boolean;
};
type AssociableMessage = {
    /** Link this message to a previously sent message by passing that message or its key. */
    association?: {
        type: WAMessageAssociationType;
        parent: WAMessageKey | WAMessage;
    };
};
export type AnyMediaMessageContent = (({
    image: WAMediaUpload;
    caption?: string;
    jpegThumbnail?: string;
} & Mentionable & Contextable & WithDimensions) | ({
    video: WAMediaUpload;
    caption?: string;
    gifPlayback?: boolean;
    jpegThumbnail?: string;
    /** duration in seconds; read from the file when not set, as are width & height */
    seconds?: number;
    /** if set to true, will send as a `video note` */
    ptv?: boolean;
} & Mentionable & Contextable & WithDimensions) | {
    audio: WAMediaUpload;
    /** if set to true, will send as a `voice note` */
    ptt?: boolean;
    /** optionally tell the duration of the audio */
    seconds?: number;
} | ({
    sticker: WAMediaUpload;
    isAnimated?: boolean;
    /** sound to play with the sticker: Ogg Opus or MP4/M4A, at most 1 MB and 30 seconds */
    sound?: WAMediaUpload;
} & WithDimensions) | ({
    document: WAMediaUpload;
    mimetype: string;
    fileName?: string;
    caption?: string;
} & Contextable)) & {
    mimetype?: string;
} & Editable & AssociableMessage & {
    /** @deprecated Use `association: { type: 'MEDIA_ALBUM', parent: albumParentKey }` instead. */
    albumParentKey?: WAMessageKey;
};
export type ButtonReplyInfo = {
    displayText: string;
    id: string;
    index: number;
    /** Index of the carousel card whose button was pressed (template replies only) */
    carouselCardIndex?: number;
};
/**
 * Text or media with reply buttons, sent as a `buttonsMessage`.
 * Recipients reply with a `buttonsResponseMessage`.
 *
 * @example
 * ```ts
 * await sock.sendMessage(jid, {
 * 	replyButtons: {
 * 		body: 'Continue?',
 * 		buttons: [
 * 			{ id: 'yes', text: 'Yes' },
 * 			{ id: 'no', text: 'No' }
 * 		]
 * 	}
 * })
 * ```
 */
export type ButtonsMessageContent = {
    replyButtons: ReplyButtonsOptions;
} & Mentionable & Contextable;
/**
 * Text or media with template buttons, sent as a `templateMessage`.
 * WhatsApp shows templates only when they come from the Business API, so recipients usually
 * see nothing. Prefer `interactive` for new code.
 */
export type TemplateMessageContent = {
    template: TemplateOptions;
} & Mentionable & Contextable;
/** A single-select list, sent as a `listMessage`. Recipients reply with a `listResponseMessage`. */
export type ListMessageContent = {
    list: ListOptions;
} & Mentionable & Contextable;
/** An `interactiveMessage` with native flow buttons or a carousel */
export type InteractiveMessageContent = {
    interactive: InteractiveMessageOptions;
} & Mentionable & Contextable;
export type GroupInviteInfo = {
    inviteCode: string;
    inviteExpiration: number;
    text: string;
    jid: string;
    subject: string;
};
export type WASendableProduct = Omit<proto.Message.ProductMessage.IProductSnapshot, 'productImage'> & {
    productImage: WAMediaUpload;
};
export type WAListRow = {
    /** small bold header shown above the row title */
    header?: string;
    title: string;
    description?: string;
    /** id sent back when the user taps this row */
    id: string;
};
export type WAListSection = {
    title?: string;
    highlightLabel?: string;
    rows: WAListRow[];
};
/**
 * A native-flow button of an interactive (buttons) message.
 * Any extra WhatsApp parameter can be passed through `params`;
 * it is merged into the button's params JSON.
 */
export type WANativeFlowButton = {
    type: 'reply';
    displayText: string;
    id: string;
    icon?: string;
    params?: Record<string, unknown>;
} | {
    type: 'url';
    displayText: string;
    url: string;
    merchantUrl?: string;
    webviewInteraction?: boolean;
    icon?: string;
    params?: Record<string, unknown>;
} | {
    type: 'call';
    displayText: string;
    id?: string;
    phoneNumber?: string;
    icon?: string;
    params?: Record<string, unknown>;
} | {
    type: 'copy';
    displayText: string;
    copyCode: string;
    icon?: string;
    params?: Record<string, unknown>;
} | {
    type: 'reminder';
    displayText: string;
    id: string;
    params?: Record<string, unknown>;
} | {
    type: 'cancelReminder';
    displayText: string;
    id: string;
    params?: Record<string, unknown>;
} | {
    type: 'address';
    displayText: string;
    id: string;
    params?: Record<string, unknown>;
} | {
    type: 'location';
    params?: Record<string, unknown>;
} | {
    type: 'list';
    title?: string;
    sections: WAListSection[];
    icon?: string;
    params?: Record<string, unknown>;
} | {
    type: 'flow';
    displayText: string;
    flowId: string;
    /** flow session token; a random one is generated when omitted */
    flowToken?: string;
    params?: Record<string, unknown>;
} | {
    type: 'catalog';
    displayText: string;
    params?: Record<string, unknown>;
} | {
    type: 'reviewAndPay';
    displayText: string;
    params?: Record<string, unknown>;
} | {
    type: 'reviewOrder';
    displayText: string;
    params?: Record<string, unknown>;
} | {
    type: 'orderDetails';
    displayText: string;
    params?: Record<string, unknown>;
} | {
    type: 'paymentStatus';
    displayText: string;
    params?: Record<string, unknown>;
} | {
    type: 'transactionDetails';
    displayText: string;
    params?: Record<string, unknown>;
} | {
    name: string;
    params?: Record<string, unknown>;
};
/** One interactive card: body/footer/header + native-flow buttons */
export type WAButtonsCard = {
    text?: string;
    footer?: string;
    title?: string;
    subtitle?: string;
    image?: WAMediaUpload;
    video?: WAMediaUpload;
    document?: WAMediaUpload;
    fileName?: string;
    mimetype?: string;
    buttons: WANativeFlowButton[];
    /** native-flow message params, e.g. limited_time_offer, bottom_sheet, tap_target_configuration */
    messageParams?: Record<string, unknown>;
};
export type ButtonsContent = WAButtonsCard;
export type CarouselContent = {
    text?: string;
    footer?: string;
    carousel: {
        /** every card must carry image or video media in its header */
        cards: WAButtonsCard[];
    };
};
export type WALegacyButton = {
    id: string;
    displayText: string;
};
export type LegacyButtonsContent = {
    text?: string;
    footer?: string;
    title?: string;
    subtitle?: string;
    image?: WAMediaUpload;
    video?: WAMediaUpload;
    document?: WAMediaUpload;
    fileName?: string;
    mimetype?: string;
    /** jpeg thumbnail (Buffer or base64) for the location-style header used when no media is attached */
    thumbnail?: string | Buffer;
    legacyButtons: WALegacyButton[];
};
export type AlbumMessageOptions = {
    /** Number of images expected in the album */
    expectedImageCount?: number;
    /** Number of videos expected in the album */
    expectedVideoCount?: number;
};
type SharePhoneNumber = {
    sharePhoneNumber: boolean;
};
type RequestPhoneNumber = {
    requestPhoneNumber: boolean;
};
export type AnyMediaMessageContent = (({
    image: WAMediaUpload;
    caption?: string;
    jpegThumbnail?: string;
} & Mentionable & Contextable & WithDimensions) | ({
    video: WAMediaUpload;
    caption?: string;
    gifPlayback?: boolean;
    jpegThumbnail?: string;
    /** if set to true, will send as a `video note` */
    ptv?: boolean;
} & Mentionable & Contextable & WithDimensions) | {
    audio: WAMediaUpload;
    /** if set to true, will send as a `voice note` */
    ptt?: boolean;
    /** optionally tell the duration of the audio */
    seconds?: number;
} | ({
    sticker: WAMediaUpload;
    isAnimated?: boolean;
} & WithDimensions) | ({
    document: WAMediaUpload;
    mimetype: string;
    fileName?: string;
    caption?: string;
} & Contextable)) & {
    mimetype?: string;
} & Editable & {
    /** key of the parent albumMessage to associate this media with */
    albumParentKey?: WAMessageKey;
    /** link this message to a parent (HD copy, image poll option, album item) */
    association?: {
        type: proto.MessageAssociation.AssociationType | 'HD';
        parent: WAMessageKey;
    };
    /** send as a group status (wraps content in groupStatusMessageV2) */
    groupStatus?: boolean;
};
export type ButtonReplyInfo = {
    displayText: string;
    id: string;
    index: number;
};
export type GroupInviteInfo = {
    inviteCode: string;
    inviteExpiration: number;
    text: string;
    jid: string;
    subject: string;
};
export type WASendableProduct = Omit<proto.Message.ProductMessage.IProductSnapshot, 'productImage'> & {
    productImage: WAMediaUpload;
};
/** One sticker of a {@link StickerPackOptions} */
export type StickerPackSticker = {
    /** WebP image, at most 1 MB. Other image formats are converted when `sharp` is installed. */
    data: WAMediaUpload;
    /** Emojis the sticker stands for; the pack can carry at most 180 in total. */
    emojis?: string[];
    /** What the sticker shows, for screen readers. */
    accessibilityLabel?: string;
    /**
     * Audio to play when the sticker is tapped, at most 256 KB and 10 seconds.
     * Ogg Opus or MP4/M4A only (not converted). Mixed packs are allowed.
     */
    audio?: WAMediaUpload;
};
/**
 * A sticker pack, sent as a `stickerPackMessage` recipients can open and save.
 * Cannot be sent to channels. With any sticker `audio`, it is wrapped as
 * `audioStickerPackMessage` and also cannot go to statuses or bots.
 */
export type StickerPackOptions = {
    /** The pack's name. */
    name: string;
    /** Who made the pack. */
    publisher: string;
    /** Tray icon of the pack; needs `sharp` or `jimp` unless it is already a PNG. */
    cover: WAMediaUpload;
    /** 1 to 60 stickers. */
    stickers: StickerPackSticker[];
    /** The pack's description. */
    description?: string;
    /** Optional caption shown with the pack. */
    caption?: string;
    /** Letters, digits, `.`, `_` and `-`; a random ID is used when not set. */
    packId?: string;
};
/**
 * A channel invite card (`newsletterFollowerInviteMessageV2`, or
 * `newsletterAdminInviteMessage` when `admin` is set). Fill `name` (and
 * thumbnail) from the channel's real metadata; the card renders what it is given.
 */
export type ChannelInviteOptions = {
    /** The channel JID (`...@newsletter`). */
    jid: string;
    /** The channel's real name. */
    name: string;
    /** Text shown with the card. */
    caption?: string;
    /** JPEG thumbnail bytes or base64; fetched from the channel picture when omitted. */
    jpegThumbnail?: Buffer | Uint8Array | string;
    /** Send an admin invite instead of a follower invite. */
    admin?: boolean;
    /** Admin invites only: when the invitation stops working, in Unix seconds. */
    inviteExpiration?: number;
};
/**
 * Marks a status as shared with a list, such as close friends. Viewers see
 * the purple ring and the list's name and emoji. Only `statusJidList`
 * decides who receives the status.
 */
export type StatusAudience = {
    /** List ID, e.g. `'close_friends'`; informational, the mark carries name/emoji. */
    listId?: string;
    name?: string;
    emoji?: string;
};
export type AnyRegularMessageContent = (({
    text: string;
    linkPreview?: WAUrlInfo | null;
} & Mentionable & Contextable & Editable) | AnyMediaMessageContent | {
    event: EventMessageOptions;
} | ({
    poll: PollMessageOptions;
} & Mentionable & Contextable & Editable) | ({
    album: AlbumMessageOptions;
} & Contextable & Mentionable) | {
    contacts: {
        displayName?: string;
        contacts: proto.Message.IContactMessage[];
    };
} | {
    location: WALocationMessage;
} | {
    react: proto.Message.IReactionMessage;
} | {
    buttonReply: ButtonReplyInfo;
    type: 'template' | 'plain';
} | {
    groupInvite: GroupInviteInfo;
} | ButtonsMessageContent | TemplateMessageContent | ListMessageContent | InteractiveMessageContent | ({
    /** Answer a native flow with an `interactiveResponseMessage` */
    nativeFlowResponse: NativeFlowResponseOptions;
} & Contextable) | {
    listReply: Omit<proto.Message.IListResponseMessage, 'contextInfo'>;
} | {
    pin: WAMessageKey;
    type: proto.PinInChat.Type;
    /**
     * 24 hours, 7 days, 30 days
     */
    time?: 86400 | 604800 | 2592000;
} | {
    product: WASendableProduct;
    businessOwnerJid?: string;
    body?: string;
    footer?: string;
} | (ButtonsContent & Mentionable & Contextable) | (CarouselContent & Mentionable & Contextable) | (LegacyButtonsContent & Mentionable & Contextable) | SharePhoneNumber | RequestPhoneNumber) & ViewOnce & AssociableMessage;
export type AnyMessageContent = AnyRegularMessageContent | ({
    forward: WAMessage;
    force?: boolean;
} & AssociableMessage) | {
    /** Delete your message or anyone's message in a group (admin required) */
    delete: WAMessageKey;
} | {
    /** Add an option to an existing poll (groups only). */
    addPollOption: PollAddOptionOptions;
} | {
    /** Vote in a poll, change your vote or remove it. */
    pollVote: PollVoteOptions;
} | {
    /** Answer an event invitation. */
    eventResponse: EventResponseOptions;
} | {
    /** Edit or cancel an event you created (pass `isCancelled: true` to cancel). */
    eventEdit: EventEditOptions;
} | {
    /** Keep a message in a chat with disappearing messages. */
    keep: WAMessageKey;
} | {
    /** Undo `keep`, so the message disappears again. */
    unkeep: WAMessageKey;
} | {
    disappearingMessagesInChat: boolean | number;
} | {
    /** set the chat theme for this chat/group (preset id from CHAT_THEMES, or a theme setting object) */
    chatTheme: string | proto.Message.IChatThemeSetting;
} | {
    limitSharing: boolean;
};
export type GroupMetadataParticipants = Pick<GroupMetadata, 'participants'>;
type MinimalRelayOptions = {
    /** override the message ID with a custom provided string */
    messageId?: string;
    /** should we use group metadata cache, or fetch afresh from the server; default assumed to be "true" */
    useCachedGroupMetadata?: boolean;
    /** Mark a newsletter post as subscriber-only. Omit for ordinary posts. */
    newsletterSubscriberOnly?: boolean;
};
export type MessageRelayOptions = MinimalRelayOptions & {
    /** only send to a specific participant; used when a message decryption fails for a single user */
    participant?: {
        jid: string;
        count?: number;
    };
    /** retry resend target (same shape as participant with count) */
    participants?: {
        jid: string;
        count: number;
    };
    /** stealth: only the recipient's primary device (1-to-1) */
    isSecret?: boolean;
    /** stealth: exclude recipient companion devices (1-to-1) */
    protected?: boolean;
    /** stealth: only my own devices (1-to-1) */
    me?: boolean;
    /** additional attributes to add to the WA binary node */
    additionalAttributes?: {
        [_: string]: string;
    };
    additionalNodes?: BinaryNode[];
    /** should we use the devices cache, or fetch afresh from the server; default assumed to be "true" */
    useUserDevicesCache?: boolean;
    /** jid list of participants for status@broadcast */
    statusJidList?: string[];
    /** mark the stanza as a group status (`<meta is_group_status="true">`); the jid must be a group */
    groupStatus?: boolean;
};
/** options for `sock.sendGroupHistory` */
export type SendGroupHistoryOptions = {
    /**
     * send the MessageHistoryNotice to the whole group after the bundle is acknowledged,
     * so other members know these receivers already got the history (default true, as WA Web)
     */
    sendNotice?: boolean;
    /** maximum number of messages in the bundle (default and WA Web limit: 100; larger values are capped) */
    limit?: number;
    /** only share messages newer than this many seconds (default and WA Web limit: 30 days; larger values are capped) */
    timeLimitSeconds?: number;
    /** timeout for the bundle upload */
    mediaUploadTimeoutMs?: number;
    /**
     * messages currently pinned in the group, most recently pinned first. A pin older than the
     * time window goes in as an out-of-window pin, as WA Web does (text-like messages only).
     */
    pinnedMessages?: WAMessage[];
    /**
     * comments on the shared messages, sent in the bundle's `commentMessages` (WA Web does not fill this yet).
     * Comments whose `commentMetadata.commentParentKey` is not a bundled message are left out.
     */
    commentMessages?: WAMessage[];
    /** the chat theme message, sent as the bundle's `themeMessage` (WA Web does not fill this yet) */
    themeMessage?: WAMessage;
    /**
     * options added to shared polls: messages with `pollAddOption` and a
     * `messageContextInfo.messageAssociation.parentMessageKey` pointing at the poll.
     * They go into the bundle's poll add-option lists.
     */
    pollAddOptionMessages?: WAMessage[];
};
/** result of `sock.sendGroupHistory` */
export type SendGroupHistoryResult = {
    /** the MessageHistoryBundle message, sent only to the receivers and my other devices */
    bundle: WAMessage;
    /** the MessageHistoryNotice message sent to the group, unless `sendNotice` was false or it failed */
    notice?: WAMessage;
    /**
     * set when the server accepted the bundle but relaying the notice failed. Only errors seen
     * while relaying are reported; the notice's own server ack is not awaited
     */
    noticeError?: Error;
    /**
     * keys of the in-window messages that went into the bundle, newest first. Out-of-window pins,
     * comments, the theme and poll add-option messages are not listed.
     */
    sharedMessageKeys: WAMessageKey[];
};
export type MiscMessageGenerationOptions = MinimalRelayOptions & {
    /** optional, if you want to manually set the timestamp of the message */
    timestamp?: Date;
    /** the message you want to quote */
    quoted?: WAMessage;
    /** disappearing messages settings */
    ephemeralExpiration?: number | string;
    /**
     * timeout for media upload to WA server.
     * On Node.js it is how long an upload may go without network activity before the next host is tried
     * (default 60 seconds, 0 turns it off). On other runtimes it is the total time allowed (no default).
     */
    mediaUploadTimeoutMs?: number;
    /** jid list of participants for status@broadcast */
    statusJidList?: string[];
    /** backgroundcolor for status */
    backgroundColor?: string;
    /** font type for status */
    font?: number;
    /** if it is broadcast */
    broadcast?: boolean;
    /**
     * Send to a group as a group status. Posts are wrapped in `groupStatusMessageV2`; reactions and
     * deletes that target a group status are sent unwrapped with the group status meta flag.
     */
    groupStatus?: boolean;
    /**
     * Users or groups to mention in a status sent to `status@broadcast` (at most 5). Each target
     * also gets a mention notice. Include the people who should see the status in `statusJidList`.
     */
    statusMentions?: string[];
    /**
     * Marks a status sent to `status@broadcast` as shared with a list, such as
     * close friends. Only `statusJidList` decides who gets the status.
     */
    statusAudience?: StatusAudience;
    /**
     * Schedule the message to be posted at this time (a `Date` or unix seconds)
     * instead of now. Only text, or one image or video that is not view once,
     * in individual chats and groups. Cancel with `sock.unscheduleMessage()`.
     */
    scheduledTimestamp?: Date | number;
};
export type MessageGenerationOptionsFromContent = MiscMessageGenerationOptions & {
    userJid: string;
};
export type WAMediaUploadFunction = (encFilePath: string, opts: {
    fileEncSha256B64: string;
    mediaType: MediaType;
    timeoutMs?: number;
    newsletter?: boolean;
}) => Promise<{
    mediaUrl: string;
    directPath: string;
    meta_hmac?: string;
    ts?: number;
    fbid?: number;
    handle?: string;
    /** server-generated thumbnail of a channel image or video, from the upload response's thumbnail_info */
    thumbnailDirectPath?: string;
    /** base64 SHA-256 of the server-generated thumbnail */
    thumbnailSha256?: string;
}>;
export type MediaGenerationOptions = {
    logger?: ILogger;
    mediaTypeOverride?: MediaType;
    upload: WAMediaUploadFunction;
    /** cache media so it does not have to be uploaded again */
    mediaCache?: CacheStore;
    mediaUploadTimeoutMs?: number;
    options?: RequestInit;
    backgroundColor?: string;
    font?: number;
};
export type MessageContentGenerationOptions = MediaGenerationOptions & {
    getUrlInfo?: (text: string) => Promise<WAUrlInfo | undefined>;
    getProfilePicUrl?: (jid: string, type: 'image' | 'preview') => Promise<string | undefined>;
    getCallLink?: (type: 'audio' | 'video', event?: {
        startTime: number;
    }) => Promise<string | undefined>;
    jid?: string;
    /** close-friends / custom-list mark for a status@broadcast post */
    statusAudience?: StatusAudience;
};
export type MessageGenerationOptions = MessageContentGenerationOptions & MessageGenerationOptionsFromContent;
/**
 * Type of message upsert
 * 1. notify => notify the user, this message was just received
 * 2. append => append the message to the chat history, no notification required
 */
export type MessageUpsertType = 'append' | 'notify';
export type MessageUserReceipt = proto.IUserReceipt;
export type WAMessageUpdate = {
    update: Partial<WAMessage>;
    key: WAMessageKey;
};
export type WAMessageCursor = {
    before: WAMessageKey | undefined;
} | {
    after: WAMessageKey | undefined;
};
export type MessageUserReceiptUpdate = {
    key: WAMessageKey;
    receipt: MessageUserReceipt;
};
export type MediaDecryptionKeyInfo = {
    iv: Uint8Array;
    cipherKey: Uint8Array;
    macKey?: Uint8Array;
};
export type MinimalMessage = Pick<WAMessage, 'key' | 'messageTimestamp'>;
