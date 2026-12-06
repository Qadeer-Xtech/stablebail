import { Boom } from '@hapi/boom'
import { exec } from 'child_process'
import * as Crypto from 'crypto'
import { once } from 'events'
import { createReadStream, createWriteStream, promises as fs, WriteStream } from 'fs'
import type { Agent } from 'https'
import type { IAudioMetadata } from 'music-metadata'
import { tmpdir } from 'os'
import { join } from 'path'
import { PassThrough, Readable } from 'stream'
import { URL } from 'url'
import { proto } from '../../WAProto/index.js'
import { DEFAULT_ORIGIN, MEDIA_HKDF_KEY_MAPPING, MEDIA_PATH_MAP, NEWSLETTER_MEDIA_PATH_MAP, type MediaType } from '../Defaults'
import type {
	BaileysEventMap,
	DownloadableMessage,
	MediaConnInfo,
	MediaDecryptionKeyInfo,
	MessageType,
	SocketConfig,
	WAGenericMediaMessage,
	WAMediaUpload,
	WAMediaUploadFunction,
	WAMessageContent,
	WAMessageKey
} from '../Types'
import { type BinaryNode, getBinaryNodeChild, getBinaryNodeChildBuffer, jidNormalizedUser } from '../WABinary'
import { aesDecryptGCM, aesEncryptGCM, hkdf } from './crypto'
import { generateMessageIDV2 } from './generics'
import type { ILogger } from './logger'

const getTmpFilesDirectory = () => tmpdir()

const getImageProcessingLibrary = async () => {
	//@ts-ignore
	const [jimp, sharp] = await Promise.all([import('jimp').catch(() => {}), import('sharp').catch(() => {})])

	if (sharp) {
		return { sharp }
	}

	if (jimp) {
		return { jimp }
	}

	throw new Boom('No image processing library available')
}

export const hkdfInfoKey = (type: MediaType) => {
	const hkdfInfo = MEDIA_HKDF_KEY_MAPPING[type]
	return `WhatsApp ${hkdfInfo} Keys`
}

export const getRawMediaUploadData = async (media: WAMediaUpload, mediaType: MediaType, logger?: ILogger) => {
	const { stream } = await getStream(media)
	logger?.debug('got stream for raw upload')

	const hasher = Crypto.createHash('sha256')
	const filePath = join(tmpdir(), mediaType + generateMessageIDV2())
	const fileWriteStream = createWriteStream(filePath)

	let fileLength = 0
	try {
		for await (const data of stream) {
			fileLength += data.length
			hasher.update(data)
			if (!fileWriteStream.write(data)) {
				await once(fileWriteStream, 'drain')
			}
		}

		fileWriteStream.end()
		await once(fileWriteStream, 'finish')
		stream.destroy()
		const fileSha256 = hasher.digest()
		logger?.debug('hashed data for raw upload')
		return {
			filePath: filePath,
			fileSha256,
			fileLength
		}
	} catch (error) {
		fileWriteStream.destroy()
		stream.destroy()
		try {
			await fs.unlink(filePath)
		} catch {
			//
		}

		throw error
	}
}

/** generates all the keys required to encrypt/decrypt & sign a media message */
export async function getMediaKeys(
	buffer: Uint8Array | string | null | undefined,
	mediaType: MediaType
): Promise<MediaDecryptionKeyInfo> {
	if (!buffer) {
		throw new Boom('Cannot derive from empty media key')
	}

	if (typeof buffer === 'string') {
		buffer = Buffer.from(buffer.replace('data:;base64,', ''), 'base64')
	}

	// expand using HKDF to 112 bytes, also pass in the relevant app info
	const expandedMediaKey = hkdf(buffer, 112, { info: hkdfInfoKey(mediaType) })
	return {
		iv: expandedMediaKey.slice(0, 16),
		cipherKey: expandedMediaKey.slice(16, 48),
		macKey: expandedMediaKey.slice(48, 80)
	}
}

/** Extracts video thumb using FFMPEG */
const extractVideoThumb = async (
	path: string,
	destPath: string,
	time: string,
	size: { width: number; height: number }
) =>
	new Promise<void>((resolve, reject) => {
		const cmd = `ffmpeg -ss ${time} -i ${path} -y -vf scale=${size.width}:-1 -vframes 1 -f image2 ${destPath}`
		exec(cmd, err => {
			if (err) {
				reject(err)
			} else {
				resolve()
			}
		})
	})

export const extractImageThumb = async (bufferOrFilePath: Readable | Buffer | string, width = 32) => {
	// TODO: Move entirely to sharp, removing jimp as it supports readable streams
	// This will have positive speed and performance impacts as well as minimizing RAM usage.
	if (bufferOrFilePath instanceof Readable) {
		bufferOrFilePath = await toBuffer(bufferOrFilePath)
	}

	const lib = await getImageProcessingLibrary()
	if ('sharp' in lib && typeof lib.sharp?.default === 'function') {
		const img = lib.sharp.default(bufferOrFilePath)
		const dimensions = await img.metadata()

		const buffer = await img.resize(width).jpeg({ quality: 50 }).toBuffer()
		return {
			buffer,
			original: {
				width: dimensions.width,
				height: dimensions.height
			}
		}
	} else if ('jimp' in lib && typeof lib.jimp?.Jimp === 'object') {
		const jimp = await (lib.jimp.Jimp as any).read(bufferOrFilePath)
		const dimensions = {
			width: jimp.width,
			height: jimp.height
		}
		const buffer = await jimp
			.resize({ w: width, mode: lib.jimp.ResizeStrategy.BILINEAR })
			.getBuffer('image/jpeg', { quality: 50 })
		return {
			buffer,
			original: dimensions
		}
	} else {
		throw new Boom('No image processing library available')
	}
}

