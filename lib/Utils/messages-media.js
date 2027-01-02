import { Boom } from '@hapi/boom';
import { execFile } from 'child_process';
import * as Crypto from 'crypto';
import { once } from 'events';
import { createReadStream, createWriteStream, promises as fs, WriteStream } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { proto } from 'protococktail';
import { PassThrough, pipeline, Readable, Transform } from 'stream';
import { URL } from 'url';
import { DEFAULT_ORIGIN, MEDIA_HKDF_INFO_OVERRIDES, MEDIA_HKDF_KEY_MAPPING, MEDIA_PATH_MAP } from '../Defaults/index.js';
import { getBinaryNodeChild, getBinaryNodeChildBuffer, jidNormalizedUser } from '../WABinary/index.js';
import { bufferSource, fileSource, newMp4BoxBudget, readAudioDuration, readMp4BoxData, readMp4Boxes, readMp4TimedHeader } from './audio-duration.js';
import { aesDecryptGCM, aesEncryptGCM, hkdf } from './crypto.js';
import { generateMessageIDV2 } from './generics.js';
import { describeError } from './log-fields.js';
import { getImageProcessingLibrary } from './media-image.js';
const getTmpFilesDirectory = () => tmpdir();
export const hkdfInfoKey = (type) => {
    const override = MEDIA_HKDF_INFO_OVERRIDES[type];
    if (override) {
        return override;
    }
    const hkdfInfo = MEDIA_HKDF_KEY_MAPPING[type];
    return `WhatsApp ${hkdfInfo} Keys`;
};
export const getRawMediaUploadData = async (media, mediaType, logger) => {
    const { stream } = await getStream(media);
    logger?.debug('got stream for raw upload');
    const hasher = Crypto.createHash('sha256');
    const filePath = join(tmpdir(), mediaType + generateMessageIDV2());
    const fileWriteStream = createWriteStream(filePath);
    let fileLength = 0;
    try {
        for await (const data of stream) {
            fileLength += data.length;
            hasher.update(data);
            if (!fileWriteStream.write(data)) {
                await once(fileWriteStream, 'drain');
            }
        }
        fileWriteStream.end();
        await once(fileWriteStream, 'finish');
        stream.destroy();
        const fileSha256 = hasher.digest();
        logger?.debug('hashed data for raw upload');
        return {
            filePath: filePath,
            fileSha256,
            fileLength
        };
    }
    catch (error) {
        fileWriteStream.destroy();
        stream.destroy();
        try {
            await fs.unlink(filePath);
        }
        catch {
            //
        }
        throw error;
    }
};
/** generates all the keys required to encrypt/decrypt & sign a media message */
export async function getMediaKeys(buffer, mediaType) {
    if (!buffer) {
        throw new Boom('Cannot derive from empty media key');
    }
    if (typeof buffer === 'string') {
        buffer = Buffer.from(buffer.replace('data:;base64,', ''), 'base64');
    }
    // expand using HKDF to 112 bytes, also pass in the relevant app info
    const expandedMediaKey = hkdf(buffer, 112, { info: hkdfInfoKey(mediaType) });
    return {
        iv: expandedMediaKey.slice(0, 16),
        cipherKey: expandedMediaKey.slice(16, 48),
        macKey: expandedMediaKey.slice(48, 80)
    };
}
/** Extracts video thumb using FFMPEG */
/** the formats ffmpeg may read. Others, like playlists, can make it open more files than the one it is given */
const FFMPEG_VIDEO_FORMATS = 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,asf,flv,mpeg,mpegts,mpegvideo,m4v,h264,hevc,ogg,gif,dv,mxf,rm,wtv';
/** the first frame takes well under a second, so ffmpeg is stuck if it needs this long */
const FFMPEG_THUMB_TIMEOUT_MS = 60000;
const extractVideoThumb = async (path, destPath, time, size) => new Promise((resolve, reject) => {
    const isLink = /^https?:\/\//i.test(path);
    const args = [
        '-nostdin',
        '-protocol_whitelist',
        isLink ? 'http,https,tcp,tls' : 'file',
        '-format_whitelist',
        FFMPEG_VIDEO_FORMATS,
        '-ss',
        time,
        '-i',
        isLink || path.startsWith('file:') ? path : `file:${path}`,
        '-y',
        '-vf',
        `scale=${size.width}:-1`,
        '-vframes',
        '1',
        '-f',
        'image2',
        destPath
    ];
    execFile('ffmpeg', args, { timeout: FFMPEG_THUMB_TIMEOUT_MS, killSignal: 'SIGKILL' }, err => {
        if (err) {
            reject(err);
        }
        else {
            resolve();
        }
    });
});
/** WebP header bytes needed to tell whether the file is animated */
const WEBP_ANIMATION_HEADER_LENGTH = 21;
/**
 * Same check as WA Web's WAWebWebp.isAnimatedWebp: a RIFF/WEBP file whose first
 * chunk is VP8X, with the animation bit (0x02) set in the VP8X flags byte.
 */
export const isAnimatedWebp = (buffer) => buffer.length >= WEBP_ANIMATION_HEADER_LENGTH &&
    buffer.toString('latin1', 0, 4) === 'RIFF' &&
    buffer.toString('latin1', 8, 12) === 'WEBP' &&
    buffer.toString('latin1', 12, 16) === 'VP8X' &&
    (buffer[20] & 0x02) !== 0;
