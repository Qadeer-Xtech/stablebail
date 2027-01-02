import { Boom } from '@hapi/boom';
import { randomBytes } from 'crypto';
import { promises as fs } from 'fs';
import { proto } from 'protococktail';
import {} from 'stream';
import { CALL_AUDIO_PREFIX, CALL_VIDEO_PREFIX, MEDIA_KEYS, URL_REGEX, WA_DEFAULT_EPHEMERAL } from '../Defaults/index.js';
import { WAMessageStatus, WAProto } from '../Types/index.js';
import { isJidGroup, isJidNewsletter, isJidStatusBroadcast, jidNormalizedUser } from '../WABinary/index.js';
import { validateEvent, validatePoll } from './content-checks.js';
import { sha256 } from './crypto.js';
import { generateMessageIDV2, getKeyAuthor, toNumber, unixTimestampSeconds } from './generics.js';
import { describeError, messageLogFields } from './log-fields.js';
import { hasGroupStatusWrapper, isGroupStatusAddon, wrapGroupStatusMessage } from './group-status.js';
import { buildButtonsMessage, buildInteractiveMessage, buildListMessage, buildNativeFlowResponse, buildTemplateMessage } from './interactive-messages.js';
import { downloadContentFromMessage, encryptedStream, generateThumbnail, getAudioDuration, getAudioWaveform, getRawMediaUploadData, getVideoMetadata, isAnimatedWebp, isAnimatedWebpFile } from './messages-media.js';
import { registerNewsletterMediaHandle } from './newsletter-media.js';
import { shouldIncludeReportingToken } from './reporting-utils.js';
import { decodeBase64Strict, sanitizeMessageThumbnails, sanitizeThumbnail } from './safe-thumbnail.js';
import { prepareStickerPackMessage } from './sticker-pack.js';
import { getStatusAudienceMetadata } from './status-audience.js';
import { canCarryStickerSound, readStickerSound, wrapSoundSticker } from './sticker-sound.js';
const MIMETYPE_MAP = {
    image: 'image/jpeg',
    video: 'video/mp4',
    document: 'application/pdf',
    audio: 'audio/ogg; codecs=opus',
    sticker: 'image/webp',
    'product-catalog-image': 'image/jpeg'
};
const MessageTypeProto = {
    image: WAProto.Message.ImageMessage,
    video: WAProto.Message.VideoMessage,
    audio: WAProto.Message.AudioMessage,
    sticker: WAProto.Message.StickerMessage,
    document: WAProto.Message.DocumentMessage
};
/**
 * Uses a regex to test whether the string contains a URL, and returns the URL if it does.
 * @param text eg. hello https://google.com
 * @returns the URL, eg. https://google.com
 */
