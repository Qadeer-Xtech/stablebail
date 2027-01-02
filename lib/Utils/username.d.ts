import type { GroupMetadata, UsernameUpdate, WAMessageKey } from '../Types/index.js';
export declare const USERNAME_MAX_LENGTH = 35;
/** Why WhatsApp doesn't accept a username. */
export type UsernameValidationError = 'INVALID_CHARACTER' | 'INVALID_LENGTH' | 'INVALID_NO_LETTERS' | 'INVALID_PERIODS' | 'INVALID_DOMAIN_SUFFIX' | 'INVALID_WWW_PREFIX' | 'INVALID_WORD';
/**
 * Checks a username the way WhatsApp Web does before sending it.
 *
 * @param username - the username, without `@`
 * @returns the first rule it breaks, or `undefined` if it is fine
 */
export declare const validateUsername: (username: string) => UsernameValidationError | undefined;
/**
 * Tells whether text looks like a username key (PIN): four digits, or six
 * capital letters and digits.
 *
 * @param key - the text
 * @returns whether it does
 */
export declare const isUsernameKey: (key: string) => boolean;
/**
 * Removes the `@` in front of a username. WhatsApp shows it but doesn't send it.
 *
 * @param username - the username
 * @returns the username without `@`
 */
export declare const normalizeUsername: (username: string) => string;
/**
 * Reads the usernames carried by a message key.
 *
 * @param key - the key
 * @returns each username with its LID, or with its phone-number JID if the key has no LID
 */
export declare const getMessageKeyUsernames: (key: WAMessageKey) => UsernameUpdate[];
/**
 * Reads the usernames in a group's metadata: of its members, its creator, and
 * who last changed the name and description.
 *
 * @param metadata - the metadata
 * @returns each username with its JID
 */
export declare const getGroupMetadataUsernames: (metadata: GroupMetadata) => UsernameUpdate[];