/** Reads the WebP header of a file on disk and checks it with {@link isAnimatedWebp} */
export const isAnimatedWebpFile = async (filePath) => {
    const file = await fs.open(filePath, 'r');
    try {
        const header = Buffer.alloc(WEBP_ANIMATION_HEADER_LENGTH);
        const { bytesRead } = await file.read(header, 0, header.length, 0);
        return isAnimatedWebp(header.subarray(0, bytesRead));
    }
    finally {
        await file.close();
    }
};
export const extractImageThumb = async (bufferOrFilePath, width = 32) => {
    // TODO: Move entirely to sharp, removing jimp as it supports readable streams
    // This will have positive speed and performance impacts as well as minimizing RAM usage.
    if (bufferOrFilePath instanceof Readable) {
        bufferOrFilePath = await toBuffer(bufferOrFilePath);
    }
    const lib = await getImageProcessingLibrary();
    if ('sharp' in lib && typeof lib.sharp?.default === 'function') {
        const img = lib.sharp.default(bufferOrFilePath);
        const dimensions = await img.metadata();
        const buffer = await img.resize(width).jpeg({ quality: 50 }).toBuffer();
        return {
            buffer,
            original: {
                width: dimensions.width,
                height: dimensions.height
            }
        };
    }
    else if ('jimp' in lib && typeof lib.jimp?.Jimp === 'function') {
        const jimp = await lib.jimp.Jimp.read(bufferOrFilePath);
        const dimensions = {
            width: jimp.width,
            height: jimp.height
        };
        const buffer = await jimp
            .resize({ w: width, mode: lib.jimp.ResizeStrategy.BILINEAR })
            .getBuffer('image/jpeg', { quality: 50 });
        return {
            buffer,
            original: dimensions
        };
    }
    else {
        throw new Boom('No image processing library available');
    }
};
export const encodeBase64EncodedStringForUpload = (b64) => encodeURIComponent(b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/\=+$/, ''));
export const generateProfilePicture = async (mediaUpload, dimensions) => {
    let buffer;
    const { width: w = 640, height: h = 640 } = dimensions || {};
    if (Buffer.isBuffer(mediaUpload)) {
        buffer = mediaUpload;
    }
    else {
        // Use getStream to handle all WAMediaUpload types (Buffer, Stream, URL)
        const { stream } = await getStream(mediaUpload);
        // Convert the resulting stream to a buffer
        buffer = await toBuffer(stream);
    }
    const lib = await getImageProcessingLibrary();
    let img;
    if ('sharp' in lib && typeof lib.sharp?.default === 'function') {
        img = lib.sharp
            .default(buffer)
            .resize(w, h)
            .jpeg({
            quality: 50
        })
            .toBuffer();
    }
    else if ('jimp' in lib && typeof lib.jimp?.Jimp === 'function') {
        const jimp = await lib.jimp.Jimp.read(buffer);
        const min = Math.min(jimp.width, jimp.height);
        const cropped = jimp.crop({ x: 0, y: 0, w: min, h: min });
        img = cropped.resize({ w, h, mode: lib.jimp.ResizeStrategy.BILINEAR }).getBuffer('image/jpeg', { quality: 50 });
    }
    else {
        throw new Boom('No image processing library available');
    }
    return {
        img: await img
    };
};
/** gets the SHA256 of the given media message */
export const mediaMessageSHA256B64 = (message) => {
    const media = Object.values(message)[0];
    return media?.fileSha256 && Buffer.from(media.fileSha256).toString('base64');
};
/** a stream longer than this is not read to the end, and its duration is reported as unknown */
const MAX_AUDIO_STREAM_BYTES = 64 * 1024 * 1024;
/** parse errors from malformed input mean "unknown duration"; I/O errors still reach the caller */
const readAudioDurationSafely = async (source) => {
    try {
        return await readAudioDuration(source);
    }
    catch (error) {
        if (error instanceof RangeError) {
            return undefined;
        }
        throw error;
    }
};
/**
 * Reads the duration in seconds of an Ogg (Opus, Vorbis, FLAC), MP4/M4A, MP3, AAC (ADTS), WAV, AMR or FLAC file
 * from its headers, without decoding it. A file path is read in place, only the parts that are needed;
 * a stream is buffered, and if it runs past 64 MiB it is not read further and the result is undefined.
 * Returns undefined for other formats & files whose duration can't be read.
 */
export async function getAudioDuration(buffer) {
    if (Buffer.isBuffer(buffer)) {
        return readAudioDurationSafely(bufferSource(buffer));
    }
    if (typeof buffer === 'string') {
        const file = await fs.open(buffer, 'r');
        try {
            return await readAudioDurationSafely(await fileSource(file));
        }
        finally {
            await file.close();
        }
    }
    const chunks = [];
    let length = 0;
    for await (const chunk of buffer) {
        const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        length += data.length;
        if (length > MAX_AUDIO_STREAM_BYTES) {
            // leaving the loop early destroys the stream
            return undefined;
        }
        chunks.push(data);
    }
    return readAudioDurationSafely(bufferSource(Buffer.concat(chunks)));
}
/**
  referenced from and modifying https://github.com/wppconnect-team/wa-js/blob/main/src/chat/functions/prepareAudioWaveform.ts
 */
export async function getAudioWaveform(buffer, logger) {
    try {
        // @ts-ignore
        const { default: decoder } = await import('audio-decode');
        let audioData;
        if (Buffer.isBuffer(buffer)) {
            audioData = buffer;
        }
        else if (typeof buffer === 'string') {
            const rStream = createReadStream(buffer);
            audioData = await toBuffer(rStream);
        }
        else {
            audioData = await toBuffer(buffer);
        }
        // audio-decode 2.x returns an AudioBuffer; 3.x and later return { channelData, sampleRate }
        const decoded = await decoder(audioData);
        const rawData = typeof decoded?.getChannelData === 'function' ? decoded.getChannelData(0) : decoded?.channelData?.[0];
        if (!rawData?.length) {
            throw new Error('decoded audio has no channel data');
        }
        const samples = 64; // Number of samples we want to have in our final data set
        const blockSize = Math.floor(rawData.length / samples); // the number of samples in each subdivision
        const filteredData = [];
        for (let i = 0; i < samples; i++) {
            const blockStart = blockSize * i; // the location of the first sample in the block
            let sum = 0;
            for (let j = 0; j < blockSize; j++) {
                sum = sum + Math.abs(rawData[blockStart + j]); // find the sum of all the samples in the block
            }
            filteredData.push(sum / blockSize); // divide the sum by the block size to get the average
        }
        // This guarantees that the largest data point will be set to 1, and the rest of the data will scale proportionally.
        const multiplier = Math.pow(Math.max(...filteredData), -1);
        const normalizedData = filteredData.map(n => n * multiplier);
        // Generate waveform like WhatsApp
        const waveform = new Uint8Array(normalizedData.map(n => Math.floor(100 * n)));
        return waveform;
    }
    catch (e) {
        logger?.debug({ err: describeError(e) }, 'Failed to generate waveform');
    }
}
export const toReadable = (buffer) => {
    const readable = new Readable({ read: () => { } });
    readable.push(buffer);
    readable.push(null);
    return readable;
};
export const toBuffer = async (stream) => {
    const chunks = [];
    for await (const chunk of stream) {
        chunks.push(chunk);
    }
    stream.destroy();
    return Buffer.concat(chunks);
};
export const getStream = async (item, opts) => {
    if (Buffer.isBuffer(item)) {
        return { stream: toReadable(item), type: 'buffer' };
    }
    if ('stream' in item) {
        return { stream: item.stream, type: 'readable' };
    }
    const urlStr = item.url.toString();
    if (urlStr.startsWith('data:')) {
        const buffer = Buffer.from(urlStr.split(',')[1], 'base64');
        return { stream: toReadable(buffer), type: 'buffer' };
    }
    if (urlStr.startsWith('http://') || urlStr.startsWith('https://')) {
        return { stream: await getHttpStream(item.url, opts), type: 'remote' };
    }
    return { stream: createReadStream(item.url), type: 'file' };
};
/** generates a thumbnail for a given media, if required */
export async function generateThumbnail(file, mediaType, options) {
    let thumbnail;
    let originalImageDimensions;
    if (mediaType === 'image') {
        const { buffer, original } = await extractImageThumb(file);
        thumbnail = buffer.toString('base64');
        if (original.width && original.height) {
            originalImageDimensions = {
                width: original.width,
                height: original.height
            };
        }
    }
    else if (mediaType === 'video') {
        const imgFilename = join(getTmpFilesDirectory(), generateMessageIDV2() + '.jpg');
        try {
            await extractVideoThumb(file, imgFilename, '00:00:00', { width: 32, height: 32 });
            const buff = await fs.readFile(imgFilename);
            thumbnail = buff.toString('base64');
            await fs.unlink(imgFilename);
        }
        catch (err) {
            options.logger?.debug({ err: describeError(err) }, 'could not generate video thumb');
        }
    }
    return {
        thumbnail,
        originalImageDimensions
    };
}
/**
 * Reads the duration & display size of an MP4/MOV video from its `moov` box,
 * without loading the file into memory or needing ffmpeg.
 * Returns undefined if the file is not an MP4/MOV or carries neither value.
 */
