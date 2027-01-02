import { proto } from 'protococktail';
import type { EventEditOptions, EventResponseOptions, PollVoteOptions, WAMessageKey } from '../Types/index.js';
import { type BinaryNodeAttributes } from '../WABinary/index.js';
import { type AddonJidPair } from './message-secret-crypto.js';
/** Only the fields a key has on the wire; StableBail keys also carry JID alternates */
export declare const toWireKey: ({ remoteJid, fromMe, id, participant }: WAMessageKey) => {
    remoteJid: string | null | undefined;
    fromMe: boolean;
    id: string | null | undefined;
    participant?: string;
};
/**
 * Builds an encrypted poll vote. `sendMessage()` with `pollVote` does this for you, and finds the secret and the
 * JIDs.
 *
 * @param vote - the poll and the chosen options. No options removes your vote
 * @param messageSecret - the poll's `messageContextInfo.messageSecret`
 * @param jids - who made the poll, and who votes
 * @returns the message content
 * @throws `Boom` 400 if an option is invalid
 */
export declare const buildPollVoteMessage: ({ key, selectedOptions }: Pick<PollVoteOptions, "key" | "selectedOptions">, messageSecret: Uint8Array, jids: AddonJidPair) => proto.IMessage;
/**
 * Builds an encrypted answer to an event. `sendMessage()` with `eventResponse` does this for you, and finds the
 * secret and the JIDs.
 *
 * @param answer - the event and your answer
 * @param messageSecret - the event's `messageContextInfo.messageSecret`
 * @param jids - who made the event, and who answers
 * @returns the message content
 * @throws `Boom` 400 if the answer is invalid
 */
export declare const buildEventResponseMessage: ({ key, response, extraGuestCount }: Pick<EventResponseOptions, "key" | "response" | "extraGuestCount">, messageSecret: Uint8Array, jids: AddonJidPair) => proto.IMessage;
/**
 * Builds an encrypted change to an event, or cancels it. `sendMessage()` with `eventEdit` does this for you, and
 * finds the secret and the JIDs. The edit replaces the whole event, so pass every field you want to keep.
 *
 * @param options - the event and what to change
 * @param messageSecret - the event's `messageContextInfo.messageSecret`
 * @param jids - who made the event, and who changes it
 * @returns the message content
 * @throws `Boom` 400 if a value is invalid
 */
export declare const buildEventEditMessage: (options: Pick<EventEditOptions, "key" | "name" | "description" | "startDate" | "endDate" | "location" | "joinLink" | "isCancelled" | "isScheduleCall" | "extraGuestsAllowed" | "reminderOffsetSec">, messageSecret: Uint8Array, jids: AddonJidPair) => proto.IMessage;
/**
 * The `<meta>` attributes of a poll vote, event, event answer or event edit. Read from the message
 * itself, so a retry that resends the stored message is marked like the first send.
 *
 * @param message - the message
 * @returns the attributes, or `undefined` if the message needs none
 */
export declare const getAddonMetaAttrs: (message: proto.IMessage | null | undefined) => BinaryNodeAttributes | undefined;
