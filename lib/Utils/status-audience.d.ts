import { proto } from 'protococktail';
import type { StatusAudience } from '../Types/index.js';
/**
 * Builds the mark that shows viewers which list a status was shared with.
 * `sendMessage()` does this for you when you set `statusAudience`.
 * The mark does not decide recipients; `statusJidList` still does.
 */
export declare const getStatusAudienceMetadata: (audience?: StatusAudience) => proto.ContextInfo.IStatusAudienceMetadata;
/** Checks a status audience setting and cleans its JIDs. Pure: saves nothing. */
export declare const normalizeStatusAudienceSetting: (setting: proto.SyncActionValue.IStatusPrivacyAction) => proto.SyncActionValue.IStatusPrivacyAction;
export type StatusAudienceOptions = {
    /** Confirm that the setting, address book and identity mappings are current. */
    isCurrent: boolean;
    /** Address book contacts eligible for statuses, excluding yourself. */
    contacts?: readonly string[];
    /** Required for contacts, exclusions and custom lists. */
    contactsComplete?: boolean;
    /** A current phone number to LID pair for every phone number in use. */
    mappings?: readonly {
        pn: string;
        lid: string;
    }[];
    /** Limit the result to these people. An empty list allows nobody. */
    recipients?: readonly string[];
};
/**
 * Resolves a status audience setting to a preview recipient list for
 * `statusJidList`. Throws rather than resolve to the wrong people.
 */
export declare const resolveStatusAudience: (setting: proto.SyncActionValue.IStatusPrivacyAction, options: StatusAudienceOptions) => string[];