export async function getVideoMetadata(filePath) {
    const file = await fs.open(filePath, 'r');
    try {
        const source = await fileSource(file);
        const budget = newMp4BoxBudget();
        const moov = (await readMp4Boxes(source, 0, source.size, budget)).find(box => box.type === 'moov');
        if (!moov) {
            return undefined;
        }
        const moovChildren = await readMp4Boxes(source, moov.start, moov.end, budget);
        const metadata = {};
        const mvhd = await readMp4TimedHeader(source, moovChildren.find(box => box.type === 'mvhd'));
        if (mvhd) {
            // WA Web rounds the duration up (WAWebMediaGatherAndSetMetadataNoOpaque)
            const seconds = Math.ceil(mvhd.duration / mvhd.timescale);
            // the proto field is a uint32, which would wrap a larger value from a corrupt v1 box
            if (seconds <= 0xffffffff) {
                metadata.seconds = seconds;
            }
        }
        for (const trak of moovChildren.filter(box => box.type === 'trak')) {
            const trakChildren = await readMp4Boxes(source, trak.start, trak.end, budget);
            const mdia = trakChildren.find(box => box.type === 'mdia');
            const hdlr = mdia && (await readMp4Boxes(source, mdia.start, mdia.end, budget)).find(box => box.type === 'hdlr');
            const tkhd = trakChildren.find(box => box.type === 'tkhd');
            if (!hdlr || !tkhd) {
                continue;
            }
            const handlerType = (await readMp4BoxData(source, hdlr, 12)).toString('latin1', 8, 12);
            if (handlerType !== 'vide') {
                continue;
            }
            const data = await readMp4BoxData(source, tkhd, 96);
            const isV1 = data[0] === 1;
            const matrixOffset = isV1 ? 52 : 40;
            if ((data[0] !== 0 && !isV1) || data.length < matrixOffset + 44) {
                continue;
            }
            // width & height follow the 3x3 matrix, as 16.16 fixed point
            const width = Math.round(data.readUInt32BE(matrixOffset + 36) / 0x10000);
            const height = Math.round(data.readUInt32BE(matrixOffset + 40) / 0x10000);
            if (!width || !height) {
                continue;
            }
            // phones record portrait video as landscape plus a 90/270 degree rotation matrix,
            // which zeroes the matrix's a & d entries; the display size is then the stored one swapped
            const isRotated = data.readInt32BE(matrixOffset) === 0 && data.readInt32BE(matrixOffset + 16) === 0;
            metadata.width = isRotated ? height : width;
            metadata.height = isRotated ? width : height;
            break;
        }
        return metadata.seconds || metadata.width ? metadata : undefined;
    }
    finally {
        await file.close();
    }
}
const normalizeHeadersInit = (headersInit) => {
    if (!headersInit) {
        return {};
    }
    if (Array.isArray(headersInit)) {
        return Object.fromEntries(headersInit);
    }
    if (typeof headersInit.entries === 'function') {
        return Object.fromEntries(headersInit.entries());
    }
    return { ...headersInit };
};
const waitForStreamDrain = (stream) => new Promise((resolve, reject) => {
    if (stream.destroyed) {
        return reject(new Error('Stream destroyed'));
    }
    const onDrain = () => {
        cleanup();
        resolve();
    };
    const onClose = () => {
        cleanup();
        reject(new Error('Stream closed'));
    };
    const onError = (err) => {
        cleanup();
        reject(err);
    };
    const cleanup = () => {
        stream.off('drain', onDrain);
        stream.off('close', onClose);
        stream.off('error', onError);
    };
    stream.once('drain', onDrain);
    stream.once('close', onClose);
    stream.once('error', onError);
});
const isNonRetryableHttpStatus = (err) => {
    const status = err?.output?.statusCode ?? err?.status;
    if (typeof status !== 'number') {
        return false;
    }
    // 408 (timeout) & 429 (rate limit) are transient; other 4xx (400/401/403/404/410/416) are permanent
    return status >= 400 && status < 500 && status !== 408 && status !== 429;
};
/**
 * Decrypts and downloads an AES256-CBC encrypted file given the keys.
 * Assumes the SHA256 of the plaintext is appended to the end of the ciphertext
 *
 * stablebail 1.3.0 (@dnuzi/baileys 0.1.6 port): stream beech mein toote to
 * download FAIL nahi hota — Range header se tooti hui jagah se resume hota
 * hai, AES-CBC ka state aakhri cipher block ko IV bana kar joda jata hai,
 * aur aakhri plaintext block rok kar PKCS#7 padding saaf utaari jati hai.
 * Isi liye 1.8GB+ media bhi poora utar aata hai. (Purana 1.0.3 wala
 * error-forward is design mein shamil hai: na-qabil-e-resume ghalti par
 * output stream destroy ho jata hai aur caller ko error milta hai.)
 * */
