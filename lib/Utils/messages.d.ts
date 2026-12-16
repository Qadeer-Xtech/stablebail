import { proto } from 'protococktail';
import { type Transform } from 'stream';
import type { AnyMediaMessageContent, AnyMessageContent, MessageContentGenerationOptions, MessageGenerationOptions, MessageGenerationOptionsFromContent, MessageUserReceipt, WAMediaUpload, WAMessage, WAMessageContent, WAMessageKey } from '../Types/index.js';
import type { ILogger } from './logger.js';
import { type MediaDownloadOptions } from './messages-media.js';
type ExtractByKey<T, K extends PropertyKey> = T extends Record<K, any> ? T : never;
/**
 * Uses a regex to test whether the string contains a URL, and returns the URL if it does.
 * @param text eg. hello https://google.com
 * @returns the URL, eg. https://google.com
 */
export declare const extractUrlFromText: (text: string) => string | undefined;
export declare const generateLinkPreviewIfRequired: (text: string, getUrlInfo: MessageGenerationOptions["getUrlInfo"], logger: MessageGenerationOptions["logger"]) => Promise<import("../index.js").WAUrlInfo | undefined>;
export declare const prepareWAMessageMedia: (message: AnyMediaMessageContent, options: MessageContentGenerationOptions) => Promise<proto.Message>;
export declare const prepareDisappearingMessageSettingContent: (ephemeralExpiration?: number) => proto.Message;
/**
 * Generate forwarded message content like WA does
 * @param message the message to forward
 * @param options.forceForward will show the message as forwarded even if it is from you
 */
export declare const generateForwardMessageContent: (message: WAMessage, forceForward?: boolean) => proto.IMessage;
export declare const hasNonNullishProperty: <K extends PropertyKey>(message: AnyMessageContent, key: K) => message is ExtractByKey<AnyMessageContent, K>;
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
type NativeFlowButtonProto = proto.Message.InteractiveMessage.NativeFlowMessage.INativeFlowButton;
/** Convert one friendly button definition into its native-flow wire form. */
export declare const buildNativeFlowButton: (btn: WANativeFlowButton) => NativeFlowButtonProto;
/** Build one interactive card (body/footer/header + native-flow buttons). */
export declare const buildInteractiveCard: (card: WAButtonsCard, options: MessageContentGenerationOptions) => Promise<proto.Message.IInteractiveMessage>;
export declare const generateWAMessageContent: (message: AnyMessageContent, options: MessageContentGenerationOptions) => Promise<proto.Message>;
export declare const generateWAMessageFromContent: (jid: string, message: WAMessageContent, options: MessageGenerationOptionsFromContent) => WAMessage;
export declare const generateWAMessage: (jid: string, content: AnyMessageContent, options: MessageGenerationOptions) => Promise<WAMessage>;
/** Get the key to access the true type of content */
export declare const getContentType: (content: proto.IMessage | undefined) => keyof proto.IMessage | undefined;
/**
 * Normalizes ephemeral, view once messages to regular message content
 * Eg. image messages in ephemeral messages, in view once messages etc.
 * @param content
 * @returns
 */
export declare const normalizeMessageContent: (content: WAMessageContent | null | undefined) => WAMessageContent | undefined;
/**
 * Extract the true message content from a message
 * Eg. extracts the inner message from a disappearing message/view once message
 */
export declare const extractMessageContent: (content: WAMessageContent | undefined | null) => WAMessageContent | undefined;
/**
 * Returns the device predicted by message ID
 */
export declare const getDevice: (id: string) => "web" | "unknown" | "android" | "ios" | "desktop";
/** Upserts a receipt in the message */
export declare const updateMessageWithReceipt: (msg: Pick<WAMessage, "userReceipt">, receipt: MessageUserReceipt) => void;
/** Update the message with a new reaction */
export declare const updateMessageWithReaction: (msg: Pick<WAMessage, "reactions">, reaction: proto.IReaction) => void;
/** Update the message with a new poll update */
export declare const updateMessageWithPollUpdate: (msg: Pick<WAMessage, "pollUpdates">, update: proto.IPollUpdate) => void;
/** Update the message with a new event response */
export declare const updateMessageWithEventResponse: (msg: Pick<WAMessage, "eventResponses">, update: proto.IEventResponse) => void;
type VoteAggregation = {
    name: string;
    voters: string[];
};
/**
 * Aggregates all poll updates in a poll.
 * @param msg the poll creation message
 * @param meId your jid
 * @returns A list of options & their voters
 */
export declare function getAggregateVotesInPollMessage({ message, pollUpdates }: Pick<WAMessage, 'pollUpdates' | 'message'>, meId?: string): VoteAggregation[];
type ResponseAggregation = {
    response: string;
    responders: string[];
};
/**
 * Aggregates all event responses in an event message.
 * @param msg the event creation message
 * @param meId your jid
 * @returns A list of response types & their responders
 */
export declare function getAggregateResponsesInEventMessage({ eventResponses }: Pick<WAMessage, 'eventResponses'>, meId?: string): ResponseAggregation[];
/** Given a list of message keys, aggregates them by chat & sender. Useful for sending read receipts in bulk */
export declare const aggregateMessageKeysNotFromMe: (keys: WAMessageKey[]) => {
    jid: string;
    participant: string | undefined;
    messageIds: string[];
}[];
type DownloadMediaMessageContext = {
    reuploadRequest: (msg: WAMessage) => Promise<WAMessage>;
    logger: ILogger;
};
/**
 * Downloads the given message. Throws an error if it's not a media message
 */
export declare const downloadMediaMessage: <Type extends "buffer" | "stream">(message: WAMessage, type: Type, options: MediaDownloadOptions, ctx?: DownloadMediaMessageContext) => Promise<Type extends "buffer" ? Buffer<ArrayBufferLike> : Transform>;
/** Checks whether the given message is a media message; if it is returns the inner content */
export declare const assertMediaContent: (content: proto.IMessage | null | undefined) => proto.Message.IVideoMessage | proto.Message.IImageMessage | proto.Message.IAudioMessage | proto.Message.IDocumentMessage | proto.Message.IStickerMessage;
export {};