export const encodeBase64EncodedStringForUpload = (b64: string) =>
	encodeURIComponent(b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/\=+$/, ''))

export const generateProfilePicture = async (
	mediaUpload: WAMediaUpload,
	dimensions?: { width: number; height: number }
) => {
	let buffer: Buffer

	const { width: w = 640, height: h = 640 } = dimensions || {}

	if (Buffer.isBuffer(mediaUpload)) {
		buffer = mediaUpload
	} else {
		// Use getStream to handle all WAMediaUpload types (Buffer, Stream, URL)
		const { stream } = await getStream(mediaUpload)
		// Convert the resulting stream to a buffer
		buffer = await toBuffer(stream)
	}

	const lib = await getImageProcessingLibrary()
	let img: Promise<Buffer>
	if ('sharp' in lib && typeof lib.sharp?.default === 'function') {
		img = lib.sharp
			.default(buffer)
			.resize(w, h)
			.jpeg({
				quality: 50
			})
			.toBuffer()
	} else if ('jimp' in lib && typeof lib.jimp?.Jimp === 'function') {
		const jimp = await (lib.jimp.Jimp as any).read(buffer)
		const min = Math.min(jimp.width, jimp.height)
		const cropped = jimp.crop({ x: 0, y: 0, w: min, h: min })

		img = cropped.resize({ w, h, mode: lib.jimp.ResizeStrategy.BILINEAR }).getBuffer('image/jpeg', { quality: 50 })
	} else {
		throw new Boom('No image processing library available')
	}

	return {
		img: await img
	}
}

/** gets the SHA256 of the given media message */
export const mediaMessageSHA256B64 = (message: WAMessageContent) => {
	const media = Object.values(message)[0] as WAGenericMediaMessage
	return media?.fileSha256 && Buffer.from(media.fileSha256).toString('base64')
}

export async function getAudioDuration(buffer: Buffer | string | Readable) {
	const musicMetadata = await import('music-metadata')
	let metadata: IAudioMetadata
	const options = {
		duration: true
	}
	if (Buffer.isBuffer(buffer)) {
		metadata = await musicMetadata.parseBuffer(buffer, undefined, options)
	} else if (typeof buffer === 'string') {
		metadata = await musicMetadata.parseFile(buffer, options)
	} else {
		metadata = await musicMetadata.parseStream(buffer, undefined, options)
	}

	return metadata.format.duration
}

/**
  referenced from and modifying https://github.com/wppconnect-team/wa-js/blob/main/src/chat/functions/prepareAudioWaveform.ts
 */
export async function getAudioWaveform(buffer: Buffer | string | Readable, logger?: ILogger) {
	try {
		// @ts-ignore
		const { default: decoder } = await import('audio-decode')
		let audioData: Buffer
		if (Buffer.isBuffer(buffer)) {
			audioData = buffer
		} else if (typeof buffer === 'string') {
			const rStream = createReadStream(buffer)
			audioData = await toBuffer(rStream)
		} else {
			audioData = await toBuffer(buffer)
		}

		const audioBuffer = await decoder(audioData)

		const rawData = audioBuffer.getChannelData(0) // We only need to work with one channel of data
		const samples = 64 // Number of samples we want to have in our final data set
		const blockSize = Math.floor(rawData.length / samples) // the number of samples in each subdivision
		const filteredData: number[] = []
		for (let i = 0; i < samples; i++) {
			const blockStart = blockSize * i // the location of the first sample in the block
			let sum = 0
			for (let j = 0; j < blockSize; j++) {
				sum = sum + Math.abs(rawData[blockStart + j]) // find the sum of all the samples in the block
			}

			filteredData.push(sum / blockSize) // divide the sum by the block size to get the average
		}

		// This guarantees that the largest data point will be set to 1, and the rest of the data will scale proportionally.
		const multiplier = Math.pow(Math.max(...filteredData), -1)
		const normalizedData = filteredData.map(n => n * multiplier)

		// Generate waveform like WhatsApp
		const waveform = new Uint8Array(normalizedData.map(n => Math.floor(100 * n)))

		return waveform
	} catch (e) {
		logger?.debug('Failed to generate waveform: ' + e)
	}
}

export const toReadable = (buffer: Buffer) => {
	const readable = new Readable({ read: () => {} })
	readable.push(buffer)
	readable.push(null)
	return readable
}

export const toBuffer = async (stream: Readable) => {
	const chunks: Buffer[] = []
	for await (const chunk of stream) {
		chunks.push(chunk)
	}

	stream.destroy()
	return Buffer.concat(chunks)
}

export const getStream = async (item: WAMediaUpload, opts?: RequestInit & { maxContentLength?: number }) => {
	if (Buffer.isBuffer(item)) {
		return { stream: toReadable(item), type: 'buffer' } as const
	}

	if ('stream' in item) {
		return { stream: item.stream, type: 'readable' } as const
	}

	const urlStr = item.url.toString()

	if (urlStr.startsWith('data:')) {
		const buffer = Buffer.from(urlStr.split(',')[1]!, 'base64')
		return { stream: toReadable(buffer), type: 'buffer' } as const
	}

	if (urlStr.startsWith('http://') || urlStr.startsWith('https://')) {
		return { stream: await getHttpStream(item.url, opts), type: 'remote' } as const
	}

	return { stream: createReadStream(item.url), type: 'file' } as const
}