export const extractUrlFromText = (text) => text.match(URL_REGEX)?.[0];
export const generateLinkPreviewIfRequired = async (text, getUrlInfo, logger) => {
    const url = extractUrlFromText(text);
    if (!!getUrlInfo && url) {
        try {
            const urlInfo = await getUrlInfo(url);
            return urlInfo;
        }
        catch (error) {
            // ignore if fails
            logger?.warn({ err: describeError(error) }, 'url generation failed');
        }
    }
};
const assertColor = async (color) => {
    let assertedColor;
    if (typeof color === 'number') {
        assertedColor = color > 0 ? color : 0xffffffff + Number(color) + 1;
    }
    else {
        let hex = color.trim().replace('#', '');
        if (hex.length <= 6) {
            hex = 'FF' + hex.padStart(6, '0');
        }
        assertedColor = parseInt(hex, 16);
        return assertedColor;
    }
};
export const prepareWAMessageMedia = async (message, options) => {
    const logger = options.logger;
    let mediaType;
    for (const key of MEDIA_KEYS) {
        if (key in message) {
            mediaType = key;
        }
    }
    if (!mediaType) {
        throw new Boom('Invalid media type', { statusCode: 400 });
    }
    const uploadData = {
        ...message,
        media: message[mediaType]
    };
    delete uploadData[mediaType];
    if (uploadData.jpegThumbnail !== undefined) {
        // invalid/oversized caller thumbnails are dropped so a real one is computed;
        // unchecked base64 must never reach the proto layer
        const cleanThumbnail = sanitizeThumbnail(uploadData.jpegThumbnail);
        if (cleanThumbnail) {
            uploadData.jpegThumbnail = cleanThumbnail;
        }
        else {
            delete uploadData.jpegThumbnail;
            logger?.debug('dropped invalid jpegThumbnail');
        }
    }
    const isNewsletter = !!options.jid && isJidNewsletter(options.jid);
    // The protobuf cache holds encrypted chat media and cannot carry a newsletter upload handle.
    const cacheableKey = !isNewsletter &&
        typeof uploadData.media === 'object' &&
        'url' in uploadData.media &&
        !!uploadData.media.url &&
        !!options.mediaCache &&
        mediaType + ':' + uploadData.media.url.toString();
    if (mediaType === 'document' && !uploadData.fileName) {
        uploadData.fileName = 'file';
    }
    if (!uploadData.mimetype) {
        uploadData.mimetype = MIMETYPE_MAP[mediaType];
    }
    if (cacheableKey) {
        const mediaBuff = await options.mediaCache.get(cacheableKey);
        if (mediaBuff) {
            logger?.debug({ mediaType }, 'got media cache hit');
            const obj = proto.Message.decode(mediaBuff);
            const key = `${mediaType}Message`;
            Object.assign(obj[key], { ...uploadData, media: undefined });
            return obj;
        }
    }
    const requiresDurationComputation = mediaType === 'audio' && typeof uploadData.seconds === 'undefined';
    const requiresThumbnailComputation = (mediaType === 'image' || mediaType === 'video') && typeof uploadData['jpegThumbnail'] === 'undefined';
    const requiresWaveformProcessing = mediaType === 'audio' && uploadData.ptt === true && typeof uploadData.waveform === 'undefined';
    const requiresAudioBackground = options.backgroundColor && mediaType === 'audio' && uploadData.ptt === true;
    // without these the recipient sees no duration & a guessed bubble shape until the video downloads
    const requiresVideoMetadata = mediaType === 'video' &&
        (typeof uploadData.seconds === 'undefined' ||
            typeof uploadData.width === 'undefined' ||
            typeof uploadData.height === 'undefined');
    // WA Web sets isAnimated from the file (WAWebStickerUtils); callers rarely know to pass it
    let requiresAnimationDetection = mediaType === 'sticker' && typeof uploadData.isAnimated === 'undefined';
    if (requiresAnimationDetection && Buffer.isBuffer(uploadData.media)) {
        uploadData.isAnimated = isAnimatedWebp(uploadData.media);
        requiresAnimationDetection = false;
    }
    /** Fills in what the receiving client needs to render the media and the caller left out */
    const addMediaMetadata = async (filePath) => {
        try {
            if (requiresThumbnailComputation) {
                const { thumbnail, originalImageDimensions } = await generateThumbnail(filePath, mediaType, options);
                uploadData.jpegThumbnail = sanitizeThumbnail(thumbnail);
                if (originalImageDimensions) {
                    uploadData.width ?? (uploadData.width = originalImageDimensions.width);
                    uploadData.height ?? (uploadData.height = originalImageDimensions.height);
                    logger?.debug('set dimensions');
                }
                logger?.debug('generated thumbnail');
            }
            if (requiresDurationComputation) {
                uploadData.seconds = await getAudioDuration(filePath);
                logger?.debug('computed audio duration');
            }
            if (requiresVideoMetadata) {
                const metadata = await getVideoMetadata(filePath);
                if (metadata) {
                    uploadData.seconds ?? (uploadData.seconds = metadata.seconds);
                    // keep caller-provided dimensions together rather than mixing them with the file's
                    if (typeof uploadData.width === 'undefined' && typeof uploadData.height === 'undefined') {
                        uploadData.width = metadata.width;
                        uploadData.height = metadata.height;
                    }
                    logger?.debug('read video metadata');
                }
            }
            if (requiresWaveformProcessing) {
                uploadData.waveform = await getAudioWaveform(filePath, logger);
                logger?.debug('processed waveform');
            }
            if (requiresAudioBackground) {
                uploadData.backgroundArgb = await assertColor(options.backgroundColor);
                logger?.debug('computed backgroundColor audio status');
            }
            if (requiresAnimationDetection) {
                uploadData.isAnimated = await isAnimatedWebpFile(filePath);
                logger?.debug({ isAnimated: uploadData.isAnimated }, 'detected sticker animation');
            }
        }
        catch (error) {
            logger?.warn({ err: describeError(error) }, 'failed to obtain extra info');
        }
    };
    if (isNewsletter) {
        logger?.info('Preparing raw media for newsletter');
        const { filePath, fileSha256, fileLength } = await getRawMediaUploadData(uploadData.media, options.mediaTypeOverride || mediaType, logger);
        let uploadType = mediaType;
        if (mediaType === 'video') {
            uploadType = uploadData.ptv ? 'ptv' : uploadData.gifPlayback ? 'gif' : 'video';
        }
        else if (mediaType === 'audio' && uploadData.ptt) {
            uploadType = 'ptt';
        }
        // channel media is sent unencrypted, so the uploaded file is the original
        const metadata = addMediaMetadata(filePath);
        let upload;
        try {
            upload = await options.upload(filePath, {
                fileEncSha256B64: fileSha256.toString('base64'),
                mediaType: uploadType,
                timeoutMs: options.mediaUploadTimeoutMs,
                newsletter: true
            });
        }
        finally {
            // addMediaMetadata never rejects; let it finish reading the file before it is removed
            await metadata;
            await fs.unlink(filePath).catch(err => logger?.warn({ err: describeError(err) }, 'failed to remove temporary newsletter media'));
        }
        const { mediaUrl, directPath, handle, thumbnailDirectPath, thumbnailSha256 } = upload;
        const obj = WAProto.Message.fromObject({
            // todo: add more support here
            [`${mediaType}Message`]: MessageTypeProto[mediaType].fromObject({
                url: mediaUrl,
                directPath,
                fileSha256,
                fileLength,
                // channel previews load this server-generated thumbnail (WAWebGenerateImageMessageProto)
                ...(thumbnailDirectPath && decodeBase64Strict(thumbnailSha256, 32)?.length === 32
                    ? { thumbnailDirectPath, thumbnailSha256: decodeBase64Strict(thumbnailSha256, 32) }
                    : {}),
                ...uploadData,
                media: undefined
            })
        });
        if (uploadData.ptv) {
            obj.ptvMessage = obj.videoMessage;
            delete obj.videoMessage;
        }
        if (obj.stickerMessage) {
            obj.stickerMessage.stickerSentTs = Date.now();
        }
        if (handle) {
            const key = getContentType(obj);
            const payload = key && obj[key];
            if (payload && typeof payload === 'object') {
                registerNewsletterMediaHandle(payload, handle);
            }
        }
        return obj;
    }
    const requiresOriginalForSomeProcessing = requiresDurationComputation ||
        requiresThumbnailComputation ||
        requiresWaveformProcessing ||
        requiresVideoMetadata ||
        requiresAnimationDetection;
    const { mediaKey, encFilePath, originalFilePath, fileEncSha256, fileSha256, fileLength } = await encryptedStream(uploadData.media, options.mediaTypeOverride || mediaType, {
        logger,
        saveOriginalFileIfRequired: requiresOriginalForSomeProcessing,
        opts: options.options
    });
    const fileEncSha256B64 = fileEncSha256.toString('base64');
    const metadata = addMediaMetadata(originalFilePath);
    const { mediaUrl, directPath } = await (async () => {
        const result = await options.upload(encFilePath, {
            fileEncSha256B64,
            mediaType,
            timeoutMs: options.mediaUploadTimeoutMs
        });
        logger?.debug({ mediaType }, 'uploaded media');
        return result;
    })().finally(async () => {
        // addMediaMetadata never rejects; let it finish reading the original before it is removed
        await metadata;
        try {
            await fs.unlink(encFilePath);
            if (originalFilePath) {
                await fs.unlink(originalFilePath);
            }
            logger?.debug('removed tmp files');
        }
        catch (error) {
            logger?.warn('failed to remove tmp file');
        }
    });
    const obj = WAProto.Message.fromObject({
        [`${mediaType}Message`]: MessageTypeProto[mediaType].fromObject({
            url: mediaUrl,
            directPath,
            mediaKey,
            fileEncSha256,
            fileSha256,
            fileLength,
            mediaKeyTimestamp: unixTimestampSeconds(),
            ...uploadData,
            media: undefined
        })
    });
    if (uploadData.ptv) {
        obj.ptvMessage = obj.videoMessage;
        delete obj.videoMessage;
    }
    if (cacheableKey) {
        logger?.debug({ mediaType }, 'set cache');
        await options.mediaCache.set(cacheableKey, WAProto.Message.encode(obj).finish());
    }
    return obj;
};
export const prepareDisappearingMessageSettingContent = (ephemeralExpiration) => {
    ephemeralExpiration = ephemeralExpiration || 0;
    const content = {
        ephemeralMessage: {
            message: {
                protocolMessage: {
                    type: WAProto.Message.ProtocolMessage.Type.EPHEMERAL_SETTING,
                    ephemeralExpiration
                }
            }
        }
    };
    return WAProto.Message.fromObject(content);
};
/**
 * Generate forwarded message content like WA does
 * @param message the message to forward
 * @param options.forceForward will show the message as forwarded even if it is from you
 */
