import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import test from 'node:test';
import { proto } from 'protococktail';
import { extractGroupAdminReports, extractGroupMetadata } from '../lib/Socket/groups.js';
import { validateEvent, validatePoll } from '../lib/Utils/content-checks.js';
import { buildPollAddOptionMessage, getPollAddOptionMetaNode } from '../lib/Utils/group-history.js';
import { decryptMessageAddon } from '../lib/Utils/message-addon.js';
import { buildEventEditMessage, buildEventResponseMessage, buildPollVoteMessage, getAddonMetaAttrs } from '../lib/Utils/message-addon-send.js';
import { getKeepUpdate } from '../lib/Utils/message-state.js';
import {
    generateWAMessageContent,
    getAggregateResponsesInEventMessage,
    getAggregateVotesInPollMessage,
    updateMessageWithEventResponse,
    updateMessageWithPollAddOption,
    updateMessageWithPollUpdate
} from '../lib/Utils/messages.js';
import processMessage from '../lib/Utils/process-message.js';

const GROUP = '120207000000000000@g.us';
const CREATOR = '923000000001@s.whatsapp.net';
const ME = '923000000002@s.whatsapp.net';
const ME_LID = '100000000000002@lid';
const SECRET = randomBytes(32);
const pollKey = { remoteJid: GROUP, fromMe: false, id: 'POLLID1', participant: CREATOR };
const sha256 = (data) => createHash('sha256').update(data).digest();

const decrypt = (message, key, secret = SECRET) => decryptMessageAddon(
    { key, message },
    {
        me: { id: ME, lid: ME_LID },
        getParent: async () => ({ messageSecret: secret }),
        lidMapping: { getPNForLID: async () => undefined, getLIDForPN: async () => undefined }
    }
);

test('quiz poll carries pollType QUIZ and the correct answer, single-select by default', async () => {
    const m = await generateWAMessageContent(
        { poll: { name: 'Capital?', values: ['Lahore', 'Islamabad'], correctAnswer: 'Islamabad' } },
        {}
    );
    const poll = m.pollCreationMessageV3;
    assert.ok(poll, 'quiz uses the single-select slot');
    assert.equal(poll.selectableOptionsCount, 1);
    assert.equal(poll.pollType, proto.Message.PollType.QUIZ);
    assert.equal(poll.correctAnswer.optionName, 'Islamabad');
    // survives the wire
    const decoded = proto.Message.decode(proto.Message.encode(m).finish());
    assert.equal(decoded.pollCreationMessageV3.correctAnswer.optionName, 'Islamabad');
    assert.equal(Number(decoded.pollCreationMessageV3.pollType), proto.Message.PollType.QUIZ);
});

test('quiz validation rejects an answer outside the options and allowAddOption', async () => {
    await assert.rejects(
        generateWAMessageContent({ poll: { name: 'Q', values: ['a', 'b'], correctAnswer: 'c' } }, {}),
        /correctAnswer must be one of/
    );
    await assert.rejects(
        generateWAMessageContent({ poll: { name: 'Q', values: ['a', 'b'], correctAnswer: 'a', allowAddOption: true } }, {}),
        /quiz cannot use/
    );
    await assert.rejects(
        generateWAMessageContent({ poll: { name: 'Q', values: ['a', 'b'], correctAnswer: 'a', selectableCount: 2 } }, {}),
        /selectableCount must be 1/
    );
});

test('allowAddOption and hideParticipantName emit pollCreationMessageV6, announcement stays V2', async () => {
    const v6 = await generateWAMessageContent(
        { poll: { name: 'P', values: ['a', 'b'], allowAddOption: true, hideParticipantName: true } },
        {}
    );
    assert.equal(v6.pollCreationMessageV6.allowAddOption, true);
    assert.equal(v6.pollCreationMessageV6.hideParticipantName, true);
    const decoded = proto.Message.decode(proto.Message.encode(v6).finish());
    assert.equal(decoded.pollCreationMessageV6.allowAddOption, true);
    assert.equal(decoded.pollCreationMessageV6.hideParticipantName, true);

    const announce = await generateWAMessageContent(
        { poll: { name: 'P', values: ['a', 'b'], allowAddOption: true, toAnnouncementGroup: true } },
        {}
    );
    assert.ok(announce.pollCreationMessageV2);
    assert.ok(!announce.pollCreationMessageV6);
});