/** generates a thumbnail for a given media, if required */
export async function generateThumbnail(
	file: string,
	mediaType: 'video' | 'image',
	options: {
		logger?: ILogger
	}
) {
	let thumbnail: string | undefined
	let originalImageDimensions: { width: number; height: number } | undefined
	if (mediaType === 'image') {
		const { buffer, original } = await extractImageThumb(file)
		thumbnail = buffer.toString('base64')
		if (original.width && original.height) {
			originalImageDimensions = {
				width: original.width,
				height: original.height
			}
		}
	} else if (mediaType === 'video') {
		const imgFilename = join(getTmpFilesDirectory(), generateMessageIDV2() + '.jpg')
		try {
			await extractVideoThumb(file, imgFilename, '00:00:00', { width: 32, height: 32 })
			const buff = await fs.readFile(imgFilename)
			thumbnail = buff.toString('base64')

			await fs.unlink(imgFilename)
		} catch (err) {
			options.logger?.debug('could not generate video thumb: ' + err)
		}
	}

	return {
		thumbnail,
		originalImageDimensions
	}
}

/** Extra download state the resume engine reads off a response stream. */
export type HttpResponseStream = Readable & {
	_httpStatusCode?: number
	_expectedLength?: number
	_contentRange?: string | null
	_aborted?: boolean
	complete?: boolean
	errored?: Error | null
}

const normalizeHeadersInit = (headersInit?: HeadersInit | null): Record<string, string> => {
	if (!headersInit) {
		return {}
	}

	if (Array.isArray(headersInit)) {
		return Object.fromEntries(headersInit)
	}

	if (typeof (headersInit as any).entries === 'function') {
		return Object.fromEntries((headersInit as any).entries())
	}

	return { ...(headersInit as Record<string, string>) }
}

const getHttpStreamNode = (
	url: string,
	options: RequestInit & { agent?: Agent; timeout?: number } = {},
	redirectCount = 0
): Promise<HttpResponseStream> =>
	new Promise((resolve, reject) => {
		if (redirectCount > 5) {
			return reject(new Boom(`Too many redirects fetching ${url}`, { statusCode: 310, data: { url } }))
		}

		let parsedUrl: URL
		try {
			parsedUrl = new URL(url)
		} catch (err) {
			return reject(err as Error)
		}

		const isHttps = parsedUrl.protocol === 'https:'
		const importMod = isHttps ? import('https') : import('http')
		importMod
			.then(httpModule => {
				const hdrs = normalizeHeadersInit(options.headers)
				// idle timeout: data rukne par connection murda — waqt ki kul hadd nahi
				const idleTimeoutMs = typeof options.timeout === 'number' ? options.timeout : 60_000
				let settled = false
				const req = httpModule.request(
					{
						hostname: parsedUrl.hostname,
						port: parsedUrl.port || (isHttps ? 443 : 80),
						path: parsedUrl.pathname + parsedUrl.search,
						method: 'GET',
						headers: hdrs,
						agent: options.agent
					},
					res => {
						const stream = res as HttpResponseStream
						const status = res.statusCode || 0
						if (status >= 300 && status < 400 && res.headers.location) {
							res.resume()
							const nextUrl = new URL(res.headers.location, parsedUrl).toString()
							settled = true
							resolve(getHttpStreamNode(nextUrl, options, redirectCount + 1))
							return
						}

						if (status < 200 || status >= 400) {
							res.resume()
							settled = true
							reject(new Boom(`Failed to fetch stream from ${url}`, { statusCode: status, data: { url } }))
							return
						}

						const contentLengthHeader = res.headers['content-length']
						const expectedLength = contentLengthHeader !== undefined ? Number(contentLengthHeader) : undefined
						stream._httpStatusCode = status
						stream._expectedLength = Number.isFinite(expectedLength) ? expectedLength : undefined
						stream._contentRange = res.headers['content-range'] ?? null
						stream._aborted = false

						if (idleTimeoutMs > 0) {
							res.setTimeout(idleTimeoutMs, () => {
								const timeoutErr = new Boom(`Download stalled (no data for ${idleTimeoutMs}ms)`, {
									statusCode: 408,
									data: { url }
								})
								res.destroy(timeoutErr)
							})
						}

						res.once('aborted', () => {
							stream._aborted = true
						})
						res.once('close', () => {
							// Only treat close as premature truncation if the HTTP parser did NOT receive a complete response
							if (!res.complete && !res.errored) {
								stream._aborted = true
								const truncErr = new Boom('Download stream closed prematurely', {
									statusCode: 503,
									data: { url, expectedLength }
								})
								res.destroy(truncErr)
							}
						})
						settled = true
						resolve(stream)
					}
				)

				const onAbort = () => {
					const abortErr =
						(options.signal?.reason as Error) ||
						new Boom('Download aborted', { statusCode: 499, data: { url } })
					req.destroy(abortErr)
					if (!settled) {
						settled = true
						reject(abortErr)
					}
				}
				if (options.signal) {
					if (options.signal.aborted) {
						return onAbort()
					}

					options.signal.addEventListener('abort', onAbort, { once: true })
					req.once('close', () => options.signal?.removeEventListener('abort', onAbort))
				}

				if (idleTimeoutMs > 0) {
					req.setTimeout(idleTimeoutMs, () => {
						const timeoutErr = new Boom(`HTTP request idle timeout after ${idleTimeoutMs}ms`, {
							statusCode: 408,
							data: { url }
						})
						req.destroy(timeoutErr)
					})
				}

				req.on('error', err => {
					if (!settled) {
						settled = true
						reject(err)
					}
				})
				req.end()
			})
			.catch(reject)
	})

