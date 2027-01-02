import type { ContentProblem, EventMessageOptions, PollMessageOptions } from '../Types/index.js';
/**
 * Checks a poll against the limits of the WhatsApp apps, before you send it.
 * An app may not show a poll that breaks them. `sendMessage` still sends it, and writes the problems to the logger.
 * It throws if the image hashes or the quiz are invalid, or if `selectableCount` is out of range.
 * This function names those problems too.
 *
 * @param poll - what you would pass as `poll` to `sendMessage()`
 * @returns the problems, or an empty list if there are none
 */
export declare const validatePoll: (poll: PollMessageOptions) => ContentProblem[];
/**
 * Checks an event against the limits of the WhatsApp apps, before you send it.
 * An app may not show an event that breaks them. `sendMessage` still sends it, and writes the problems to the logger.
 * It throws if `reminderOffsetSec` is invalid. This function names that problem too.
 *
 * @param event - what you would pass as `event` to `sendMessage()`
 * @returns the problems, or an empty list if there are none
 */
export declare const validateEvent: (event: EventMessageOptions) => ContentProblem[];