const MAX_MEDIA_REDIRECTS = 5;
const MAX_DEFAULT_REDIRECTS = 20;
const isFetchDispatcher = (agent) => typeof agent?.dispatch === 'function';
const getHttpStreamWithNodeHttp = async (url, options) => {
    const { agent, isAllowedRedirect } = options;
    let current = new URL(url.toString());
    const initialOrigin = current.origin;
    const maxRedirects = isAllowedRedirect ? MAX_MEDIA_REDIRECTS : MAX_DEFAULT_REDIRECTS;
    for (let redirects = 0;; redirects++) {
        if (current.protocol !== 'https:' && current.protocol !== 'http:') {
            throw new Boom(`Unsupported protocol in ${current.protocol}`, { statusCode: 400, data: { url } });
        }
        const headers = new Headers(options.headers);
        if (current.origin !== initialOrigin) {
            // credentials are for the original host only
            headers.delete('authorization');
            headers.delete('cookie');
            headers.delete('proxy-authorization');
        }
        const requestHeaders = {};
        headers.forEach((value, key) => {
            requestHeaders[key] = value;
        });
        const httpModule = current.protocol === 'https:' ? await import('https') : await import('http');
        const res = await new Promise((resolve, reject) => {
            let settled = false;
            let responseRef;
            const request = httpModule.request(current, {
                method: 'GET',
                headers: requestHeaders,
                agent,
                signal: options.signal ?? undefined
            }, response => {
                settled = true;
                responseRef = response;
                response.on('close', () => {
                    if (!response.complete) {
                        request.destroy();
                    }
                });
                resolve(response);
            });
            request.on('error', err => {
                if (!settled) {
                    settled = true;
                    reject(err);
                }
                else if (responseRef && !responseRef.destroyed) {
                    responseRef.destroy(err);
                }
            });
            request.on('close', () => {
                if (!settled) {
                    settled = true;
                    reject(new Boom('Media request closed without a response', { statusCode: 502 }));
                }
            });
            request.end();
        });
        const status = res.statusCode ?? 0;
        const locationHeader = res.headers.location;
        const location = Array.isArray(locationHeader) ? locationHeader[0] : locationHeader;
        // only fetch's redirect statuses; a 304 with a Location is not a redirect
        if ([301, 302, 303, 307, 308].includes(status) && location) {
            res.resume();
            const next = new URL(location, current);
            if (redirects >= maxRedirects || (isAllowedRedirect && !isAllowedRedirect(next))) {
                throw new Boom(isAllowedRedirect ? 'Media redirect is not allowed' : `Too many redirects fetching ${url}`, {
                    statusCode: 400,
                    data: { url: next.host }
                });
            }
            current = next;
            continue;
        }
        if (status < 200 || status >= 300) {
            res.resume();
            // Boom only accepts error status codes (400+); report other non-2xx statuses (e.g. 304) as 502
            throw new Boom(`Failed to fetch stream from ${url}`, {
                statusCode: status >= 400 ? status : 502,
                data: { url, status }
            });
        }
        const expectedLength = res.headers['content-length'] !== undefined ? Number(res.headers['content-length']) : undefined;
        res._httpStatusCode = status;
        res._expectedLength = Number.isFinite(expectedLength) ? expectedLength : undefined;
        res._contentRange = res.headers['content-range'] ?? null;
        res._aborted = false;
        const idleTimeoutMs = typeof options.timeout === 'number' ? options.timeout : 60000;
        if (idleTimeoutMs > 0) {
            res.setTimeout(idleTimeoutMs, () => {
                res.destroy(new Boom(`Download stalled (no data for ${idleTimeoutMs}ms)`, { statusCode: 408, data: { url } }));
            });
        }
        res.once('aborted', () => { res._aborted = true; });
        return res;
    }
};
export const getHttpStream = async (url, options = {}) => {
    const { isAllowedRedirect, agent } = options;
    if (agent && !isFetchDispatcher(agent)) {
        return getHttpStreamWithNodeHttp(url, { ...options, agent });
    }
    const dispatcher = options.dispatcher ?? (isFetchDispatcher(agent) ? agent : undefined);
    let current = new URL(url.toString());
    const initialOrigin = current.origin;
    let response;
    for (let redirects = 0;; redirects++) {
        const headers = new Headers(options.headers);
        if (current.origin !== initialOrigin) {
            // credentials are for the original host only
            headers.delete('authorization');
            headers.delete('cookie');
            headers.delete('proxy-authorization');
        }
        response = await fetch(current.toString(), {
            dispatcher,
            method: 'GET',
            headers,
            signal: options.signal,
            redirect: isAllowedRedirect ? 'manual' : 'follow'
        });
        const location = response.headers.get('location');
        // only fetch's redirect statuses; a 304 with a Location is not a redirect
        if (!isAllowedRedirect || ![301, 302, 303, 307, 308].includes(response.status) || !location) {
            break;
        }
        await response.body?.cancel();
        const next = new URL(location, current);
        if (redirects >= MAX_MEDIA_REDIRECTS || !isAllowedRedirect(next)) {
            throw new Boom('Media redirect is not allowed', { statusCode: 400, data: { url: next.host } });
        }
        current = next;
    }
    if (!response.ok) {
        throw new Boom(`Failed to fetch stream from ${url}`, { statusCode: response.status, data: { url } });
    }
    // @ts-ignore Node18+ Readable.fromWeb exists
    const stream = response.body instanceof Readable ? response.body : Readable.fromWeb(response.body);
    stream._httpStatusCode = response.status;
    const len = response.headers.get('content-length');
    stream._expectedLength = len ? Number(len) : undefined;
    stream._contentRange = response.headers.get('content-range');
    stream._aborted = false;
    return stream;
};
export const encryptedStream = async (media, mediaType, { logger, saveOriginalFileIfRequired, opts, mediaKey: providedMediaKey } = {}) => {
    const { stream, type } = await getStream(media, opts);
    logger?.debug('fetched media stream');
    // a sticker pack thumbnail reuses the pack's key (the proto carries only one)
    const mediaKey = providedMediaKey ? Buffer.from(providedMediaKey) : Crypto.randomBytes(32);
    const { cipherKey, iv, macKey } = await getMediaKeys(mediaKey, mediaType);
    const encFilePath = join(getTmpFilesDirectory(), mediaType + generateMessageIDV2() + '-enc');
    const encFileWriteStream = createWriteStream(encFilePath);
    let originalFileStream;
    let originalFilePath;
    if (saveOriginalFileIfRequired) {
        originalFilePath = join(getTmpFilesDirectory(), mediaType + generateMessageIDV2() + '-original');
        originalFileStream = createWriteStream(originalFilePath);
    }
    let fileLength = 0;
    const aes = Crypto.createCipheriv('aes-256-cbc', cipherKey, iv);
    const hmac = Crypto.createHmac('sha256', macKey).update(iv);
    const sha256Plain = Crypto.createHash('sha256');
    const sha256Enc = Crypto.createHash('sha256');
    const onChunk = async (buff) => {
        sha256Enc.update(buff);
        hmac.update(buff);
        // Handle backpressure: if write returns false, wait for drain
        if (!encFileWriteStream.write(buff)) {
            await once(encFileWriteStream, 'drain');
        }
    };
    try {
        for await (const data of stream) {
            fileLength += data.length;
            if (type === 'remote' &&
                opts?.maxContentLength &&
                fileLength + data.length > opts.maxContentLength) {
                throw new Boom(`content length exceeded when encrypting "${type}"`, {
                    data: { media, type }
                });
            }
            if (originalFileStream) {
                if (!originalFileStream.write(data)) {
                    await once(originalFileStream, 'drain');
                }
            }
            sha256Plain.update(data);
            await onChunk(aes.update(data));
        }
        await onChunk(aes.final());
        const mac = hmac.digest().slice(0, 10);
        sha256Enc.update(mac);
        const fileSha256 = sha256Plain.digest();
        const fileEncSha256 = sha256Enc.digest();
        encFileWriteStream.write(mac);
        const encFinishPromise = once(encFileWriteStream, 'finish');
        const originalFinishPromise = originalFileStream ? once(originalFileStream, 'finish') : Promise.resolve();
        encFileWriteStream.end();
        originalFileStream?.end?.();
        stream.destroy();
        // Wait for write streams to fully flush to disk
        // This helps reduce memory pressure by allowing OS to release buffers
        await encFinishPromise;
        await originalFinishPromise;
        logger?.debug('encrypted data successfully');
        return {
            mediaKey,
            originalFilePath,
            encFilePath,
            mac,
            fileEncSha256,
            fileSha256,
            fileLength
        };
    }
    catch (error) {
        // destroy all streams with error
        encFileWriteStream.destroy();
        originalFileStream?.destroy?.();
        aes.destroy();
        hmac.destroy();
        sha256Plain.destroy();
        sha256Enc.destroy();
        stream.destroy();
        try {
            await fs.unlink(encFilePath);
            if (originalFilePath) {
                await fs.unlink(originalFilePath);
            }
        }
        catch (err) {
            logger?.error({ err: describeError(err) }, 'failed deleting tmp files');
        }
        throw error;
    }
};
export const DEF_MEDIA_HOST = 'mmg.whatsapp.net';
const AES_CHUNK_SIZE = 16;
const toSmallestChunkSize = (num) => {
    return Math.floor(num / AES_CHUNK_SIZE) * AES_CHUNK_SIZE;
};
const invalidMediaUrl = (message) => new Boom(message, { statusCode: 400 });
export const getUrlFromDirectPath = (directPath, host = DEF_MEDIA_HOST) => {
    // directPath comes from the message. It must be a path, or it could change the
    // host the request goes to (for example "@attacker.example/x" or ".attacker.example/x").
    if (typeof directPath !== 'string' || !directPath.startsWith('/') || directPath.startsWith('//')) {
        throw invalidMediaUrl('Invalid media directPath');
    }
    const url = `https://${host}${directPath}`;
    let parsed;
    let expectedHost;
    try {
        parsed = new URL(url);
        expectedHost = new URL(`https://${host}`).host;
    }
    catch {
        throw invalidMediaUrl('Invalid media URL');
    }
    if (parsed.protocol !== 'https:' || parsed.host !== expectedHost) {
        throw invalidMediaUrl('Invalid media URL');
    }
    return url;
};
// Some media messages (stickers, voice notes, images) carry a `url` on `a.whatsapp.net`,
// which doesn't resolve. Their `directPath` is valid, so it must go to the default host.
const PLACEHOLDER_MEDIA_HOST = 'a.whatsapp.net';
const MEDIA_HOST_DOMAIN = 'whatsapp.net';
/** Whether a host may serve WhatsApp media. Only WhatsApp's own domain is accepted. */
export const isWhatsAppMediaHost = (host) => {
    const hostname = host.toLowerCase();
    return hostname !== PLACEHOLDER_MEDIA_HOST && hostname.endsWith(`.${MEDIA_HOST_DOMAIN}`);
};
/**
 * Parses a media URL carried by a message and returns it only if it is an https URL
 * on a WhatsApp media host, with no port and no credentials.
 * Message content is controlled by the sender, so anything else is ignored.
 */