export const getHttpStream = async (
	url: string | URL,
	options: RequestInit & { isStream?: true; agent?: Agent; timeout?: number } = {}
): Promise<HttpResponseStream> => {
	// stablebail 1.3.0 (@dnuzi/baileys 0.1.6 port): Node runtime mein native
	// http/https istemal hota hai — undici fetch ke 300s bodyTimeout aur
	// multi-GB stream tootne wale bugs se bachao. Custom undici dispatcher
	// diya gaya ho to fetch wala rasta hi rahega.
	if (isNodeRuntime() && !(options as any).dispatcher) {
		return getHttpStreamNode(url.toString(), options)
	}

	const response = await fetch(url.toString(), {
		dispatcher: (options as any).dispatcher,
		method: 'GET',
		headers: options.headers as HeadersInit,
		signal: options.signal
	})
	if (!response.ok) {
		throw new Boom(`Failed to fetch stream from ${url}`, { statusCode: response.status, data: { url } })
	}

	// @ts-ignore Node18+ Readable.fromWeb exists
	const stream = (response.body instanceof Readable
		? response.body
		: Readable.fromWeb(response.body as any)) as HttpResponseStream
	stream._httpStatusCode = response.status
	const len = response.headers.get('content-length')
	stream._expectedLength = len ? Number(len) : undefined
	stream._contentRange = response.headers.get('content-range')
	return stream
}

type EncryptedStreamOptions = {
	saveOriginalFileIfRequired?: boolean
	logger?: ILogger
	opts?: RequestInit
}

export const encryptedStream = async (
	media: WAMediaUpload,
	mediaType: MediaType,
	{ logger, saveOriginalFileIfRequired, opts }: EncryptedStreamOptions = {}
) => {
	const { stream, type } = await getStream(media, opts)

	logger?.debug('fetched media stream')

	const mediaKey = Crypto.randomBytes(32)
	const { cipherKey, iv, macKey } = await getMediaKeys(mediaKey, mediaType)

	const encFilePath = join(getTmpFilesDirectory(), mediaType + generateMessageIDV2() + '-enc')
	const encFileWriteStream = createWriteStream(encFilePath)

	let originalFileStream: WriteStream | undefined
	let originalFilePath: string | undefined

	if (saveOriginalFileIfRequired) {
		originalFilePath = join(getTmpFilesDirectory(), mediaType + generateMessageIDV2() + '-original')
		originalFileStream = createWriteStream(originalFilePath)
	}

	let fileLength = 0
	const aes = Crypto.createCipheriv('aes-256-cbc', cipherKey, iv)
	const hmac = Crypto.createHmac('sha256', macKey!).update(iv)
	const sha256Plain = Crypto.createHash('sha256')
	const sha256Enc = Crypto.createHash('sha256')

	const onChunk = async (buff: Buffer) => {
		sha256Enc.update(buff)
		hmac.update(buff)
		// Handle backpressure: if write returns false, wait for drain
		if (!encFileWriteStream.write(buff)) {
			await once(encFileWriteStream, 'drain')
		}
	}

	try {
		for await (const data of stream) {
			fileLength += data.length

			if (
				type === 'remote' &&
				(opts as any)?.maxContentLength &&
				fileLength + data.length > (opts as any).maxContentLength
			) {
				throw new Boom(`content length exceeded when encrypting "${type}"`, {
					data: { media, type }
				})
			}

			if (originalFileStream) {
				if (!originalFileStream.write(data)) {
					await once(originalFileStream, 'drain')
				}
			}

			sha256Plain.update(data)
			await onChunk(aes.update(data))
		}

		await onChunk(aes.final())

		const mac = hmac.digest().slice(0, 10)
		sha256Enc.update(mac)

		const fileSha256 = sha256Plain.digest()
		const fileEncSha256 = sha256Enc.digest()

		encFileWriteStream.write(mac)

		const encFinishPromise = once(encFileWriteStream, 'finish')
		const originalFinishPromise = originalFileStream ? once(originalFileStream, 'finish') : Promise.resolve()

		encFileWriteStream.end()
		originalFileStream?.end?.()
		stream.destroy()

		// Wait for write streams to fully flush to disk
		// This helps reduce memory pressure by allowing OS to release buffers
		await encFinishPromise
		await originalFinishPromise

		logger?.debug('encrypted data successfully')

		return {
			mediaKey,
			originalFilePath,
			encFilePath,
			mac,
			fileEncSha256,
			fileSha256,
			fileLength
		}
	} catch (error) {
		// destroy all streams with error
		encFileWriteStream.destroy()
		originalFileStream?.destroy?.()
		aes.destroy()
		hmac.destroy()
		sha256Plain.destroy()
		sha256Enc.destroy()
		stream.destroy()

		try {
			await fs.unlink(encFilePath)
			if (originalFilePath) {
				await fs.unlink(originalFilePath)
			}
		} catch (err) {
			logger?.error({ err }, 'failed deleting tmp files')
		}

		throw error
	}
}

export const DEF_MEDIA_HOST = 'mmg.whatsapp.net'

const AES_CHUNK_SIZE = 16