export const generateForwardMessageContent = (message, forceForward) => {
    let content = message.message;
    if (!content) {
        throw new Boom('no content in message', { statusCode: 400 });
    }
    // hacky copy
    content = normalizeMessageContent(content);
    content = sanitizeMessageThumbnails(proto.Message.decode(proto.Message.encode(content).finish()));
    let key = Object.keys(content)[0];
    let score = content?.[key]?.contextInfo?.forwardingScore || 0;
    score += message.key.fromMe && !forceForward ? 0 : 1;
    if (key === 'conversation') {
        content.extendedTextMessage = { text: content[key] };
        delete content.conversation;
        key = 'extendedTextMessage';
    }
    const key_ = content?.[key];
    if (score > 0) {
        key_.contextInfo = { forwardingScore: score, isForwarded: true };
    }
    else {
        key_.contextInfo = {};
    }
    return content;
};
export const hasNonNullishProperty = (message, key) => {
    return (typeof message === 'object' &&
        message !== null &&
        key in message &&
        message[key] !== null &&
        message[key] !== undefined);
};
function hasOptionalProperty(obj, key) {
    return typeof obj === 'object' && obj !== null && key in obj && obj[key] !== null;
}
export const buildNativeFlowButton = (btn) => {
    if (!('type' in btn)) {
        // raw passthrough: caller supplies the native-flow name + params
        return { name: btn.name, buttonParamsJson: JSON.stringify(btn.params || {}) };
    }
    // stablebail 1.3.0 (@dnuzi/baileys 0.1.6 port): optional button icon,
    // wire form wants the upper-cased icon name inside the params JSON
    const iconParam = (icon) => (icon ? { icon: icon.toUpperCase() } : {});
    switch (btn.type) {
        case 'reply':
            return {
                name: 'quick_reply',
                buttonParamsJson: JSON.stringify({
                    display_text: btn.displayText,
                    id: btn.id,
                    ...iconParam(btn.icon),
                    ...(btn.params || {})
                })
            };
        case 'url':
            return {
                name: 'cta_url',
                buttonParamsJson: JSON.stringify({
                    display_text: btn.displayText,
                    url: btn.url,
                    merchant_url: btn.merchantUrl ?? btn.url,
                    webview_interaction: !!btn.webviewInteraction,
                    ...iconParam(btn.icon),
                    ...(btn.params || {})
                })
            };
        case 'call':
            return {
                name: 'cta_call',
                buttonParamsJson: JSON.stringify({
                    display_text: btn.displayText,
                    ...(btn.id ? { id: btn.id } : {}),
                    ...(btn.phoneNumber ? { phone_number: btn.phoneNumber } : {}),
                    ...iconParam(btn.icon),
                    ...(btn.params || {})
                })
            };
        case 'copy':
            return {
                name: 'cta_copy',
                buttonParamsJson: JSON.stringify({
                    display_text: btn.displayText,
                    copy_code: btn.copyCode,
                    ...iconParam(btn.icon),
                    ...(btn.params || {})
                })
            };
        case 'reminder':
            return {
                name: 'cta_reminder',
                buttonParamsJson: JSON.stringify({ display_text: btn.displayText, id: btn.id, ...(btn.params || {}) })
            };
        case 'cancelReminder':
            return {
                name: 'cta_cancel_reminder',
                buttonParamsJson: JSON.stringify({ display_text: btn.displayText, id: btn.id, ...(btn.params || {}) })
            };
        case 'address':
            return {
                name: 'address_message',
                buttonParamsJson: JSON.stringify({ display_text: btn.displayText, id: btn.id, ...(btn.params || {}) })
            };
        case 'location':
            return {
                name: 'send_location',
                buttonParamsJson: JSON.stringify({ ...(btn.params || {}) })
            };
        case 'list':
            return {
                name: 'single_select',
                buttonParamsJson: JSON.stringify({
                    title: btn.title || '',
                    sections: btn.sections.map(section => ({
                        title: section.title || '',
                        highlight_label: section.highlightLabel || '',
                        rows: section.rows.map(row => ({
                            header: row.header || '',
                            title: row.title,
                            description: row.description || '',
                            id: row.id
                        }))
                    })),
                    ...iconParam(btn.icon),
                    ...(btn.params || {})
                })
            };
        // stablebail 1.3.0 (@dnuzi/baileys 0.1.6 port): WhatsApp Flows +
        // commerce native-flow kinds
        case 'flow':
            return {
                name: 'flow',
                buttonParamsJson: JSON.stringify({
                    display_text: btn.displayText,
                    flow_id: btn.flowId,
                    flow_token: btn.flowToken ?? randomUUID(),
                    ...(btn.params || {})
                })
            };
        case 'catalog':
            return {
                name: 'catalog_message',
                buttonParamsJson: JSON.stringify({ display_text: btn.displayText, ...(btn.params || {}) })
            };
        case 'reviewAndPay':
            return {
                name: 'review_and_pay',
                buttonParamsJson: JSON.stringify({ display_text: btn.displayText, ...(btn.params || {}) })
            };
        case 'reviewOrder':
            return {
                name: 'review_order',
                buttonParamsJson: JSON.stringify({ display_text: btn.displayText, ...(btn.params || {}) })
            };
        case 'orderDetails':
            return {
                name: 'order_details',
                buttonParamsJson: JSON.stringify({ display_text: btn.displayText, ...(btn.params || {}) })
            };
        case 'paymentStatus':
            return {
                name: 'payment_status',
                buttonParamsJson: JSON.stringify({ display_text: btn.displayText, ...(btn.params || {}) })
            };
        case 'transactionDetails':
            return {
                name: 'transaction_details',
                buttonParamsJson: JSON.stringify({ display_text: btn.displayText, ...(btn.params || {}) })
            };
        default:
            throw new Boom('Invalid button type', { statusCode: 400 });
    }
};
/** Build one interactive card (body/footer/header + native-flow buttons). */
export const buildInteractiveCard = async (card, options) => {
    let media = {};
    let hasMedia = false;
    if (card.image) {
        media = await prepareWAMessageMedia({ image: card.image }, options);
        hasMedia = true;
    }
    else if (card.video) {
        media = await prepareWAMessageMedia({ video: card.video }, options);
        hasMedia = true;
    }
    else if (card.document) {
        media = await prepareWAMessageMedia({ document: card.document, fileName: card.fileName, mimetype: card.mimetype }, options);
        hasMedia = true;
    }
    return {
        body: { text: card.text || '' },
        ...(card.footer ? { footer: { text: card.footer } } : {}),
        header: {
            ...(card.title ? { title: card.title } : {}),
            ...(card.subtitle ? { subtitle: card.subtitle } : {}),
            hasMediaAttachment: hasMedia,
            ...media
        },
        nativeFlowMessage: {
            messageParamsJson: JSON.stringify(card.messageParams || {}),
            buttons: card.buttons.map(buildNativeFlowButton)
        }
    };
};
const warnAboutProblems = (kind, problems, logger) => {
    if (problems.length) {
        logger?.warn({ problems }, `${kind} may not show in the WhatsApp apps`);
    }
};
export const generateWAMessageContent = async (message, options) => {
    var _a, _b;
    let m = {};
    const prepareInteractiveMedia = media => prepareWAMessageMedia(media, options);
    if (hasNonNullishProperty(message, 'buttons')) {
        m.interactiveMessage = await buildInteractiveCard(message, options);
    }
    else if (hasNonNullishProperty(message, 'carousel')) {
        const cards = [];
        for (const card of message.carousel.cards) {
            cards.push(await buildInteractiveCard(card, options));
        }
        m.interactiveMessage = {
            header: { hasMediaAttachment: false },
            body: { text: message.text || '' },
            ...(message.footer ? { footer: { text: message.footer } } : {}),
            carouselMessage: { cards }
        };
    }
    else if (hasNonNullishProperty(message, 'legacyButtons')) {
        let media;
        if (message.image) {
            media = await prepareWAMessageMedia({ image: message.image }, options);
        }
        else if (message.video) {
            media = await prepareWAMessageMedia({ video: message.video }, options);
        }
        else if (message.document) {
            media = await prepareWAMessageMedia({ document: message.document, fileName: message.fileName, mimetype: message.mimetype }, options);
        }
        m.buttonsMessage = {
            contentText: message.text || '',
            footerText: message.footer || '',
            buttons: message.legacyButtons.map(btn => ({
                buttonId: btn.id,
                buttonText: { displayText: btn.displayText },
                type: 1
            })),
            ...(media
                ? media
                : {
                    headerType: 6,
                    locationMessage: {
                        degreesLatitude: 0,
                        degreesLongitude: 0,
                        name: message.title || '',
                        address: message.subtitle || '',
                        jpegThumbnail: sanitizeThumbnail(message.thumbnail)
                    }
                })
        };
    }
    else if (hasNonNullishProperty(message, 'interactive')) {
        m.interactiveMessage = await buildInteractiveMessage(message.interactive, prepareInteractiveMedia, options.logger);
    }
    else if (hasNonNullishProperty(message, 'replyButtons')) {
        m.buttonsMessage = await buildButtonsMessage(message.replyButtons, prepareInteractiveMedia);
    }
    else if (hasNonNullishProperty(message, 'template')) {
        m.templateMessage = await buildTemplateMessage(message.template, prepareInteractiveMedia);
    }
    else if (hasNonNullishProperty(message, 'list')) {
        m.listMessage = buildListMessage(message.list);
    }
    else if (hasNonNullishProperty(message, 'nativeFlowResponse')) {
        m.interactiveResponseMessage = buildNativeFlowResponse(message.nativeFlowResponse);
    }
    else if (hasNonNullishProperty(message, 'text')) {
        const extContent = { text: message.text };
        let urlInfo = message.linkPreview;
        if (typeof urlInfo === 'undefined') {
            urlInfo = await generateLinkPreviewIfRequired(message.text, options.getUrlInfo, options.logger);
        }
        if (urlInfo) {
            extContent.matchedText = urlInfo['matched-text'];
            extContent.jpegThumbnail = sanitizeThumbnail(urlInfo.jpegThumbnail);
            extContent.description = urlInfo.description;
            extContent.title = urlInfo.title;
            extContent.previewType = 0;
            const img = urlInfo.highQualityThumbnail;
            if (img) {
                extContent.thumbnailDirectPath = img.directPath;
                extContent.mediaKey = img.mediaKey;
                extContent.mediaKeyTimestamp = img.mediaKeyTimestamp;
                extContent.thumbnailWidth = img.width;
                extContent.thumbnailHeight = img.height;
                extContent.thumbnailSha256 = img.fileSha256;
                extContent.thumbnailEncSha256 = img.fileEncSha256;
            }
        }
        if (options.backgroundColor) {
            extContent.backgroundArgb = await assertColor(options.backgroundColor);
        }
        if (options.font) {
            extContent.font = options.font;
        }
        m.extendedTextMessage = extContent;
    }
    else if (hasNonNullishProperty(message, 'contacts')) {
        const contactLen = message.contacts.contacts.length;
        if (!contactLen) {
            throw new Boom('require atleast 1 contact', { statusCode: 400 });
        }
        if (contactLen === 1) {
            m.contactMessage = WAProto.Message.ContactMessage.create(message.contacts.contacts[0]);
        }
        else {
            m.contactsArrayMessage = WAProto.Message.ContactsArrayMessage.create(message.contacts);
        }
    }
    else if (hasNonNullishProperty(message, 'location')) {
        m.locationMessage = WAProto.Message.LocationMessage.create({ ...message.location, jpegThumbnail: sanitizeThumbnail(message.location.jpegThumbnail) });
    }
    else if (hasNonNullishProperty(message, 'react')) {
        if (!message.react.senderTimestampMs) {
            message.react.senderTimestampMs = Date.now();
        }
        const react = options.jid && isJidStatusBroadcast(options.jid) && message.react.key
            ? {
                ...message.react,
                key: {
                    ...message.react.key,
                    remoteJid: message.react.key.remoteJid || options.jid,
                    ...(message.react.key.participant
                        ? { participant: jidNormalizedUser(message.react.key.participant) }
                        : {})
                }
            }
            : message.react;
        m.reactionMessage = WAProto.Message.ReactionMessage.create(react);
    }
    else if (hasNonNullishProperty(message, 'delete')) {
        m.protocolMessage = {
            key: message.delete,
            type: WAProto.Message.ProtocolMessage.Type.REVOKE
        };
    }
    else if (hasNonNullishProperty(message, 'forward')) {
        m = generateForwardMessageContent(message.forward, message.force);
    }
    else if (hasNonNullishProperty(message, 'disappearingMessagesInChat')) {
        const exp = typeof message.disappearingMessagesInChat === 'boolean'
            ? message.disappearingMessagesInChat
                ? WA_DEFAULT_EPHEMERAL
                : 0
            : message.disappearingMessagesInChat;
        m = prepareDisappearingMessageSettingContent(exp);
    }
    else if (hasNonNullishProperty(message, 'groupInvite')) {
        m.groupInviteMessage = {};
        m.groupInviteMessage.inviteCode = message.groupInvite.inviteCode;
        m.groupInviteMessage.inviteExpiration = message.groupInvite.inviteExpiration;
        m.groupInviteMessage.caption = message.groupInvite.text;
        m.groupInviteMessage.groupJid = message.groupInvite.jid;
        m.groupInviteMessage.groupName = message.groupInvite.subject;
        //TODO: use built-in interface and get disappearing mode info etc.
        //TODO: cache / use store!?
        if (options.getProfilePicUrl) {
            const pfpUrl = await options.getProfilePicUrl(message.groupInvite.jid, 'preview');
            if (pfpUrl) {
                const resp = await fetch(pfpUrl, { method: 'GET', dispatcher: options?.options?.dispatcher });
                if (resp.ok) {
                    const buf = Buffer.from(await resp.arrayBuffer());
                    m.groupInviteMessage.jpegThumbnail = sanitizeThumbnail(buf);
                }
            }
        }
    }
    else if (hasNonNullishProperty(message, 'keep') || hasNonNullishProperty(message, 'unkeep')) {
        const undo = !hasNonNullishProperty(message, 'keep');
        const key = undo ? message.unkeep : message.keep;
        if (!key.id || !key.remoteJid) {
            throw new Boom('keep and unkeep require the key of the message', { statusCode: 400 });
        }
        const { remoteJid, fromMe, id, participant } = key;
        m.keepInChatMessage = {
            key: { remoteJid, fromMe: !!fromMe, id, ...(participant ? { participant } : {}) },
            keepType: undo ? proto.KeepType.UNDO_KEEP_FOR_ALL : proto.KeepType.KEEP_FOR_ALL,
            timestampMs: Date.now()
        };
    }
    else if (hasNonNullishProperty(message, 'addPollOption')) {
        throw new Boom('addPollOption can only be sent through sendMessage', { statusCode: 400 });
    }
    else if (hasNonNullishProperty(message, 'pollVote') ||
        hasNonNullishProperty(message, 'eventResponse') ||
        hasNonNullishProperty(message, 'eventEdit')) {
        throw new Boom('pollVote, eventResponse and eventEdit can only be sent through sendMessage', { statusCode: 400 });
    }
    else if (hasNonNullishProperty(message, 'pin')) {
        m.pinInChatMessage = {};
        m.messageContextInfo = {};
        m.pinInChatMessage.key = message.pin;
        m.pinInChatMessage.type = message.type;
        m.pinInChatMessage.senderTimestampMs = Date.now();
        m.messageContextInfo.messageAddOnDurationInSecs = message.type === 1 ? message.time || 86400 : 0;
    }
    else if (hasNonNullishProperty(message, 'buttonReply')) {
        switch (message.type) {
            case 'template':
                m.templateButtonReplyMessage = {
                    selectedDisplayText: message.buttonReply.displayText,
                    selectedId: message.buttonReply.id,
                    selectedIndex: message.buttonReply.index,
                    selectedCarouselCardIndex: message.buttonReply.carouselCardIndex
                };
                break;
            case 'plain':
                m.buttonsResponseMessage = {
                    selectedButtonId: message.buttonReply.id,
                    selectedDisplayText: message.buttonReply.displayText,
                    type: proto.Message.ButtonsResponseMessage.Type.DISPLAY_TEXT
                };
                break;
        }
    }
    else if (hasOptionalProperty(message, 'ptv') && message.ptv && !(options.jid && isJidNewsletter(options.jid))) {
        const { videoMessage } = await prepareWAMessageMedia({ video: message.video }, options);
        m.ptvMessage = videoMessage;
    }
    else if (hasNonNullishProperty(message, 'product')) {
        const { imageMessage } = await prepareWAMessageMedia({ image: message.product.productImage }, options);
        m.productMessage = WAProto.Message.ProductMessage.create({
            ...message,
            product: {
                ...message.product,
                productImage: imageMessage
            }
        });
    }
    else if (hasNonNullishProperty(message, 'listReply')) {
        m.listResponseMessage = { ...message.listReply };
    }
    else if (hasNonNullishProperty(message, 'event')) {
        warnAboutProblems('event', validateEvent(message.event), options.logger);
        m.eventMessage = {};
        const startTime = Math.floor(message.event.startDate.getTime() / 1000);
        const endTime = message.event.endDate ? Math.floor(message.event.endDate.getTime() / 1000) : undefined;
        if (message.event.joinLink) {
            m.eventMessage.joinLink = message.event.joinLink;
        }
        if (message.event.call && options.getCallLink) {
            const token = await options.getCallLink(message.event.call, { startTime });
            if (token) {
                m.eventMessage.joinLink = (message.event.call === 'audio' ? CALL_AUDIO_PREFIX : CALL_VIDEO_PREFIX) + token;
            }
            else {
                options.logger?.warn('WhatsApp returned no call link, sending the event without one');
            }
        }
        m.messageContextInfo = {
            // encKey
            messageSecret: message.event.messageSecret || randomBytes(32)
        };
        m.eventMessage.name = message.event.name;
        m.eventMessage.description = message.event.description;
        m.eventMessage.startTime = startTime;
        m.eventMessage.endTime = endTime;
        m.eventMessage.isCanceled = message.event.isCancelled ?? false;
        m.eventMessage.extraGuestsAllowed = message.event.extraGuestsAllowed;
        m.eventMessage.isScheduleCall = message.event.isScheduleCall ?? false;
        m.eventMessage.location = message.event.location;
        if (message.event.reminderOffsetSec !== undefined) {
            if (!Number.isInteger(message.event.reminderOffsetSec) || message.event.reminderOffsetSec < 0) {
                throw new Boom('event.reminderOffsetSec must be a whole number of seconds, 0 or more', { statusCode: 400 });
            }
            m.eventMessage.hasReminder = true;
            m.eventMessage.reminderOffsetSec = message.event.reminderOffsetSec;
        }
    }
    else if (hasNonNullishProperty(message, 'poll')) {
        const { correctAnswer } = message.poll;
        const isQuiz = typeof correctAnswer === 'string';
        (_a = message.poll).selectableCount || (_a.selectableCount = isQuiz ? 1 : 0);
        (_b = message.poll).toAnnouncementGroup || (_b.toAnnouncementGroup = false);
        if (!Array.isArray(message.poll.values)) {
            throw new Boom('Invalid poll values', { statusCode: 400 });
        }
        if (message.poll.selectableCount < 0 || message.poll.selectableCount > message.poll.values.length) {
            throw new Boom(`poll.selectableCount in poll should be >= 0 and <= ${message.poll.values.length}`, {
                statusCode: 400
            });
        }
        if (isQuiz) {
            if (!message.poll.values.includes(correctAnswer)) {
                throw new Boom('poll.correctAnswer must be one of poll.values', { statusCode: 400 });
            }
            if (message.poll.selectableCount !== 1) {
                throw new Boom('A quiz lets people pick one option, so poll.selectableCount must be 1', { statusCode: 400 });
            }
            if (message.poll.allowAddOption) {
                throw new Boom('A quiz cannot use poll.allowAddOption', { statusCode: 400 });
            }
        }
        warnAboutProblems('poll', validatePoll(message.poll), options.logger);
        m.messageContextInfo = {
            // encKey
            messageSecret: message.poll.messageSecret || randomBytes(32)
        };
        const { contentType, optionImageHashes } = message.poll;
        if ((contentType === 'IMAGE' || optionImageHashes) &&
            (contentType !== 'IMAGE' ||
                optionImageHashes?.length !== message.poll.values.length ||
                message.poll.values.some((_, index) => optionImageHashes[index]?.length !== 32))) {
            throw new Boom('Provide one SHA-256 image digest per image poll option', { statusCode: 400 });
        }
        const pollCreationMessage = {
            name: message.poll.name,
            selectableOptionsCount: message.poll.selectableCount,
            allowAddOption: message.poll.allowAddOption ? true : undefined,
            hideParticipantName: message.poll.hideParticipantName ? true : undefined,
            pollContentType: contentType && proto.Message.PollContentType[contentType],
            options: message.poll.values.map((optionName, index) => {
                const imageHash = optionImageHashes?.[index];
                if (!imageHash)
                    return { optionName };
                // WhatsApp matches the option against the child's fileSha256 using this hash.
                const nameHash = sha256(Buffer.from(optionName)).toString('hex');
                const optionHash = sha256(Buffer.from(nameHash + Buffer.from(imageHash).toString('base64'))).toString('hex');
                return { optionName, optionHash };
            })
        };
        if (isQuiz) {
            // WAWebPollsGeneratePollCreationMessageProto: the answer repeats the option, with its hash in image quizzes
            pollCreationMessage.pollType = proto.Message.PollType.QUIZ;
            pollCreationMessage.correctAnswer = {
                ...pollCreationMessage.options.find(({ optionName }) => optionName === correctAnswer)
            };
        }
        if (message.poll.toAnnouncementGroup) {
            // poll v2 is for community announcement groups (single select and multiple)
            m.pollCreationMessageV2 = pollCreationMessage;
        }
        else if (message.poll.allowAddOption || message.poll.hideParticipantName) {
            // WA Web uses v6 for polls with allowAddOption or hideParticipantName
            // (WAWebPollsGeneratePollCreationMessageProto, WAWebPollEditEncryptMsgData)
            m.pollCreationMessageV6 = pollCreationMessage;
        }
        else {
            if (message.poll.selectableCount === 1 || contentType === 'IMAGE') {
                // WA Web uses v3 for single-select and image polls.
                m.pollCreationMessageV3 = pollCreationMessage;
            }
            else {
                // poll for multiple choice polls
                m.pollCreationMessage = pollCreationMessage;
            }
        }
    }
    else if (hasNonNullishProperty(message, 'album')) {
        m.albumMessage = {
            expectedImageCount: message.album.expectedImageCount,
            expectedVideoCount: message.album.expectedVideoCount
        };
    }
    else if (hasNonNullishProperty(message, 'sharePhoneNumber')) {
        m.protocolMessage = {
            type: proto.Message.ProtocolMessage.Type.SHARE_PHONE_NUMBER
        };
    }
    else if (hasNonNullishProperty(message, 'requestPhoneNumber')) {
        m.requestPhoneNumberMessage = {};
    }
    else if (hasNonNullishProperty(message, 'limitSharing')) {
        m.protocolMessage = {
            type: proto.Message.ProtocolMessage.Type.LIMIT_SHARING,
            limitSharing: {
                sharingLimited: message.limitSharing === true,
                trigger: 1,
                limitSharingSettingTimestamp: Date.now(),
                initiatedByMe: true
            }
        };
    }
    else if (hasNonNullishProperty(message, 'stickerPack') || hasNonNullishProperty(message, 'audioStickerPack')) {
        const stickerPack = hasNonNullishProperty(message, 'audioStickerPack')
            ? message.audioStickerPack
            : message.stickerPack;
        if (hasNonNullishProperty(message, 'audioStickerPack') && !stickerPack.stickers?.some(sticker => sticker.audio)) {
            throw new Boom('an audioStickerPack needs at least one sticker with audio', { statusCode: 400 });
        }
        const stickerPackMessage = await prepareStickerPackMessage(stickerPack, options);
        if (stickerPack.stickers?.some(sticker => sticker.audio)) {
            m.audioStickerPackMessage = { message: { stickerPackMessage } };
        }
        else {
            m.stickerPackMessage = stickerPackMessage;
        }
    }
    else if (hasNonNullishProperty(message, 'channelInvite') || hasNonNullishProperty(message, 'newsletterInvite')) {
        const invite = message.channelInvite ?? message.newsletterInvite;
        if (!invite.jid || !isJidNewsletter(invite.jid)) {
            throw new Boom('a channel invite needs a channel JID (...@newsletter)', { statusCode: 400 });
        }
        if (typeof invite.name !== 'string' || !invite.name.trim()) {
            throw new Boom('a channel invite needs the channel name (fill it from channel metadata)', { statusCode: 400 });
        }
        let jpegThumbnail = sanitizeThumbnail(invite.jpegThumbnail);
        if (!jpegThumbnail && options.getProfilePicUrl) {
            try {
                const pfpUrl = await options.getProfilePicUrl(invite.jid, 'preview');
                if (pfpUrl) {
                    const resp = await fetch(pfpUrl, { method: 'GET', dispatcher: options?.options?.dispatcher });
                    if (resp.ok) {
                        jpegThumbnail = sanitizeThumbnail(Buffer.from(await resp.arrayBuffer()));
                    }
                }
            }
            catch (error) {
                options.logger?.debug({ err: describeError(error) }, 'failed to fetch channel invite thumbnail');
            }
        }
        const card = {
            newsletterJid: invite.jid,
            newsletterName: invite.name,
            ...(jpegThumbnail ? { jpegThumbnail } : {}),
            ...(invite.caption ? { caption: invite.caption } : {})
        };
        if (invite.admin) {
            const expiration = Math.floor(Number(invite.inviteExpiration));
            if (!Number.isSafeInteger(expiration) || expiration <= unixTimestampSeconds()) {
                throw new Boom('a channel admin invite needs a future inviteExpiration (unix seconds)', { statusCode: 400 });
            }
            m.newsletterAdminInviteMessage = { ...card, inviteExpiration: expiration };
        }
        else {
            m.newsletterFollowerInviteMessageV2 = card;
        }
    }
    else if (hasNonNullishProperty(message, 'sticker') && message.sound) {
        const { sound, ...sticker } = message;
        if (!canCarryStickerSound(options.jid)) {
            throw new Boom('Stickers with sound cannot be sent to channels, statuses or bots', { statusCode: 400 });
        }
        const { audio, ...soundInfo } = await readStickerSound(sound, options.options);
        const [prepared, { audioMessage }] = await Promise.all([
            prepareWAMessageMedia(sticker, options),
            prepareWAMessageMedia({ audio, ...soundInfo }, options)
        ]);
        prepared.stickerMessage.audioMessage = audioMessage;
        m = prepared;
    }
    else if (hasNonNullishProperty(message, 'chatTheme')) {
        throw new Boom('chatTheme content is handled by sendMessage/setChatTheme', { statusCode: 400 });
    }
    else {
        m = await prepareWAMessageMedia(message, options);
    }
    if (options.statusAudience) {
        if (options.jid && !isJidStatusBroadcast(options.jid)) {
            throw new Boom('statusAudience can only be used with a status@broadcast status', { statusCode: 400 });
        }
        const target = m.protocolMessage || m.reactionMessage
            ? undefined
            : m.audioStickerPackMessage?.message?.stickerPackMessage ??
                m[Object.keys(m).find(key => key !== 'messageContextInfo')];
        if (target && typeof target === 'object') {
            target.contextInfo = {
                ...(target.contextInfo || {}),
                statusAudienceMetadata: getStatusAudienceMetadata(options.statusAudience)
            };
        }
    }
    if (hasOptionalProperty(message, 'viewOnce') && !!message.viewOnce) {
        m = { viewOnceMessage: { message: m } };
    }
    if ((hasOptionalProperty(message, 'mentions') && message.mentions?.length) ||
        (hasOptionalProperty(message, 'mentionAll') && message.mentionAll)) {
        const messageType = Object.keys(m)[0];
        const key = m[messageType];
        if (key && 'contextInfo' in key) {
            key.contextInfo = key.contextInfo || {};
            if (message.mentions?.length) {
                key.contextInfo.mentionedJid = message.mentions;
            }
            if (message.mentionAll) {
                key.contextInfo.nonJidMentions = 1;
            }
        }
        else if (key) {
            key.contextInfo = {
                mentionedJid: message.mentions,
                nonJidMentions: message.mentionAll ? 1 : 0
            };
        }
    }
    if (hasOptionalProperty(message, 'edit')) {
        m = {
            protocolMessage: {
                key: message.edit,
                editedMessage: m,
                timestampMs: Date.now(),
                type: WAProto.Message.ProtocolMessage.Type.MESSAGE_EDIT
            }
        };
    }
    if (hasOptionalProperty(message, 'contextInfo') && !!message.contextInfo) {
        const messageType = Object.keys(m)[0];
        const key = m.audioStickerPackMessage?.message?.stickerPackMessage ?? m[messageType];
        if ('contextInfo' in key && !!key.contextInfo) {
            key.contextInfo = { ...key.contextInfo, ...message.contextInfo };
        }
        else if (key) {
            key.contextInfo = message.contextInfo;
        }
    }
    if (m.stickerMessage?.audioMessage && !canCarryStickerSound(options.jid)) {
        // only a forward gets here; WA Web forwards the sticker without its sound
        delete m.stickerMessage.audioMessage;
    }
    m = wrapSoundSticker(m);
    if (hasOptionalProperty(message, 'albumParentKey') && !!message.albumParentKey) {
        m.messageContextInfo = {
            ...m.messageContextInfo,
            messageAssociation: {
                associationType: WAProto.MessageAssociation.AssociationType.MEDIA_ALBUM,
                parentMessageKey: message.albumParentKey
            }
        };
    }
    if (hasOptionalProperty(message, 'association') && !!message.association) {
        const assoc = message.association;
        let assocType = assoc.type;
        if (assoc.type === 'HD') {
            assocType = m.videoMessage
                ? WAProto.MessageAssociation.AssociationType.HD_VIDEO_DUAL_UPLOAD
                : WAProto.MessageAssociation.AssociationType.HD_IMAGE_DUAL_UPLOAD;
        }
        m.messageContextInfo = {
            ...m.messageContextInfo,
            messageAssociation: {
                associationType: assocType,
                parentMessageKey: assoc.parent
            }
        };
    }
    if (shouldIncludeReportingToken(m)) {
        m.messageContextInfo = m.messageContextInfo || {};
        if (!m.messageContextInfo.messageSecret) {
            m.messageContextInfo.messageSecret = randomBytes(32);
        }
    }
    return WAProto.Message.create(m);
};
export const generateWAMessageFromContent = (jid, message, options) => {
    // set timestamp to now
    // if not specified
    if (!options.timestamp) {
        options.timestamp = new Date();
    }
    const innerMessage = normalizeMessageContent(message);
    const timestamp = unixTimestampSeconds(options.timestamp);
    const { quoted, userJid } = options;
    const isNewsletter = isJidNewsletter(jid);
    const quotedChat = quoted?.key.remoteJid;
    // WA Web only lets a channel post quote the same channel, so a quote from another chat is left out
    const canQuote = !isNewsletter || !quotedChat || jidNormalizedUser(quotedChat) === jidNormalizedUser(jid);
    // plain text has nowhere to carry the quote, so send it as extended text like sendMessage does
    if (quoted && canQuote && typeof innerMessage.conversation === 'string') {
        innerMessage.extendedTextMessage = { text: innerMessage.conversation };
        delete innerMessage.conversation;
    }
    const key = getContentType(innerMessage);
    if (quoted && canQuote) {
        // WAWebMsgModelUtils.getQuotedParticipantForContextInfo sets participant to the channel JID for channel posts,
        // and WAWebNewsletterSendMsgActionUtils.validateMsgDataForMsgSend rejects any other participant.
        const participant = isNewsletter
            ? jid
            : isJidNewsletter(quotedChat ?? undefined)
                ? quotedChat
                : quoted.key.fromMe
                    ? userJid // TODO: Add support for LIDs
                    : quoted.participant || quoted.key.participant || quoted.key.remoteJid;
        let quotedMsg = normalizeMessageContent(quoted.message);
        const msgType = getContentType(quotedMsg);
        // strip any redundant properties
        quotedMsg = proto.Message.create({ [msgType]: quotedMsg[msgType] });
        // copy the quoted payload so stripping its context leaves the caller's message as it was
        const quotedContent = quotedMsg[msgType];
        if (typeof quotedContent === 'object' && quotedContent && 'contextInfo' in quotedContent) {
            const copy = { ...quotedContent };
            delete copy.contextInfo;
            quotedMsg = proto.Message.create({ [msgType]: copy });
        }
        // WA Web quotes a sound sticker without its sound (WAWebStickersGenerateStickerMessageProto)
        if (quotedMsg.stickerMessage?.audioMessage) {
            quotedMsg.stickerMessage = { ...quotedMsg.stickerMessage, audioMessage: undefined };
        }
        const contextInfo = ('contextInfo' in innerMessage[key] && innerMessage[key]?.contextInfo) || {};
        contextInfo.participant = jidNormalizedUser(participant);
        contextInfo.stanzaId = quoted.key.id;
        contextInfo.quotedMessage = quotedMsg;
        // WAWebMsgModel.msgContextInfo only sets remoteJid when the quote comes from another chat
        // (a group or status quoted in a private reply). A device suffix or the LID/PN alias of
        // the same 1:1 chat is not another chat, and mobile clients drop the quote when it is set.
        const isSameChat = [quotedChat, quoted.key.remoteJidAlt].some(chat => !!chat && jidNormalizedUser(chat) === jidNormalizedUser(jid));
        if (quotedChat && !isSameChat) {
            contextInfo.remoteJid = quotedChat;
        }
        if (contextInfo && innerMessage[key]) {
            /* @ts-ignore */
            innerMessage[key].contextInfo = contextInfo;
        }
    }
    if (
    // if we want to send a disappearing message
    !!options?.ephemeralExpiration &&
        // and it's not a protocol message -- delete, toggle disappear message
        key !== 'protocolMessage' &&
        // already not converted to disappearing message
        key !== 'ephemeralMessage' &&
        // newsletters don't support ephemeral messages
        !isJidNewsletter(jid)) {
        /* @ts-ignore */
        innerMessage[key].contextInfo = {
            ...(innerMessage[key].contextInfo || {}),
            expiration: options.ephemeralExpiration || WA_DEFAULT_EPHEMERAL
            //ephemeralSettingTimestamp: options.ephemeralOptions.eph_setting_ts?.toString()
        };
    }
    // an already wrapped post (e.g. a stored one being regenerated) is still a post, not an addon
    const isGroupStatusPost = !!options.groupStatus && (hasGroupStatusWrapper(message) || !isGroupStatusAddon(message));
    if (options.groupStatus) {
        if (!isJidGroup(jid)) {
            throw new Boom('Group statuses can only be sent to a group', { statusCode: 400 });
        }
        message = wrapGroupStatusMessage(message);
    }
    message = WAProto.Message.create(message);
    const messageJSON = {
        key: {
            remoteJid: jid,
            fromMe: true,
            id: options?.messageId || generateMessageIDV2()
        },
        message: message,
        messageTimestamp: timestamp,
        messageStubParameters: [],
        participant: isJidGroup(jid) || isJidStatusBroadcast(jid) ? userJid : undefined, // TODO: Add support for LIDs
        status: WAMessageStatus.PENDING
    };
    const fullMessage = WAProto.WebMessageInfo.fromObject(messageJSON);
    if (isGroupStatusPost) {
        fullMessage.isGroupStatus = true;
    }
    return fullMessage;
};
export const generateWAMessage = async (jid, content, options) => {
    // ensure msg ID is with every log
    options.logger = options?.logger?.child({ msgId: options.messageId });
    // Pass jid in the options to generateWAMessageContent
    return generateWAMessageFromContent(jid, await generateWAMessageContent(content, { ...options, jid }), options);
};
/** Get the key to access the true type of content */
export const getContentType = (content) => {
    if (content) {
        const keys = Object.keys(content);
        const key = keys.find(k => (k === 'conversation' || k.includes('Message')) && k !== 'senderKeyDistributionMessage');
        return key;
    }
};
/**
 * Normalizes ephemeral, view once messages to regular message content
 * Eg. image messages in ephemeral messages, in view once messages etc.
 * @param content
 * @returns
 */