const parseTrustedMediaUrl = (url, trustedHost) => {
    if (!url)
        return undefined;
    try {
        const parsed = new URL(url);
        if (parsed.protocol !== 'https:' ||
            parsed.port ||
            parsed.username ||
            parsed.password ||
            (!isWhatsAppMediaHost(parsed.hostname) && parsed.host !== trustedHost)) {
            return undefined;
        }
        return parsed;
    }
    catch {
        return undefined;
    }
};
export const downloadContentFromMessage = async ({ mediaKey, directPath, url }, type, opts = {}) => {
    // Host: explicit opt > WhatsApp media host parsed from `url` > DEF_MEDIA_HOST.
    // `url` and `directPath` come from the sender, so neither may pick an arbitrary host.
    // a host the caller passed explicitly (for example its own upload host) is trusted too
    const trustedUrl = parseTrustedMediaUrl(url, opts.host);
    let downloadUrl;
    if (directPath) {
        downloadUrl = getUrlFromDirectPath(directPath, opts.host ?? trustedUrl?.host);
    }
    else if (url) {
        if (!trustedUrl) {
            throw invalidMediaUrl('Media URL is not on a WhatsApp media host');
        }
        downloadUrl = trustedUrl.toString();
    }
    if (!downloadUrl) {
        throw invalidMediaUrl('No valid media URL or directPath present in message');
    }
    const keys = await getMediaKeys(mediaKey, type);
    return downloadEncryptedContent(downloadUrl, keys, opts);
};
const MEDIA_MAC_LENGTH = 10;
/**
 * Decrypts and downloads an AES256-CBC encrypted file given the keys.
 * Resumable: a dropped connection resumes with a Range request from the
 * last complete cipher block (CBC state restored from that block), a
 * server that ignores Range is skipped forward, truncated bodies are
 * detected, and stalls time out. On a full download with `macKey`, the
 * trailing 10-byte HMAC is verified before the stream ends; range
 * downloads cannot check the MAC. Redirects must stay on the initial
 * host or a WhatsApp media host.
 */
