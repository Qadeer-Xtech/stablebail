export declare const MAX_THUMBNAIL_BYTES: number;
export declare const decodeBase64Strict: (value: unknown, maxBytes?: number) => Buffer | undefined;
export declare const sanitizeThumbnail: (value: unknown) => Buffer | undefined;
export declare const sanitizeMessageThumbnails: <T>(node: T, seen?: Set<object>) => T;