export const normalizeMessageContent = (content) => {
    if (!content) {
        return undefined;
    }
    // set max iterations to prevent an infinite loop
    for (let i = 0; i < 5; i++) {
        const inner = getFutureProofMessage(content);
        if (!inner) {
            break;
        }
        content = inner.message;
    }
    return content;
    function getFutureProofMessage(message) {
        return (message?.ephemeralMessage ||
            message?.viewOnceMessage ||
            message?.documentWithCaptionMessage ||
            message?.viewOnceMessageV2 ||
            message?.viewOnceMessageV2Extension ||
            message?.editedMessage ||
            message?.associatedChildMessage ||
            message?.pollCreationOptionImageMessage ||
            message?.groupStatusMessage ||
            message?.groupStatusMessageV2 ||
            // sound stickers: a stickerMessage carrying an audioMessage, wrapped so older clients skip it
            message?.audioStickerMessage ||
            message?.audioStickerPackMessage);
    }
};
/**
 * Extract the true message content from a message
 * Eg. extracts the inner message from a disappearing message/view once message
 */
export const extractMessageContent = (content) => {
    const extractFromTemplateMessage = (msg) => {
        if (msg.imageMessage) {
            return { imageMessage: msg.imageMessage };
        }
        else if (msg.documentMessage) {
            return { documentMessage: msg.documentMessage };
        }
        else if (msg.videoMessage) {
            return { videoMessage: msg.videoMessage };
        }
        else if (msg.locationMessage) {
            return { locationMessage: msg.locationMessage };
        }
        else {
            return {
                conversation: 'contentText' in msg ? msg.contentText : 'hydratedContentText' in msg ? msg.hydratedContentText : ''
            };
        }
    };
    content = normalizeMessageContent(content);
    if (content?.buttonsMessage) {
        return extractFromTemplateMessage(content.buttonsMessage);
    }
    if (content?.templateMessage?.hydratedFourRowTemplate) {
        return extractFromTemplateMessage(content?.templateMessage?.hydratedFourRowTemplate);
    }
    if (content?.templateMessage?.hydratedTemplate) {
        return extractFromTemplateMessage(content?.templateMessage?.hydratedTemplate);
    }
    if (content?.templateMessage?.fourRowTemplate) {
        return extractFromTemplateMessage(content?.templateMessage?.fourRowTemplate);
    }
    return content;
};
/**
 * Returns the device predicted by message ID
 */