const toSmallestChunkSize = (num: number) => {
	return Math.floor(num / AES_CHUNK_SIZE) * AES_CHUNK_SIZE
}

export type MediaDownloadOptions = {
	startByte?: number
	endByte?: number
	options?: RequestInit
	/** Optional media host override; falls back to DEF_MEDIA_HOST when not provided. */
	host?: string
	/**
	 * stablebail 1.3.0: download beech mein toote to Range resume ki
	 * zyada se zyada koshishein (default 8). 0 = resume band.
	 */
	maxRetries?: number
}

export const getUrlFromDirectPath = (directPath: string, host: string = DEF_MEDIA_HOST) =>
	`https://${host}${directPath}`

// Some media messages (stickers, voice notes, images) carry a `url` on `a.whatsapp.net`,
// which doesn't resolve. Their `directPath` is valid, so it must go to the default host.
// (upstream PR #2900)
const PLACEHOLDER_MEDIA_HOST = 'a.whatsapp.net'

const extractHost = (url: string | null | undefined): string | undefined => {
	if (!url) return undefined
	try {
		const host = new URL(url).host
		return host === PLACEHOLDER_MEDIA_HOST ? undefined : host
	} catch {
		return undefined
	}
}

export const downloadContentFromMessage = async (
	{ mediaKey, directPath, url }: DownloadableMessage,
	type: MediaType,
	opts: MediaDownloadOptions = {}
) => {
	// Fallback host: explicit opt > host parsed from `url` > DEF_MEDIA_HOST.
	// Lets us honor a non-default host carried by the proto without forcing callers to thread it through.
	const fallbackHost = opts.host ?? extractHost(url)
	const downloadUrl = directPath ? getUrlFromDirectPath(directPath, fallbackHost) : url
	if (!downloadUrl) {
		throw new Boom('No valid media URL or directPath present in message', { statusCode: 400 })
	}

	const keys = await getMediaKeys(mediaKey, type)

	return downloadEncryptedContent(downloadUrl, keys, opts)
}

const waitForStreamDrain = (stream: PassThrough) =>
	new Promise<void>((resolve, reject) => {
		if (stream.destroyed) {
			return reject(new Error('Stream destroyed'))
		}

		const onDrain = () => {
			cleanup()
			resolve()
		}
		const onClose = () => {
			cleanup()
			reject(new Error('Stream closed'))
		}
		const onError = (err: Error) => {
			cleanup()
			reject(err)
		}
		const cleanup = () => {
			stream.off('drain', onDrain)
			stream.off('close', onClose)
			stream.off('error', onError)
		}
		stream.once('drain', onDrain)
		stream.once('close', onClose)
		stream.once('error', onError)
	})

