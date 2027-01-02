/**
 * Thumbnails are small preview images. Anything larger is not a thumbnail,
 * and invalid base64 must never reach the proto layer: handing it over
 * unchecked can leak unrelated process memory into the outgoing message.
 * Invalid or oversized thumbnails are dropped, never fatal to the message.
 */
export const MAX_THUMBNAIL_BYTES = 256 * 1024;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
/** Strictly decode a base64 string, or return undefined when it is not valid base64. */
export const decodeBase64Strict = (value, maxBytes = MAX_THUMBNAIL_BYTES) => {
    if (typeof value !== 'string') {
        return undefined;
    }
    let text = value.trim();
    const dataUrl = /^data:[^;,]*;base64,/i.exec(text);
    if (dataUrl) {
        text = text.slice(dataUrl[0].length);
    }
    text = text.replace(/\s+/g, '');
    if (!text || text.length % 4 === 1 || !BASE64_RE.test(text)) {
        return undefined;
    }
    // padding, when present, must complete the final group of four
    const padIndex = text.indexOf('=');
    if (padIndex !== -1 && text.length % 4 !== 0) {
        return undefined;
    }
    if (text.length > Math.ceil(maxBytes / 3) * 4 + 4) {
        return undefined;
    }
    const padded = text.padEnd(Math.ceil(text.length / 4) * 4, '=');
    const decoded = Buffer.from(padded, 'base64');
    if (!decoded.length || decoded.length > maxBytes) {
        return undefined;
    }
    // canonical round-trip: rejects non-canonical encodings Node would silently mangle
    if (decoded.toString('base64') !== padded) {
        return undefined;
    }
    return decoded;
};
/**
 * Normalise a caller-supplied thumbnail (Buffer, Uint8Array or base64 string)
 * to a bounded Buffer, or undefined when it is invalid or oversized.
 */
export const sanitizeThumbnail = (value) => {
    if (value === undefined || value === null) {
        return undefined;
    }
    if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
        if (!value.length || value.length > MAX_THUMBNAIL_BYTES) {
            return undefined;
        }
        return Buffer.from(value);
    }
    return decodeBase64Strict(value);
};
/** Drop invalid/oversized jpegThumbnail fields anywhere inside a message object. */
export const sanitizeMessageThumbnails = (node, seen = new Set()) => {
    if (!node || typeof node !== 'object' || seen.has(node)) {
        return node;
    }
    seen.add(node);
    if (Buffer.isBuffer(node) || node instanceof Uint8Array) {
        return node;
    }
    for (const key of Object.keys(node)) {
        if (key === 'jpegThumbnail') {
            const clean = sanitizeThumbnail(node[key]);
            if (clean) {
                node[key] = clean;
            }
            else {
                delete node[key];
            }
        }
        else {
            sanitizeMessageThumbnails(node[key], seen);
        }
    }
    return node;
};