export const getDevice = (id) => /^3A.{18}$/.test(id)
    ? 'ios'
    : /^3E.{20}$/.test(id)
        ? 'web'
        : /^(.{21}|.{32})$/.test(id)
            ? 'android'
            : /^(3F|.{18}$)/.test(id)
                ? 'desktop'
                : 'unknown';
/** Upserts a receipt in the message */
export const updateMessageWithReceipt = (msg, receipt) => {
    msg.userReceipt = msg.userReceipt || [];
    const recp = msg.userReceipt.find(m => m.userJid === receipt.userJid);
    if (recp) {
        Object.assign(recp, receipt);
    }
    else {
        msg.userReceipt.push(receipt);
    }
};
/** Update the message with a new reaction */
export const updateMessageWithReaction = (msg, reaction) => {
    const authorID = getKeyAuthor(reaction.key);
    const reactions = (msg.reactions || []).filter(r => getKeyAuthor(r.key) !== authorID);
    reaction.text = reaction.text || '';
    reactions.push(reaction);
    msg.reactions = reactions;
};
const getOptionalTimestampMs = (ts) => ts === null || ts === undefined ? undefined : toNumber(ts);
const getEventResponseTimestampMs = (entry) => getOptionalTimestampMs(entry?.senderTimestampMs ??
    entry?.response?.timestampMs ??
    entry?.eventResponseMessage?.timestampMs ??
    entry?.timestampMs);