const isNonRetryableHttpStatus = (err: any) => {
	const status = err?.output?.statusCode ?? err?.status
	if (typeof status !== 'number') {
		return false
	}

	// 408 (timeout) & 429 (rate limit) are transient; other 4xx (400/401/403/404/410/416) are permanent
	return status >= 400 && status < 500 && status !== 408 && status !== 429
}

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
export const downloadEncryptedContent = async (
	downloadUrl: string,
	{ cipherKey, iv }: MediaDecryptionKeyInfo,
	{ startByte, endByte, options, maxRetries = 8 }: MediaDownloadOptions = {}
) => {
	let bytesFetched = 0
	let startChunk = 0
	let firstBlockIsIV = false
	// if a start byte is specified -- then we need to fetch the previous chunk as that will form the IV
	if (startByte) {
		const chunk = toSmallestChunkSize(startByte || 0)
		if (chunk) {
			startChunk = chunk - AES_CHUNK_SIZE
			bytesFetched = chunk

			firstBlockIsIV = true
		}
	}

	const endChunk = endByte ? toSmallestChunkSize(endByte || 0) + AES_CHUNK_SIZE : undefined

	const baseHeaders: Record<string, string> = {
		...normalizeHeadersInit(options?.headers as HeadersInit | undefined),
		Origin: DEFAULT_ORIGIN
	}

	const makeRequestHeaders = (offset: number) => {
		const headers = { ...baseHeaders }
		if (offset > 0 || endChunk) {
			headers.Range = `bytes=${offset}-`
			if (endChunk) {
				headers.Range += endChunk
			}
		}

		return headers
	}

	// Open the initial request eagerly so callers awaiting
	// downloadContentFromMessage receive HTTP 404/410 errors immediately
	// (downloadMediaMessage ka reupload flow isi par chalta hai)
	let initialStream: HttpResponseStream | null = await getHttpStream(downloadUrl, {
		...(options || {}),
		headers: makeRequestHeaders(startChunk)
	})

	const output = new PassThrough()
	let activeFetched: HttpResponseStream | null = initialStream

	const pushBytes = async (bytes: Buffer) => {
		if (!bytes || bytes.length === 0 || output.destroyed) {
			return
		}

		let outSlice = bytes
		if (startByte || endByte) {
			const start = bytesFetched >= startByte! ? undefined : Math.max(startByte! - bytesFetched, 0)
			const end = bytesFetched + bytes.length < endByte! ? undefined : Math.max(endByte! - bytesFetched, 0)
			outSlice = bytes.subarray(start, end)
			bytesFetched += bytes.length
		}

		if (outSlice.length > 0 && !output.write(outSlice)) {
			await waitForStreamDrain(output)
		}
	}

	output.once('close', () => {
		if (activeFetched && !activeFetched.destroyed) {
			activeFetched.destroy()
		}
	})

	;(async () => {
		let currentOffset = startChunk
		let needFirstBlockIV = firstBlockIsIV
		let aes: Crypto.Decipher | null = null
		let lastCipherBlock: Buffer | null = null
		let pendingPlainTail: Buffer | null = null
		let remainingBytes: Buffer = Buffer.alloc(0)
		let retryCount = 0

		const emitDecrypted = async (plain: Buffer) => {
			if (!plain || plain.length === 0) {
				return
			}

			if (endByte) {
				await pushBytes(plain)
				return
			}

			// Hold back only the very last 16-byte plaintext block until clean EOF so PKCS#7
			// padding can be stripped accurately, while keeping AES-CBC state stateless across resumes.
			const prevTail = pendingPlainTail as Buffer | null
			if (prevTail) {
				await pushBytes(prevTail)
			}

			if (plain.length > AES_CHUNK_SIZE) {
				await pushBytes(plain.subarray(0, plain.length - AES_CHUNK_SIZE))
			}

			pendingPlainTail = Buffer.from(plain.subarray(plain.length - AES_CHUNK_SIZE))
		}

		while (!output.destroyed) {
			let fetched = initialStream
			initialStream = null
			let skipBytes = 0

			try {
				if (!fetched) {
					const headers = makeRequestHeaders(currentOffset)
					fetched = await getHttpStream(downloadUrl, { ...(options || {}), headers })
					activeFetched = fetched
					// server ne Range ignore karke poori file bhej di (200) —
					// pehle se aaye hue bytes dobara na likho, skip kar do
					if (currentOffset > 0 && fetched._httpStatusCode === 200) {
						skipBytes = currentOffset
					}
				}

				let respBytes = 0
				for await (let chunk of fetched) {
					if (output.destroyed) {
						fetched.destroy()
						return
					}

					if (!Buffer.isBuffer(chunk)) {
						chunk = Buffer.from(chunk as any)
					}

					respBytes += chunk.length
					if (skipBytes > 0) {
						if (chunk.length <= skipBytes) {
							skipBytes -= chunk.length
							continue
						}

						chunk = chunk.subarray(skipBytes)
						skipBytes = 0
					}

					let data = remainingBytes.length ? Buffer.concat([remainingBytes, chunk]) : chunk
					const decryptLength = toSmallestChunkSize(data.length)
					remainingBytes = Buffer.from(data.subarray(decryptLength))
					data = data.subarray(0, decryptLength)

					if (data.length > 0) {
						retryCount = 0
						if (!aes) {
							let ivValue: Uint8Array = iv
							if (needFirstBlockIV) {
								ivValue = data.subarray(0, AES_CHUNK_SIZE)
								data = data.subarray(AES_CHUNK_SIZE)
								currentOffset += AES_CHUNK_SIZE
								needFirstBlockIV = false
							}

							aes = Crypto.createDecipheriv('aes-256-cbc', cipherKey, ivValue)
							aes.setAutoPadding(false)
						}

						if (data.length > 0) {
							lastCipherBlock = Buffer.from(data.subarray(data.length - AES_CHUNK_SIZE))
							currentOffset += data.length
							await emitDecrypted(aes.update(data))
						}
					}
				}

				if (
					fetched._aborted ||
					fetched.complete === false ||
					(Number.isFinite(fetched._expectedLength) && respBytes < fetched._expectedLength!)
				) {
					throw new Boom(`Download truncated at ${respBytes} of ${fetched._expectedLength ?? '?'} bytes`, {
						statusCode: 503
					})
				}

				if (!aes) {
					throw new Boom('Media download stream ended with insufficient data to decrypt', { statusCode: 416 })
				}

				const finalRemainder = aes.final()
				if (finalRemainder?.length) {
					await emitDecrypted(finalRemainder)
				}

				const finalTail = pendingPlainTail as Buffer | null
				if (!endByte && finalTail) {
					const padLen = finalTail[finalTail.length - 1]!
					if (padLen < 1 || padLen > AES_CHUNK_SIZE) {
						throw new Boom('Invalid PKCS#7 padding at end of encrypted media', { statusCode: 500 })
					}

					for (let i = finalTail.length - padLen; i < finalTail.length; i++) {
						if (finalTail[i] !== padLen) {
							throw new Boom('Invalid PKCS#7 padding bytes at end of encrypted media', { statusCode: 500 })
						}
					}

					const unpadded = finalTail.subarray(0, finalTail.length - padLen)
					if (unpadded.length > 0) {
						await pushBytes(unpadded)
					}
				}

				output.end()
				return
			} catch (err) {
				if (fetched && !fetched.destroyed) {
					fetched.destroy()
				}

				if (output.destroyed) {
					return
				}

				if ((options as any)?.signal?.aborted || isNonRetryableHttpStatus(err) || retryCount >= maxRetries) {
					output.destroy(err as Error)
					return
				}

				retryCount += 1
				remainingBytes = Buffer.alloc(0)
				if (lastCipherBlock) {
					// CBC resume: pichla cipher block hi agla IV hai
					aes = Crypto.createDecipheriv('aes-256-cbc', cipherKey, lastCipherBlock)
					aes.setAutoPadding(false)
					needFirstBlockIV = false
				} else {
					aes = null
				}

				const backoffMs = Math.min(500 * retryCount, 3000)
				await new Promise(resolve => setTimeout(resolve, backoffMs))
			}
		}
	})().catch(err => {
		if (!output.destroyed) {
			output.destroy(err)
		}
	})

	return output
}