export const downloadEncryptedContent = async (downloadUrl, { cipherKey, iv, macKey }, { startByte, endByte, options, agent, maxRetries = 8 } = {}) => {
    let bytesFetched = 0;
    let startChunk = 0;
    let firstBlockIsIV = false;
    // if a start byte is specified -- then we need to fetch the previous chunk as that will form the IV
    if (startByte) {
        const chunk = toSmallestChunkSize(startByte || 0);
        if (chunk) {
            startChunk = chunk - AES_CHUNK_SIZE;
            bytesFetched = chunk;
            firstBlockIsIV = true;
        }
    }
    const endChunk = endByte ? toSmallestChunkSize(endByte || 0) + AES_CHUNK_SIZE : undefined;
    const baseHeaders = {
        ...normalizeHeadersInit(options?.headers),
        Origin: DEFAULT_ORIGIN
    };
    const initialHost = new URL(downloadUrl).host;
    const isAllowedRedirect = next => next.protocol === 'https:' && !next.username && !next.password &&
        (next.host === initialHost || (!next.port && isWhatsAppMediaHost(next.hostname)));
    const callerRange = Object.keys(baseHeaders).some(name => name.toLowerCase() === 'range');
    const hmac = !startByte && !endByte && !callerRange && macKey
        ? Crypto.createHmac('sha256', macKey).update(iv)
        : undefined;
    const makeRequestHeaders = (offset) => {
        const headers = { ...baseHeaders };
        if (offset > 0 || endChunk) {
            headers.Range = `bytes=${offset}-`;
            if (endChunk) {
                headers.Range += endChunk;
            }
        }
        return headers;
    };
    // Open the initial request eagerly so callers awaiting
    // downloadContentFromMessage receive HTTP 404/410 errors immediately
    // (downloadMediaMessage ka reupload flow isi par chalta hai)
    let initialStream = await getHttpStream(downloadUrl, {
        ...(options || {}),
        ...(agent ? { agent } : {}),
        headers: makeRequestHeaders(startChunk),
        isAllowedRedirect
    });
    const output = new PassThrough();
    let activeFetched = initialStream;
    const pushBytes = async (bytes) => {
        if (!bytes || bytes.length === 0 || output.destroyed) {
            return;
        }
        let outSlice = bytes;
        if (startByte || endByte) {
            const start = bytesFetched >= startByte ? undefined : Math.max(startByte - bytesFetched, 0);
            const end = bytesFetched + bytes.length < endByte ? undefined : Math.max(endByte - bytesFetched, 0);
            outSlice = bytes.subarray(start, end);
            bytesFetched += bytes.length;
        }
        if (outSlice.length > 0 && !output.write(outSlice)) {
            await waitForStreamDrain(output);
        }
    };
    output.once('close', () => {
        if (activeFetched && !activeFetched.destroyed) {
            activeFetched.destroy();
        }
    });
    (async () => {
        let currentOffset = startChunk;
        let needFirstBlockIV = firstBlockIsIV;
        let aes = null;
        let lastCipherBlock = null;
        let pendingPlainTail = null;
        let remainingBytes = Buffer.alloc(0);
        let retryCount = 0;
        const emitDecrypted = async (plain) => {
            if (!plain || plain.length === 0) {
                return;
            }
            if (endByte) {
                await pushBytes(plain);
                return;
            }
            // Hold back only the very last 16-byte plaintext block until clean EOF so PKCS#7
            // padding can be stripped accurately, while keeping AES-CBC state stateless across resumes.
            const prevTail = pendingPlainTail;
            if (prevTail) {
                await pushBytes(prevTail);
            }
            if (plain.length > AES_CHUNK_SIZE) {
                await pushBytes(plain.subarray(0, plain.length - AES_CHUNK_SIZE));
            }
            pendingPlainTail = Buffer.from(plain.subarray(plain.length - AES_CHUNK_SIZE));
        };
        while (!output.destroyed) {
            let fetched = initialStream;
            initialStream = null;
            let skipBytes = 0;
            try {
                if (!fetched) {
                    const headers = makeRequestHeaders(currentOffset);
                    fetched = await getHttpStream(downloadUrl, { ...(options || {}), ...(agent ? { agent } : {}), headers, isAllowedRedirect });
                    activeFetched = fetched;
                    // server ne Range ignore karke poori file bhej di (200) —
                    // pehle se aaye hue bytes dobara na likho, skip kar do
                    if (currentOffset > 0 && fetched._httpStatusCode === 200) {
                        skipBytes = currentOffset;
                    }
                }
                let respBytes = 0;
                for await (let chunk of fetched) {
                    if (output.destroyed) {
                        fetched.destroy();
                        return;
                    }
                    if (!Buffer.isBuffer(chunk)) {
                        chunk = Buffer.from(chunk);
                    }
                    respBytes += chunk.length;
                    if (skipBytes > 0) {
                        if (chunk.length <= skipBytes) {
                            skipBytes -= chunk.length;
                            continue;
                        }
                        chunk = chunk.subarray(skipBytes);
                        skipBytes = 0;
                    }
                    let data = remainingBytes.length ? Buffer.concat([remainingBytes, chunk]) : chunk;
                    const decryptLength = toSmallestChunkSize(data.length);
                    remainingBytes = Buffer.from(data.subarray(decryptLength));
                    data = data.subarray(0, decryptLength);
                    if (data.length > 0) {
                        retryCount = 0;
                        if (!aes) {
                            let ivValue = iv;
                            if (needFirstBlockIV) {
                                ivValue = data.subarray(0, AES_CHUNK_SIZE);
                                data = data.subarray(AES_CHUNK_SIZE);
                                currentOffset += AES_CHUNK_SIZE;
                                needFirstBlockIV = false;
                            }
                            aes = Crypto.createDecipheriv('aes-256-cbc', cipherKey, ivValue);
                            aes.setAutoPadding(false);
                        }
                        if (data.length > 0) {
                            lastCipherBlock = Buffer.from(data.subarray(data.length - AES_CHUNK_SIZE));
                            currentOffset += data.length;
                            hmac?.update(data);
                            await emitDecrypted(aes.update(data));
                        }
                    }
                }
                if (fetched._aborted ||
                    fetched.complete === false ||
                    (Number.isFinite(fetched._expectedLength) && respBytes < fetched._expectedLength)) {
                    throw new Boom(`Download truncated at ${respBytes} of ${fetched._expectedLength ?? '?'} bytes`, {
                        statusCode: 503
                    });
                }
                if (!aes) {
                    throw new Boom('Media download stream ended with insufficient data to decrypt', { statusCode: 416 });
                }
                if (hmac) {
                    if (remainingBytes.length !== MEDIA_MAC_LENGTH) {
                        throw new Boom('Media file is truncated or malformed', { statusCode: 400 });
                    }
                    const expectedMac = hmac.digest().subarray(0, MEDIA_MAC_LENGTH);
                    if (!Crypto.timingSafeEqual(expectedMac, remainingBytes)) {
                        throw new Boom('Media MAC mismatch', { statusCode: 400 });
                    }
                }
                const finalRemainder = aes.final();
                if (finalRemainder?.length) {
                    await emitDecrypted(finalRemainder);
                }
                const finalTail = pendingPlainTail;
                if (!endByte && finalTail) {
                    const padLen = finalTail[finalTail.length - 1];
                    if (padLen < 1 || padLen > AES_CHUNK_SIZE) {
                        throw new Boom('Invalid PKCS#7 padding at end of encrypted media', { statusCode: 500 });
                    }
                    for (let i = finalTail.length - padLen; i < finalTail.length; i++) {
                        if (finalTail[i] !== padLen) {
                            throw new Boom('Invalid PKCS#7 padding bytes at end of encrypted media', { statusCode: 500 });
                        }
                    }
                    const unpadded = finalTail.subarray(0, finalTail.length - padLen);
                    if (unpadded.length > 0) {
                        await pushBytes(unpadded);
                    }
                }
                output.end();
                return;
            }
            catch (err) {
                if (fetched && !fetched.destroyed) {
                    fetched.destroy();
                }
                if (output.destroyed) {
                    return;
                }
                if (options?.signal?.aborted || isNonRetryableHttpStatus(err) || retryCount >= maxRetries) {
                    output.destroy(err);
                    return;
                }
                retryCount += 1;
                remainingBytes = Buffer.alloc(0);
                if (lastCipherBlock) {
                    // CBC resume: pichla cipher block hi agla IV hai
                    aes = Crypto.createDecipheriv('aes-256-cbc', cipherKey, lastCipherBlock);
                    aes.setAutoPadding(false);
                    needFirstBlockIV = false;
                }
                else {
                    aes = null;
                }
                const backoffMs = Math.min(500 * retryCount, 3000);
                await new Promise(resolve => setTimeout(resolve, backoffMs));
            }
        }
    })().catch(err => {
        if (!output.destroyed) {
            output.destroy(err);
        }
    });
    return output;
};
export function extensionForMediaMessage(message) {
    const getExtension = (mimetype) => mimetype.split(';')[0]?.split('/')[1];
    const type = Object.keys(message)[0];
    let extension;
    if (type === 'locationMessage' || type === 'liveLocationMessage' || type === 'productMessage') {
        extension = '.jpeg';
    }
    else {
        const messageContent = message[type];
        extension = getExtension(messageContent.mimetype);
    }
    return extension;
}
const isNodeRuntime = () => {
    return (typeof process !== 'undefined' &&
        process.versions?.node !== null &&
        typeof process.versions.bun === 'undefined' &&
        typeof globalThis.Deno === 'undefined');
};
// A node socket timeout fires after this long without network activity, so it ends an upload
// to a host that went silent but not a large upload that is still moving. Without it a stalled
// host kept sendMessage pending forever and the next host was never tried.
const DEFAULT_UPLOAD_IDLE_TIMEOUT_MS = 60000;
export const uploadWithNodeHttp = async ({ url, filePath, headers, timeoutMs = DEFAULT_UPLOAD_IDLE_TIMEOUT_MS, agent }, redirectCount = 0) => {
    if (redirectCount > 5) {
        throw new Error('Too many redirects');
    }
    const parsedUrl = new URL(url);
    const httpModule = parsedUrl.protocol === 'https:' ? await import('https') : await import('http');
    // Get file size for Content-Length header (required for Node.js streaming)
    const fileStats = await fs.stat(filePath);
    const fileSize = fileStats.size;
    return new Promise((resolve, reject) => {
        const req = httpModule.request({
            hostname: parsedUrl.hostname,
            port: parsedUrl.port || (parsedUrl.protocol === 'https:' ? 443 : 80),
            path: parsedUrl.pathname + parsedUrl.search,
            method: 'POST',
            headers: {
                ...headers,
                'Content-Length': fileSize
            },
            agent,
            timeout: timeoutMs
        }, res => {
            // Handle redirects (3xx)
            if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                res.resume(); // Consume response to free resources
                const newUrl = new URL(res.headers.location, url).toString();
                resolve(uploadWithNodeHttp({
                    url: newUrl,
                    filePath,
                    headers,
                    timeoutMs,
                    agent
                }, redirectCount + 1));
                return;
            }
            let body = '';
            res.on('data', chunk => (body += chunk));
            res.on('end', () => {
                try {
                    resolve(JSON.parse(body));
                }
                catch {
                    resolve(undefined);
                }
            });
        });
        req.on('error', reject);
        req.on('timeout', () => {
            req.destroy();
            reject(new Error('Upload timeout'));
        });
        const stream = createReadStream(filePath);
        // pipe() leaves the source open when the request closes early (timeout, error), so a
        // stalled upload would keep its file descriptor and buffered data
        req.on('close', () => {
            if (!stream.readableEnded) {
                stream.destroy();
            }
        });
        stream.pipe(req);
        stream.on('error', err => {
            req.destroy();
            reject(err);
        });
    });
};
const uploadWithFetch = async ({ url, filePath, headers, timeoutMs, agent }) => {
    // Convert Node.js Readable to Web ReadableStream
    const nodeStream = createReadStream(filePath);
    const webStream = Readable.toWeb(nodeStream);
    // Native fetch only accepts Undici-style dispatchers, not generic https Agents.
    const dispatcher = typeof agent?.dispatch === 'function' ? agent : undefined;
    const response = await fetch(url, {
        ...(dispatcher ? { dispatcher } : {}),
        method: 'POST',
        body: webStream,
        headers,
        duplex: 'half',
        signal: timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined
    });
    try {
        return (await response.json());
    }
    catch {
        return undefined;
    }
};
/**
 * Uploads media to WhatsApp servers.
 *
 * ## Why we have two upload implementations:
 *
 * Node.js's native `fetch` (powered by undici) has a known bug where it buffers
 * the entire request body in memory before sending, even when using streams.
 * This causes memory issues with large files (e.g., 1GB file = 1GB+ memory usage).
 * See: https://github.com/nodejs/undici/issues/4058
 *
 * Other runtimes (Bun, Deno, browsers) correctly stream the request body without
 * buffering, so we can use the web-standard Fetch API there.
 *
 * ## Future considerations:
 * Once the undici bug is fixed, we can simplify this to use only the Fetch API
 * across all runtimes. Monitor the GitHub issue for updates.
 */