/**
 * Finds the poll in a message, in any of WhatsApp's poll versions.
 *
 * @param message - the content
 * @returns the poll, or `undefined` if there is none
 */
export const getPollCreationMessage = (message) => {
    const content = normalizeMessageContent(message);
    const inner = content?.pollCreationMessageV4?.message
        ? normalizeMessageContent(content.pollCreationMessageV4.message)
        : content;
    return (inner?.pollCreationMessageV6 ||
        inner?.pollCreationMessageV5 ||
        inner?.pollCreationMessageV3 ||
        inner?.pollCreationMessageV2 ||
        inner?.pollCreationMessage ||
        undefined);
};
/**
 * Adds an option to a stored poll, unless it is already there. Changes the message itself.
 *
 * @param msg - the poll message
 * @param update - the new option
 */
export const updateMessageWithPollAddOption = (msg, update) => {
    const option = update.addOption;
    if (!option?.optionName) {
        return;
    }
    const poll = getPollCreationMessage(msg.message);
    if (!poll) {
        return;
    }
    poll.options || (poll.options = []);
    if (poll.options.some(existing => existing.optionName === option.optionName)) {
        return;
    }
    poll.options.push({
        optionName: option.optionName,
        ...(option.optionHash !== undefined ? { optionHash: option.optionHash } : {}),
        ...(option.optionDatetime !== undefined ? { optionDatetime: option.optionDatetime } : {})
    });
};
/** Update the message with a new poll update */
export const updateMessageWithPollUpdate = (msg, update) => {
    const authorID = getKeyAuthor(update.pollUpdateMessageKey);
    const existing = (msg.pollUpdates || []).find(r => getKeyAuthor(r.pollUpdateMessageKey) === authorID);
    const existingTs = getOptionalTimestampMs(existing?.senderTimestampMs);
    const incomingTs = getOptionalTimestampMs(update.senderTimestampMs);
    // WAWebDBPollsUpsertVotes: ignore an older vote arriving after a newer one from the same voter
    if (existingTs !== undefined && incomingTs !== undefined && existingTs > incomingTs) {
        return;
    }
    const reactions = (msg.pollUpdates || []).filter(r => getKeyAuthor(r.pollUpdateMessageKey) !== authorID);
    if (update.vote?.selectedOptions?.length) {
        reactions.push(update);
    }
    msg.pollUpdates = reactions;
};
/** Update the message with a new event response */
export const updateMessageWithEventResponse = (msg, update) => {
    const authorID = getKeyAuthor(update.eventResponseMessageKey);
    const existing = (msg.eventResponses || []).find(r => getKeyAuthor(r.eventResponseMessageKey) === authorID);
    const existingTs = getEventResponseTimestampMs(existing);
    const incomingTs = getEventResponseTimestampMs(update);
    // WAWebPrepareEventResponsesToUpsert: ignore an older RSVP arriving after a newer one
    if (existingTs !== undefined && incomingTs !== undefined && existingTs > incomingTs) {
        return;
    }
    const responses = (msg.eventResponses || []).filter(r => getKeyAuthor(r.eventResponseMessageKey) !== authorID);
    responses.push(update);
    msg.eventResponses = responses;
};
/**
 * Aggregates all poll updates in a poll.
 * @param msg the poll creation message
 * @param meId your jid
 * @param addedOptionNames names of options added after creation, if not already merged onto `msg.message`
 * @returns A list of options & their voters
 */