export function extensionForMediaMessage(message: WAMessageContent) {
	const getExtension = (mimetype: string) => mimetype.split(';')[0]?.split('/')[1]
	const type = Object.keys(message)[0] as Exclude<MessageType, 'toJSON'>
	let extension: string
	if (type === 'locationMessage' || type === 'liveLocationMessage' || type === 'productMessage') {
		extension = '.jpeg'
	} else {
		const messageContent = message[type] as WAGenericMediaMessage
		extension = getExtension(messageContent.mimetype!)!
	}

	return extension
}

const isNodeRuntime = (): boolean => {
	return (
		typeof process !== 'undefined' &&
		process.versions?.node !== null &&
		typeof process.versions.bun === 'undefined' &&
		typeof (globalThis as any).Deno === 'undefined'
	)
}

type MediaUploadResult = {
	url?: string
	direct_path?: string
	meta_hmac?: string
	ts?: number
	fbid?: number
	thumbnail_info?: { thumbnail_direct_path?: string; thumbnail_sha256?: string }
}

export type UploadParams = {
	url: string
	filePath: string
	headers: Record<string, string>
	timeoutMs?: number
	agent?: Agent
}

export const uploadWithNodeHttp = async (
	{ url, filePath, headers, timeoutMs, agent }: UploadParams,
	redirectCount = 0
): Promise<MediaUploadResult | undefined> => {
	if (redirectCount > 5) {
		throw new Error('Too many redirects')
	}

	const parsedUrl = new URL(url)
	const httpModule = parsedUrl.protocol === 'https:' ? await import('https') : await import('http')

	// Get file size for Content-Length header (required for Node.js streaming)
	const fileStats = await fs.stat(filePath)
	const fileSize = fileStats.size

	return new Promise((resolve, reject) => {
		const req = httpModule.request(
			{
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
			},
			res => {
				// Handle redirects (3xx)
				if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
					res.resume() // Consume response to free resources
					const newUrl = new URL(res.headers.location, url).toString()
					resolve(
						uploadWithNodeHttp(
							{
								url: newUrl,
								filePath,
								headers,
								timeoutMs,
								agent
							},
							redirectCount + 1
						)
					)
					return
				}

				let body = ''
				// stablebail 1.0.3: a response-stream error mid-upload (server
				// drops while answering) had no handler — unhandled 'error'
				// event / hung promise on large uploads. Reject cleanly.
				res.on('error', reject)
				res.on('data', chunk => (body += chunk))
				res.on('end', () => {
					try {
						resolve(JSON.parse(body))
					} catch {
						resolve(undefined)
					}
				})
			}
		)

		req.on('error', reject)
		req.on('timeout', () => {
			req.destroy()
			reject(new Error('Upload timeout'))
		})

		const stream = createReadStream(filePath)
		stream.pipe(req)
		stream.on('error', err => {
			req.destroy()
			reject(err)
		})
	})
}

const uploadWithFetch = async ({
	url,
	filePath,
	headers,
	timeoutMs,
	agent
}: UploadParams): Promise<MediaUploadResult | undefined> => {
	// Convert Node.js Readable to Web ReadableStream
	const nodeStream = createReadStream(filePath)
	const webStream = Readable.toWeb(nodeStream) as ReadableStream
	// Native fetch only accepts Undici-style dispatchers, not generic https Agents.
	const dispatcher = typeof (agent as { dispatch?: unknown } | undefined)?.dispatch === 'function' ? agent : undefined

	const response = await fetch(url, {
		...(dispatcher ? { dispatcher } : {}),
		method: 'POST',
		body: webStream,
		headers,
		duplex: 'half',
		signal: timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined
	})

	try {
		return (await response.json()) as MediaUploadResult
	} catch {
		return undefined
	}
}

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
const uploadMedia = async (params: UploadParams, logger?: ILogger): Promise<MediaUploadResult | undefined> => {
	if (isNodeRuntime()) {
		logger?.debug('Using Node.js https module for upload (avoids undici buffering bug)')
		return uploadWithNodeHttp(params)
	} else {
		logger?.debug('Using web-standard Fetch API for upload')
		return uploadWithFetch(params)
	}
}