test('plain poll and pin generation are unchanged', async () => {
    const multi = await generateWAMessageContent({ poll: { name: 'P', values: ['a', 'b'] } }, {});
    assert.ok(multi.pollCreationMessage);
    assert.ok(!multi.pollCreationMessage.allowAddOption);
    const single = await generateWAMessageContent({ poll: { name: 'P', values: ['a', 'b'], selectableCount: 1 } }, {});
    assert.ok(single.pollCreationMessageV3);
    const pin = await generateWAMessageContent({ pin: pollKey, type: 1, time: 604800 }, {});
    assert.equal(pin.pinInChatMessage.type, 1);
    assert.equal(pin.messageContextInfo.messageAddOnDurationInSecs, 604800);
});

test('validatePoll and validateEvent name the problems', () => {
    assert.deepEqual(validatePoll({ name: 'P', values: ['a', 'b'] }), []);
    const pollProblems = validatePoll({ name: 'x'.repeat(300), values: ['a', 'a'] });
    assert.ok(pollProblems.some(p => p.field === 'name'));
    assert.ok(pollProblems.some(p => p.problem.includes('same option twice')));
    assert.ok(validatePoll({ name: 'P', values: ['a', 'b'], correctAnswer: 'c' }).some(p => p.field === 'correctAnswer'));
    assert.deepEqual(validateEvent({ name: 'E', startDate: new Date() }), []);
    assert.ok(validateEvent({ name: 'E', startDate: new Date(), reminderOffsetSec: -1 }).some(p => p.field === 'reminderOffsetSec'));
    assert.ok(validateEvent({ name: 'x'.repeat(101), startDate: new Date() }).some(p => p.field === 'name'));
});

test('poll vote encrypts, decrypts back, and an empty vote removes', async () => {
    const vote = buildPollVoteMessage(
        { key: pollKey, selectedOptions: ['Islamabad', 'Islamabad'] },
        SECRET,
        { originalSender: CREATOR, addonSender: ME }
    );
    assert.deepEqual(getAddonMetaAttrs(vote), { polltype: 'vote', content_type: 'add_on' });
    const result = await decrypt(vote, { remoteJid: GROUP, fromMe: true, id: 'VOTE1', participant: ME });
    assert.equal(result.ok, true);
    assert.equal(result.kind, 'pollVote');
    assert.equal(result.message.selectedOptions.length, 1, 'duplicate options are deduped');
    assert.ok(Buffer.from(result.message.selectedOptions[0]).equals(sha256('Islamabad')));

    const removal = buildPollVoteMessage({ key: pollKey, selectedOptions: [] }, SECRET, { originalSender: CREATOR, addonSender: ME });
    const removed = await decrypt(removal, { remoteJid: GROUP, fromMe: true, id: 'VOTE2', participant: ME });
    assert.equal(removed.ok, true);
    assert.equal(removed.message.selectedOptions?.length ?? 0, 0);

    assert.throws(
        () => buildPollVoteMessage({ key: pollKey, selectedOptions: [''] }, SECRET, { originalSender: CREATOR, addonSender: ME }),
        /option name or its 32 byte hash/
    );
    assert.throws(
        () => buildPollVoteMessage({ key: pollKey, selectedOptions: ['a'] }, Buffer.alloc(4), { originalSender: CREATOR, addonSender: ME }),
        /32 byte message secret/
    );
});

test('image poll votes count by optionHash, added options count by name', async () => {
    const imageHash = sha256('image-bytes');
    const m = await generateWAMessageContent(
        { poll: { name: 'Pic?', values: ['cat', 'dog'], contentType: 'IMAGE', optionImageHashes: [imageHash, sha256('other')] } },
        {}
    );
    const poll = m.pollCreationMessageV3;
    const catHash = Buffer.from(poll.options[0].optionHash, 'hex');
    const aggregate = getAggregateVotesInPollMessage({
        message: m,
        pollUpdates: [
            { pollUpdateMessageKey: { remoteJid: GROUP, participant: CREATOR }, vote: { selectedOptions: [catHash] } },
            { pollUpdateMessageKey: { remoteJid: GROUP, participant: ME }, vote: { selectedOptions: [sha256('fish')] } }
        ]
    }, ME, ['fish']);
    assert.equal(aggregate.find(o => o.name === 'cat').voters.length, 1);
    assert.equal(aggregate.find(o => o.name === 'dog').voters.length, 0);
    assert.equal(aggregate.find(o => o.name === 'fish').voters.length, 1);
    assert.ok(!aggregate.some(o => o.name === 'Unknown'));
});