export function getAggregateVotesInPollMessage({ message, pollUpdates }, meId, addedOptionNames = []) {
    const poll = getPollCreationMessage(message);
    // a message that was stored as JSON has the name of the enum value
    const contentType = poll?.pollContentType;
    const hasImages = contentType === proto.Message.PollContentType.IMAGE || contentType === 'IMAGE';
    const opts = [
        ...(poll?.options || []),
        ...addedOptionNames.filter(Boolean).map(optionName => ({ optionName }))
    ];
    const voteHashMap = opts.reduce((acc, opt) => {
        // a vote in an image poll holds the optionHash, any other vote the hash of the name
        const hash = hasImages && opt.optionHash ? Buffer.from(opt.optionHash, 'hex') : sha256(Buffer.from(opt.optionName || ''));
        acc[hash.toString('base64')] = {
            name: opt.optionName || '',
            voters: []
        };
        return acc;
    }, {});
    for (const update of pollUpdates || []) {
        const { vote } = update;
        if (!vote) {
            continue;
        }
        for (const option of vote.selectedOptions || []) {
            const hash = Buffer.from(option).toString('base64');
            let data = voteHashMap[hash];
            if (!data) {
                voteHashMap[hash] = {
                    name: 'Unknown',
                    voters: []
                };
                data = voteHashMap[hash];
            }
            voteHashMap[hash].voters.push(getKeyAuthor(update.pollUpdateMessageKey, meId));
        }
    }
    return Object.values(voteHashMap);
}
const EVENT_RESPONSE_NAMES = {
    [proto.Message.EventResponseMessage.EventResponseType.GOING]: 'GOING',
    [proto.Message.EventResponseMessage.EventResponseType.NOT_GOING]: 'NOT_GOING',
    [proto.Message.EventResponseMessage.EventResponseType.MAYBE]: 'MAYBE',
    GOING: 'GOING',
    NOT_GOING: 'NOT_GOING',
    MAYBE: 'MAYBE'
};
/**
 * Aggregates all event responses in an event message.
 * @param msg the event creation message
 * @param meId your jid
 * @returns A list of response types & their responders
 */
