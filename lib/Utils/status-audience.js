import { Boom } from '@hapi/boom';
import { proto } from 'protococktail';
import { isLidUser, isPnUser, jidNormalizedUser } from '../WABinary/index.js';
/**
 * Builds the mark that shows viewers which list a status was shared with
 * (close friends / custom list: purple ring + list name and emoji).
 * `sendMessage()` does this for you when you set `statusAudience`.
 * The mark does not decide recipients; `statusJidList` still does.
 */
export const getStatusAudienceMetadata = ({ name, emoji } = {}) => {
    const AudienceType = proto.ContextInfo.StatusAudienceMetadata?.AudienceType;
    return {
        // WA Web uses CUSTOM_LIST also for the close friends list
        audienceType: AudienceType?.CUSTOM_LIST ?? 2,
        listName: name || undefined,
        listEmoji: emoji || undefined
    };
};
/**
 * Checks a status audience setting and removes device numbers and duplicates
 * from its JIDs. Pure: it does not save anything to the account.
 */
export const normalizeStatusAudienceSetting = (setting) => {
    const cleanJids = (jids) => [...new Set((jids ?? []).map(jid => jidNormalizedUser(jid)).filter(Boolean))];
    const StatusPrivacyAction = proto.SyncActionValue?.StatusPrivacyAction;
    if (!StatusPrivacyAction) {
        throw new Boom('status audience settings need a protococktail version with StatusPrivacyAction', { statusCode: 501 });
    }
    const action = StatusPrivacyAction.fromObject({ ...setting });
    const { StatusDistributionMode } = StatusPrivacyAction;
    const { mode } = action;
    if (typeof mode !== 'number' || !(mode in StatusDistributionMode)) {
        throw new Boom('A status audience needs a valid mode', { statusCode: 400 });
    }
    action.customLists = action.customLists ?? [];
    if (action.customLists.some(list => !list.listId)) {
        throw new Boom('Every custom list needs a listId', { statusCode: 400 });
    }
    const usesList = mode === StatusDistributionMode.CUSTOM_LIST || mode === StatusDistributionMode.CLOSE_FRIENDS;
    if (usesList && !action.customLists.some(list => list.isSelected)) {
        throw new Boom('Select a custom list with isSelected to use this mode', { statusCode: 400 });
    }
    action.userJid = cleanJids(action.userJid);
    action.customLists = action.customLists.map(list => StatusPrivacyAction.CustomList.fromObject({ ...list, userJid: cleanJids(list.userJid) }));
    return action;
};
/**
 * Resolves a status audience setting to a preview recipient list for
 * `statusJidList`. Pure and strict: it throws rather than resolve to the
 * wrong people when the snapshot is stale, incomplete or ambiguous.
 * `options.mappings` are current PN<->LID pairs; result is unique LIDs.
 */
export const resolveStatusAudience = (setting, options) => {
    if (options?.isCurrent !== true) {
        throw new Boom('Refresh the status audience before resolving it', { statusCode: 409 });
    }
    const invalid = () => new Boom('Incomplete or ambiguous status audience', { statusCode: 400 });
    const normalize = (jid) => {
        const id = typeof jid === 'string' ? jidNormalizedUser(jid) : undefined;
        if (!id || (!isPnUser(id) && !isLidUser(id))) {
            throw invalid();
        }
        return id;
    };
    const aliases = new Map();
    for (const pair of options.mappings ?? []) {
        const pn = normalize(pair.pn);
        const lid = normalize(pair.lid);
        if (!isPnUser(pn) || !isLidUser(lid) ||
            (aliases.has(pn) && aliases.get(pn) !== lid) ||
            (aliases.has(lid) && aliases.get(lid) !== pn)) {
            throw invalid();
        }
        aliases.set(pn, lid);
        aliases.set(lid, pn);
    }
    const resolve = (jids) => {
        if (!Array.isArray(jids)) {
            throw invalid();
        }
        const result = new Set();
        for (const jid of jids) {
            const id = normalize(jid);
            const lid = isLidUser(id) ? id : aliases.get(id);
            if (!lid) {
                throw invalid();
            }
            result.add(lid);
        }
        return result;
    };
    const contacts = () => {
        if (options.contactsComplete !== true) {
            throw invalid();
        }
        return resolve(options.contacts);
    };
    const StatusDistributionMode = proto.SyncActionValue?.StatusPrivacyAction?.StatusDistributionMode;
    if (!StatusDistributionMode) {
        throw new Boom('status audience settings need a protococktail version with StatusPrivacyAction', { statusCode: 501 });
    }
    let audience;
    switch (setting?.mode) {
        case StatusDistributionMode.ALLOW_LIST:
            audience = resolve(setting.userJid);
            break;
        case StatusDistributionMode.CONTACTS:
            audience = contacts();
            break;
        case StatusDistributionMode.DENY_LIST:
            audience = contacts();
            for (const lid of resolve(setting.userJid)) {
                audience.delete(lid);
            }
            break;
        case StatusDistributionMode.CLOSE_FRIENDS:
        case StatusDistributionMode.CUSTOM_LIST: {
            const selected = setting.customLists?.filter(list => list.isSelected === true);
            const list = selected?.[0];
            if (!list?.listId ||
                selected?.length !== 1 ||
                (setting.mode === StatusDistributionMode.CLOSE_FRIENDS && list.listId !== 'close_friends')) {
                throw invalid();
            }
            const eligible = contacts();
            audience = resolve(list.userJid);
            for (const lid of audience) {
                if (!eligible.has(lid)) {
                    audience.delete(lid);
                }
            }
            break;
        }
        default:
            throw invalid();
    }
    if (options.recipients !== undefined) {
        const requested = resolve(options.recipients);
        return [...audience].filter(lid => requested.has(lid));
    }
    return [...audience];
};