test('a late older vote does not overwrite a newer one', () => {
    const msg = { pollUpdates: [] };
    const key = { remoteJid: GROUP, participant: CREATOR };
    updateMessageWithPollUpdate(msg, { pollUpdateMessageKey: key, vote: { selectedOptions: [sha256('a')] }, senderTimestampMs: 2000 });
    updateMessageWithPollUpdate(msg, { pollUpdateMessageKey: key, vote: { selectedOptions: [sha256('b')] }, senderTimestampMs: 1000 });
    assert.equal(msg.pollUpdates.length, 1);
    assert.ok(Buffer.from(msg.pollUpdates[0].vote.selectedOptions[0]).equals(sha256('a')));
    updateMessageWithPollUpdate(msg, { pollUpdateMessageKey: key, vote: { selectedOptions: [] }, senderTimestampMs: 3000 });
    assert.equal(msg.pollUpdates.length, 0, 'empty vote removes');
});

test('addPollOption encrypts field 121 and decrypts back with its meta node', async () => {
    const built = buildPollAddOptionMessage(pollKey, 'fish', SECRET, CREATOR, ME);
    assert.equal(Number(built.secretEncryptedMessage.secretEncType), 5);
    assert.deepEqual(getPollAddOptionMetaNode(built).attrs, { message_association_type: 'poll_add_option', polltype: 'add_option' });
    const result = await decrypt(built, { remoteJid: GROUP, fromMe: true, id: 'ADD1', participant: ME });
    assert.equal(result.ok, true);
    assert.equal(result.kind, 'pollAddOption');
    assert.equal(result.message.pollAddOptionMessage.addOption.optionName, 'fish');
    assert.equal(result.message.pollAddOptionMessage.pollCreationMessageKey.id, 'POLLID1');
});

const runProcess = async (message, parent) => {
    const emitted = [];
    await processMessage(message, {
        ev: { emit: (event, data) => emitted.push([event, data]) },
        creds: { me: { id: ME, lid: ME_LID }, accountSettings: {} },
        signalRepository: { lidMapping: { getPNForLID: async () => undefined, getLIDForPN: async () => undefined } },
        getMessage: async () => parent,
        logger: { debug() {}, warn() {}, info() {}, error() {} },
        messageSecretStore: undefined
    });
    return emitted.filter(([event]) => event === 'messages.update');
};

test('received add-option emits messages.update, gated by allowAddOption / creator', async () => {
    const parentWith = (allowAddOption) => ({
        pollCreationMessageV6: { name: 'P', options: [{ optionName: 'a' }, { optionName: 'b' }], allowAddOption },
        messageContextInfo: { messageSecret: SECRET }
    });
    const fromMember = {
        key: { remoteJid: GROUP, fromMe: false, id: 'ADD2', participant: ME },
        message: buildPollAddOptionMessage(pollKey, 'fish', SECRET, CREATOR, ME),
        messageTimestamp: 1700000000
    };
    const allowed = await runProcess(structuredClone(fromMember), parentWith(true));
    assert.equal(allowed.length, 1);
    assert.equal(allowed[0][1][0].update.pollAddOption.addOption.optionName, 'fish');
    assert.equal(allowed[0][1][0].key.id, 'POLLID1');

    const dropped = await runProcess(structuredClone(fromMember), parentWith(false));
    assert.equal(dropped.length, 0, 'non-creator addition dropped when the poll does not allow it');

    const fromCreator = {
        key: { remoteJid: GROUP, fromMe: false, id: 'ADD3', participant: CREATOR },
        message: buildPollAddOptionMessage(pollKey, 'bird', SECRET, CREATOR, CREATOR),
        messageTimestamp: 1700000000
    };
    const creator = await runProcess(fromCreator, parentWith(false));
    assert.equal(creator.length, 1, 'creator may always add');
    assert.equal(creator[0][1][0].update.pollAddOption.addOption.optionName, 'bird');
});

test('updateMessageWithPollAddOption merges once', () => {
    const msg = { message: { pollCreationMessageV6: { name: 'P', options: [{ optionName: 'a' }] } } };
    updateMessageWithPollAddOption(msg, { addOption: { optionName: 'fish' } });
    updateMessageWithPollAddOption(msg, { addOption: { optionName: 'fish' } });
    assert.deepEqual(msg.message.pollCreationMessageV6.options.map(o => o.optionName), ['a', 'fish']);
});