export const getWAUploadToServer = (
	{ customUploadHosts, fetchAgent, logger, options }: SocketConfig,
	refreshMediaConn: (force: boolean) => Promise<MediaConnInfo>
): WAMediaUploadFunction => {
	return async (filePath, { mediaType, fileEncSha256B64, timeoutMs, newsletter }) => {
		// send a query JSON to obtain the url & auth token to upload our media
		let uploadInfo = await refreshMediaConn(false)

		let urls:
			| {
					mediaUrl: string
					directPath: string
					meta_hmac?: string
					ts?: number
					fbid?: number
					thumbnailDirectPath?: string
					thumbnailSha256?: string
			  }
			| undefined
		const hosts = [...customUploadHosts, ...uploadInfo.hosts]

		fileEncSha256B64 = encodeBase64EncodedStringForUpload(fileEncSha256B64)

		// Prepare common headers
		const customHeaders = (() => {
			const hdrs = options?.headers
			if (!hdrs) return {}
			return Array.isArray(hdrs) ? Object.fromEntries(hdrs) : (hdrs as Record<string, string>)
		})()

		const headers = {
			...customHeaders,
			'Content-Type': 'application/octet-stream',
			Origin: DEFAULT_ORIGIN
		}

		for (const { hostname } of hosts) {
			logger.debug(`uploading to "${hostname}"`)

			const auth = encodeURIComponent(uploadInfo.auth)
			const mediaPathMap = newsletter ? NEWSLETTER_MEDIA_PATH_MAP : MEDIA_PATH_MAP
			const url = `https://${hostname}${mediaPathMap[mediaType]}/${fileEncSha256B64}?auth=${auth}&token=${fileEncSha256B64}`

			let result: MediaUploadResult | undefined
			try {
				result = await uploadMedia(
					{
						url: newsletter ? url + '&server_thumb_gen=1' + ((mediaType === 'video' || mediaType === 'gif' || mediaType === 'ptv') ? '&server_transcode=1' : '') : url,
						filePath,
						headers,
						timeoutMs,
						agent: fetchAgent
					},
					logger
				)

				if (result?.url || result?.direct_path) {
					urls = {
						mediaUrl: result.url || result.direct_path!,
						directPath: result.direct_path!,
						meta_hmac: result.meta_hmac,
						fbid: result.fbid,
						ts: result.ts,
						thumbnailDirectPath: result.thumbnail_info?.thumbnail_direct_path,
						thumbnailSha256: result.thumbnail_info?.thumbnail_sha256
					}
					break
				} else {
					uploadInfo = await refreshMediaConn(true)
					throw new Error(`upload failed, reason: ${JSON.stringify(result)}`)
				}
			} catch (error: any) {
				const isLast = hostname === hosts[uploadInfo.hosts.length - 1]?.hostname
				logger.warn(
					{ trace: error?.stack, uploadResult: result },
					`Error in uploading to ${hostname} ${isLast ? '' : ', retrying...'}`
				)
			}
		}

		if (!urls) {
			throw new Boom('Media upload failed on all hosts', { statusCode: 500 })
		}

		return urls
	}
}

const getMediaRetryKey = (mediaKey: Buffer | Uint8Array | string) => {
	// stablebail 1.0.3 (official PR #2834): messages restored from JSON
	// carry mediaKey as a base64 STRING — running hkdf over the string's
	// utf8 bytes derives the wrong key and the phone's retry answer
	// then fails decryption. Decode it to bytes first.
	const key = typeof mediaKey === 'string' ? Buffer.from(mediaKey, 'base64') : mediaKey
	return hkdf(key, 32, { info: 'WhatsApp Media Retry Notification' })
}

/**
 * Generate a binary node that will request the phone to re-upload the media & return the newly uploaded URL
 */
export const encryptMediaRetryRequest = (key: WAMessageKey, mediaKey: Buffer | Uint8Array, meId: string) => {
	const recp: proto.IServerErrorReceipt = { stanzaId: key.id }
	const recpBuffer = proto.ServerErrorReceipt.encode(recp).finish()

	const iv = Crypto.randomBytes(12)
	const retryKey = getMediaRetryKey(mediaKey)
	const ciphertext = aesEncryptGCM(recpBuffer, retryKey, iv, Buffer.from(key.id!))

	const req: BinaryNode = {
		tag: 'receipt',
		attrs: {
			id: key.id!,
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
					jid: key.remoteJid!,
					from_me: (!!key.fromMe).toString(),
					// @ts-ignore
					participant: key.participant || undefined
				}
			}
		]
	}

	return req
}

export const decodeMediaRetryNode = (node: BinaryNode) => {
	const rmrNode = getBinaryNodeChild(node, 'rmr')!

	const event: BaileysEventMap['messages.media-update'][number] = {
		key: {
			id: node.attrs.id,
			remoteJid: rmrNode.attrs.jid,
			fromMe: rmrNode.attrs.from_me === 'true',
			participant: rmrNode.attrs.participant
		}
	}

	const errorNode = getBinaryNodeChild(node, 'error')
	if (errorNode) {
		const errorCode = +errorNode.attrs.code!
		event.error = new Boom(`Failed to re-upload media (${errorCode})`, {
			data: errorNode.attrs,
			statusCode: getStatusCodeForMediaRetry(errorCode)
		})
	} else {
		const encryptedInfoNode = getBinaryNodeChild(node, 'encrypt')
		const ciphertext = getBinaryNodeChildBuffer(encryptedInfoNode, 'enc_p')
		const iv = getBinaryNodeChildBuffer(encryptedInfoNode, 'enc_iv')
		if (ciphertext && iv) {
			event.media = { ciphertext, iv }
		} else {
			event.error = new Boom('Failed to re-upload media (missing ciphertext)', { statusCode: 404 })
		}
	}

	return event
}

export const decryptMediaRetryData = (
	{ ciphertext, iv }: { ciphertext: Uint8Array; iv: Uint8Array },
	mediaKey: Uint8Array,
	msgId: string
) => {
	const retryKey = getMediaRetryKey(mediaKey)
	const plaintext = aesDecryptGCM(ciphertext, retryKey, iv, Buffer.from(msgId))
	return proto.MediaRetryNotification.decode(plaintext)
}

export const getStatusCodeForMediaRetry = (code: number) =>
	MEDIA_RETRY_STATUS_MAP[code as proto.MediaRetryNotification.ResultType]

const MEDIA_RETRY_STATUS_MAP = {
	[proto.MediaRetryNotification.ResultType.SUCCESS]: 200,
	[proto.MediaRetryNotification.ResultType.DECRYPTION_ERROR]: 412,
	[proto.MediaRetryNotification.ResultType.NOT_FOUND]: 404,
	[proto.MediaRetryNotification.ResultType.GENERAL_ERROR]: 418
} as const