export function getAggregateResponsesInEventMessage({ eventResponses }, meId) {
    const responseMap = {};
    for (const type of ['GOING', 'NOT_GOING', 'MAYBE']) {
        responseMap[type] = {
            response: type,
            responders: []
        };
    }
    for (const update of eventResponses || []) {
        // live-received RSVPs carry `response`, history-sync ones `eventResponseMessage`,
        // and older stored entries the plain `eventResponse` string
        const raw = (update.response ?? update.eventResponseMessage)?.response ?? update.eventResponse;
        const name = raw === null || raw === undefined ? undefined : EVENT_RESPONSE_NAMES[raw];
        if (name) {
            responseMap[name].responders.push(getKeyAuthor(update.eventResponseMessageKey, meId));
        }
    }
    return Object.values(responseMap);
}
/** Given a list of message keys, aggregates them by chat & sender. Useful for sending read receipts in bulk */
export const aggregateMessageKeysNotFromMe = (keys) => {
    const keyMap = {};
    for (const { remoteJid, id, participant, fromMe } of keys) {
        if (!fromMe) {
            const uqKey = `${remoteJid}:${participant || ''}`;
            if (!keyMap[uqKey]) {
                keyMap[uqKey] = {
                    jid: remoteJid,
                    participant: participant,
                    messageIds: []
                };
            }
            keyMap[uqKey].messageIds.push(id);
        }
    }
    return Object.values(keyMap);
};
const REUPLOAD_REQUIRED_STATUS = [410, 404];
const downloadHttpStatus = (error) => {
    const status = error?.output?.statusCode ?? error?.status ?? error?.statusCode;
    return typeof status === 'number' ? status : undefined;
};
const isExpiredSignedUrl = (error) => {
    try {
        const url = error?.data?.url;
        if (!url) {
            return false;
        }
        const oe = new URL(String(url)).searchParams.get('oe');
        if (!oe) {
            return false;
        }
        return parseInt(oe, 16) * 1000 <= Date.now();
    }
    catch {
        return false;
    }
};
const reuploadRequired = (error) => {
    const status = downloadHttpStatus(error);
    if (status === undefined) {
        return false;
    }
    if (REUPLOAD_REQUIRED_STATUS.includes(status)) {
        return true;
    }
    return status === 403 && isExpiredSignedUrl(error);
};
/**
 * Downloads the given message. Throws an error if it's not a media message
 */
export const downloadMediaMessage = async (message, type, options, ctx) => {
    const result = await downloadMsg().catch(async (error) => {
        // the media fetch throws a Boom, which carries the HTTP status on output.statusCode
        const status = error?.output?.statusCode ?? error?.status;
        if (ctx && reuploadRequired(error)) {
            ctx.logger.info({ ...messageLogFields(message.key) }, 'sending reupload media request...');
            // request reupload
            message = await ctx.reuploadRequest(message);
            const result = await downloadMsg();
            return result;
        }
        throw error;
    });
    return result;
    async function downloadMsg() {
        const mContent = extractMessageContent(message.message);
        if (!mContent) {
            throw new Boom('No message present', { statusCode: 400, data: message });
        }
        const contentType = getContentType(mContent);
        let mediaType = contentType?.replace('Message', '');
        const media = mContent[contentType];
        // a sticker pack ZIP has directPath but no url, and its thumbnail must not hijack the download
        const isStickerPack = contentType === 'stickerPackMessage';
        if (!media || typeof media !== 'object' || (!isStickerPack && !('url' in media) && !('thumbnailDirectPath' in media)) || (isStickerPack && !media.directPath)) {
            throw new Boom(`"${contentType}" message is not a media message`);
        }
        let download;
        if (isStickerPack) {
            download = media;
            mediaType = 'sticker-pack';
        }
        else if ('thumbnailDirectPath' in media && !('url' in media)) {
            download = {
                directPath: media.thumbnailDirectPath,
                mediaKey: media.mediaKey
            };
            mediaType = 'thumbnail-link';
        }
        else {
            download = media;
        }
        const stream = await downloadContentFromMessage(download, mediaType, options);
        if (type === 'buffer') {
            const bufferArray = [];
            for await (const chunk of stream) {
                bufferArray.push(chunk);
            }
            return Buffer.concat(bufferArray);
        }
        return stream;
    }
};
/** Checks whether the given message is a media message; if it is returns the inner content */
export const assertMediaContent = (content) => {
    content = extractMessageContent(content);
    const mediaContent = content?.documentMessage ||
        content?.imageMessage ||
        content?.videoMessage ||
        content?.audioMessage ||
        content?.stickerMessage;
    if (!mediaContent) {
        throw new Boom('given message is not a media message', { statusCode: 400, data: content });
    }
    return mediaContent;
};