test('event creation carries the reminder and floors endTime', async () => {
    const m = await generateWAMessageContent({
        event: {
            name: 'Meet',
            startDate: new Date(1700000000500),
            endDate: new Date(1700003600999),
            reminderOffsetSec: 3600,
            joinLink: 'https://call.whatsapp.com/video/abc'
        }
    }, {});
    assert.equal(m.eventMessage.startTime, 1700000000);
    assert.equal(m.eventMessage.endTime, 1700003600);
    assert.equal(m.eventMessage.hasReminder, true);
    assert.equal(m.eventMessage.reminderOffsetSec, 3600);
    assert.equal(m.eventMessage.joinLink, 'https://call.whatsapp.com/video/abc');
    await assert.rejects(
        generateWAMessageContent({ event: { name: 'E', startDate: new Date(), reminderOffsetSec: 1.5 } }, {}),
        /reminderOffsetSec/
    );
});

test('event RSVP encrypts, decrypts, and aggregates in every stored shape', async () => {
    const eventKey = { remoteJid: GROUP, fromMe: false, id: 'EVENT1', participant: CREATOR };
    const rsvp = buildEventResponseMessage({ key: eventKey, response: 'going', extraGuestCount: 2 }, SECRET, { originalSender: CREATOR, addonSender: ME });
    assert.deepEqual(getAddonMetaAttrs(rsvp), { event_type: 'response' });
    const result = await decrypt(rsvp, { remoteJid: GROUP, fromMe: true, id: 'RSVP1', participant: ME });
    assert.equal(result.ok, true);
    assert.equal(Number(result.message.response), proto.Message.EventResponseMessage.EventResponseType.GOING);
    assert.equal(result.message.extraGuestCount, 2);

    const aggregate = getAggregateResponsesInEventMessage({
        eventResponses: [
            // live-received shape
            { eventResponseMessageKey: { remoteJid: GROUP, participant: CREATOR }, response: { response: 1, timestampMs: 5 } },
            // history-sync shape
            { eventResponseMessageKey: { remoteJid: GROUP, participant: ME }, eventResponseMessage: { response: 3, timestampMs: 6 } },
            // legacy plain-string shape
            { eventResponseMessageKey: { remoteJid: GROUP, participant: '923000000003@s.whatsapp.net' }, eventResponse: 'NOT_GOING' }
        ]
    }, ME);
    assert.equal(aggregate.find(r => r.response === 'GOING').responders.length, 1);
    assert.equal(aggregate.find(r => r.response === 'MAYBE').responders.length, 1);
    assert.equal(aggregate.find(r => r.response === 'NOT_GOING').responders.length, 1);

    assert.throws(
        () => buildEventResponseMessage({ key: eventKey, response: 'perhaps' }, SECRET, { originalSender: CREATOR, addonSender: ME }),
        /going, notGoing or maybe/
    );
});

test('a late older RSVP does not overwrite a newer one', () => {
    const msg = { eventResponses: [] };
    const key = { remoteJid: GROUP, participant: CREATOR };
    updateMessageWithEventResponse(msg, { eventResponseMessageKey: key, response: { response: 1, timestampMs: 2000 } });
    updateMessageWithEventResponse(msg, { eventResponseMessageKey: key, response: { response: 2, timestampMs: 1000 } });
    assert.equal(msg.eventResponses.length, 1);
    assert.equal(msg.eventResponses[0].response.response, 1);
});

test('event edit encrypts a full replacement and decrypts back', async () => {
    const eventKey = { remoteJid: GROUP, fromMe: true, id: 'EVENT1', participant: ME };
    const edit = buildEventEditMessage({
        key: eventKey,
        name: 'Meet (moved)',
        startDate: new Date(1700000000000),
        endDate: new Date(1700003600000),
        isCancelled: false,
        reminderOffsetSec: 900
    }, SECRET, { originalSender: ME, addonSender: ME });
    assert.equal(Number(edit.secretEncryptedMessage.secretEncType), 1);
    assert.deepEqual(getAddonMetaAttrs(edit), { event_type: 'edit' });
    const result = await decrypt(edit, { remoteJid: GROUP, fromMe: true, id: 'EDIT1', participant: ME });
    assert.equal(result.ok, true);
    assert.equal(result.kind, 'eventEdit');
    const edited = result.message.protocolMessage.editedMessage.eventMessage;
    assert.equal(edited.name, 'Meet (moved)');
    assert.equal(Number(edited.reminderOffsetSec), 900);
    assert.equal(edited.hasReminder, true);

    assert.throws(
        () => buildEventEditMessage({ key: eventKey, name: ' ', startDate: new Date() }, SECRET, { originalSender: ME, addonSender: ME }),
        /eventEdit.name is required/
    );
});