const uploadMedia = async (params, logger) => {
    if (isNodeRuntime()) {
        logger?.debug('Using Node.js https module for upload (avoids undici buffering bug)');
        return uploadWithNodeHttp(params);
    }
    else {
        logger?.debug('Using web-standard Fetch API for upload');
        return uploadWithFetch(params);
    }
};
// Same mapping as WA Web (WAWebMmsMediaTypes): channel documents keep /mms/document.
const NEWSLETTER_MEDIA_PATHS = {
    audio: '/newsletter/newsletter-audio',
    gif: '/newsletter/newsletter-gif',
    image: '/newsletter/newsletter-image',
    ptt: '/newsletter/newsletter-ptt',
    ptv: '/newsletter/newsletter-ptv',
    sticker: '/newsletter/newsletter-sticker',
    video: '/newsletter/newsletter-video'
};
// WA Web only asks the server to generate thumbnails for channel images and videos
// (WAWebMediaGatingUtils.isThumbnailGenerationOnServerEnabledForMediaType), not for gifs or PTVs.
const NEWSLETTER_SERVER_THUMB_MEDIA_TYPES = new Set(['image', 'video']);
export const getWAUploadToServer = ({ customUploadHosts, fetchAgent, logger, options }, refreshMediaConn) => {
    return async (filePath, { mediaType, fileEncSha256B64, timeoutMs, newsletter }) => {
        // send a query JSON to obtain the url & auth token to upload our media
        let uploadInfo = await refreshMediaConn(false);
        let urls;
        const hosts = [...customUploadHosts, ...uploadInfo.hosts];
        const mediaPath = (newsletter ? NEWSLETTER_MEDIA_PATHS[mediaType] : undefined) ?? MEDIA_PATH_MAP[mediaType];
        fileEncSha256B64 = encodeBase64EncodedStringForUpload(fileEncSha256B64);
        // Prepare common headers
        const customHeaders = (() => {
            const hdrs = options?.headers;
            if (!hdrs)
                return {};
            return Array.isArray(hdrs) ? Object.fromEntries(hdrs) : hdrs;
        })();
        const headers = {
            ...customHeaders,
            'Content-Type': 'application/octet-stream',
            Origin: DEFAULT_ORIGIN
        };
        for (const { hostname } of hosts) {
            logger.debug(`uploading to "${hostname}"`);
            const auth = encodeURIComponent(uploadInfo.auth);
            const serverThumb = newsletter && NEWSLETTER_SERVER_THUMB_MEDIA_TYPES.has(mediaType) ? '&server_thumb_gen=1' : '';
            const url = `https://${hostname}${mediaPath}/${fileEncSha256B64}?auth=${auth}&token=${fileEncSha256B64}${serverThumb}`;
            let result;
            try {
                result = await uploadMedia({
                    url,
                    filePath,
                    headers,
                    timeoutMs,
                    agent: fetchAgent
                }, logger);
                if (result?.url || result?.direct_path) {
                    urls = {
                        mediaUrl: result.url,
                        directPath: result.direct_path,
                        meta_hmac: result.meta_hmac,
                        fbid: result.fbid,
                        ts: result.ts,
                        ...(typeof result.handle === 'string' && result.handle ? { handle: result.handle } : {}),
                        ...(result.thumbnail_info?.thumbnail_direct_path
                            ? {
                                thumbnailDirectPath: result.thumbnail_info.thumbnail_direct_path,
                                thumbnailSha256: result.thumbnail_info.thumbnail_sha256
                            }
                            : {})
                    };
                    break;
                }
                else {
                    uploadInfo = await refreshMediaConn(true);
                    throw new Error(`upload failed, reason: ${JSON.stringify(result)}`);
                }
            }
            catch (error) {
                const isLast = hostname === hosts[uploadInfo.hosts.length - 1]?.hostname;
                logger.warn({ err: describeError(error), hostname, isLast }, `Error in uploading to ${hostname} ${isLast ? '' : ', retrying...'}`);
            }
        }
        if (!urls) {
            throw new Boom('Media upload failed on all hosts', { statusCode: 500 });
        }
        return urls;
    };
};
const getMediaRetryKey = (mediaKey) => {
    // a message stored as JSON carries the media key as base64, which getMediaKeys also accepts
    if (typeof mediaKey === 'string') {
        mediaKey = Buffer.from(mediaKey.replace('data:;base64,', ''), 'base64');
    }
    return hkdf(mediaKey, 32, { info: 'WhatsApp Media Retry Notification' });
};
/**
 * Generate a binary node that will request the phone to re-upload the media & return the newly uploaded URL
 */