test('keep and unkeep build, and getKeepUpdate reads them with the author veto', async () => {
    const target = { remoteJid: GROUP, fromMe: false, id: 'MSG1', participant: CREATOR };
    const keep = await generateWAMessageContent({ keep: target }, {});
    assert.equal(Number(keep.keepInChatMessage.keepType), proto.KeepType.KEEP_FOR_ALL);
    const unkeep = await generateWAMessageContent({ unkeep: target }, {});
    assert.equal(Number(unkeep.keepInChatMessage.keepType), proto.KeepType.UNDO_KEEP_FOR_ALL);
    await assert.rejects(generateWAMessageContent({ keep: { remoteJid: GROUP } }, {}), /require the key/);
    await assert.rejects(generateWAMessageContent({ pollVote: { key: target, selectedOptions: [] } }, {}), /only be sent through sendMessage/);

    const me = { id: ME, lid: ME_LID };
    const keepMsg = {
        key: { remoteJid: GROUP, fromMe: false, id: 'KEEP1', participant: ME },
        message: { keepInChatMessage: { key: target, keepType: proto.KeepType.KEEP_FOR_ALL, timestampMs: 2000 } }
    };
    const update = getKeepUpdate(keepMsg, me);
    assert.equal(update.action, 'keep');
    assert.equal(update.key.id, 'MSG1');
    assert.equal(update.key.participant, CREATOR);

    // the author undoes: veto, and a later non-author keep is ignored
    const undoMsg = {
        key: { remoteJid: GROUP, fromMe: false, id: 'KEEP2', participant: CREATOR },
        message: { keepInChatMessage: { key: { ...target, fromMe: true }, keepType: proto.KeepType.UNDO_KEEP_FOR_ALL, timestampMs: 3000 } }
    };
    const undo = getKeepUpdate(undoMsg, me, update);
    assert.equal(undo.action, 'undo');
    assert.equal(undo.authorVeto, true);
    const rekeep = {
        key: { remoteJid: GROUP, fromMe: false, id: 'KEEP3', participant: ME },
        message: { keepInChatMessage: { key: target, keepType: proto.KeepType.KEEP_FOR_ALL, timestampMs: 4000 } }
    };
    assert.equal(getKeepUpdate(rekeep, me, undo), undefined);
    // an older change is ignored
    assert.equal(getKeepUpdate(keepMsg, me, undo), undefined);
});

test('group metadata parses suspended and allowAdminReports; admin reports parse', () => {
    const metadata = extractGroupMetadata({
        tag: 'iq',
        attrs: {},
        content: [{
            tag: 'group',
            attrs: { id: '120207000000000000', subject: 'G', creator: CREATOR },
            content: [
                { tag: 'allow_admin_reports', attrs: {} },
                { tag: 'suspended', attrs: {} },
                { tag: 'participant', attrs: { jid: CREATOR, type: 'superadmin' } }
            ]
        }]
    });
    assert.equal(metadata.allowAdminReports, true);
    assert.equal(metadata.suspended, true);

    const plain = extractGroupMetadata({
        tag: 'iq',
        attrs: {},
        content: [{ tag: 'group', attrs: { id: '120207000000000000', subject: 'G' }, content: [] }]
    });
    assert.equal(plain.allowAdminReports, false);
    assert.equal(plain.suspended, false);

    const reports = extractGroupAdminReports({
        tag: 'iq',
        attrs: {},
        content: [{
            tag: 'reports',
            attrs: {},
            content: [{
                tag: 'report',
                attrs: { message_id: 'MSG9' },
                content: [{ tag: 'reporter', attrs: { jid: ME, timestamp: '1700000000' } }]
            }, { tag: 'report', attrs: {}, content: [] }]
        }]
    });
    assert.deepEqual(reports, [{ messageId: 'MSG9', reporters: [{ jid: ME, timestamp: 1700000000 }] }]);
    assert.deepEqual(extractGroupAdminReports({ tag: 'iq', attrs: {}, content: [] }), []);
});