export const encryptMediaRetryRequest = (key, mediaKey, meId) => {
    const recp = { stanzaId: key.id };
    const recpBuffer = proto.ServerErrorReceipt.encode(recp).finish();
    const iv = Crypto.randomBytes(12);
    const retryKey = getMediaRetryKey(mediaKey);
    const ciphertext = aesEncryptGCM(recpBuffer, retryKey, iv, Buffer.from(key.id));
    const req = {
        tag: 'receipt',
        attrs: {
            id: key.id,
            to: jidNormalizedUser(meId),
            type: 'server-error'
        },
        content: [
            // this encrypt node is actually pretty useless
            // the media is returned even without this node
            // keeping it here to maintain parity with WA Web
            {
                tag: 'encrypt',
                attrs: {},
                content: [
                    { tag: 'enc_p', attrs: {}, content: ciphertext },
                    { tag: 'enc_iv', attrs: {}, content: iv }
                ]
            },
            {
                tag: 'rmr',
                attrs: {
                    jid: key.remoteJid,
                    from_me: (!!key.fromMe).toString(),
                    // @ts-ignore
                    participant: key.participant || undefined
                }
            }
        ]
    };
    return req;
};
export const decodeMediaRetryNode = (node) => {
    const rmrNode = getBinaryNodeChild(node, 'rmr');
    const event = {
        key: {
            id: node.attrs.id,
            remoteJid: rmrNode.attrs.jid,
            fromMe: rmrNode.attrs.from_me === 'true',
            participant: rmrNode.attrs.participant
        }
    };
    const errorNode = getBinaryNodeChild(node, 'error');
    if (errorNode) {
        const errorCode = +errorNode.attrs.code;
        event.error = new Boom(`Failed to re-upload media (${errorCode})`, {
            data: errorNode.attrs,
            statusCode: getStatusCodeForMediaRetry(errorCode)
        });
    }
    else {
        const encryptedInfoNode = getBinaryNodeChild(node, 'encrypt');
        const ciphertext = getBinaryNodeChildBuffer(encryptedInfoNode, 'enc_p');
        const iv = getBinaryNodeChildBuffer(encryptedInfoNode, 'enc_iv');
        if (ciphertext && iv) {
            event.media = { ciphertext, iv };
        }
        else {
            event.error = new Boom('Failed to re-upload media (missing ciphertext)', { statusCode: 404 });
        }
    }
    return event;
};
export const decryptMediaRetryData = ({ ciphertext, iv }, mediaKey, msgId) => {
    const retryKey = getMediaRetryKey(mediaKey);
    const plaintext = aesDecryptGCM(ciphertext, retryKey, iv, Buffer.from(msgId));
    return proto.MediaRetryNotification.decode(plaintext);
};
export const getStatusCodeForMediaRetry = (code) => 
// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- the cast is required at runtime; eslint disagrees with tsc here
MEDIA_RETRY_STATUS_MAP[code];
const MEDIA_RETRY_STATUS_MAP = {
    [proto.MediaRetryNotification.ResultType.SUCCESS]: 200,
    [proto.MediaRetryNotification.ResultType.DECRYPTION_ERROR]: 412,
    [proto.MediaRetryNotification.ResultType.NOT_FOUND]: 404,
    [proto.MediaRetryNotification.ResultType.GENERAL_ERROR]: 418
};
