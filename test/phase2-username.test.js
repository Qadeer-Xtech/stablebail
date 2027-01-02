import assert from 'node:assert/strict';
import test from 'node:test';
import { Boom } from '@hapi/boom';
import { makeUsernameHelpers } from '../lib/Socket/chats.js';
import { makeOnWhatsApp } from '../lib/Socket/socket.js';
import { QueryIds } from '../lib/Types/Mex.js';
import { UsernameErrorCode } from '../lib/Types/Username.js';
import { makeAddressChangeFilter } from '../lib/Utils/account-notifications.js';
import { OnDemandLRU } from '../lib/Utils/bounded-lru.js';
import { decodeMessageNode, extractAddressingContext } from '../lib/Utils/decode-wa-message.js';
import { getGroupMetadataUsernames, getMessageKeyUsernames, isUsernameKey, normalizeUsername, USERNAME_MAX_LENGTH, validateUsername } from '../lib/Utils/username.js';
import { USyncQuery, USyncUser } from '../lib/WAUSync/index.js';
import { USyncLIDProtocol } from '../lib/WAUSync/Protocols/UsyncLIDProtocol.js';
import { USyncUsernameProtocol } from '../lib/WAUSync/Protocols/USyncUsernameProtocol.js';

test('validateUsername follows the local username rules', () => {
    assert.equal(validateUsername('qadeer.khan_1'), undefined);
    assert.equal(validateUsername('abc'), undefined);
    assert.equal(validateUsername('a'.repeat(USERNAME_MAX_LENGTH)), undefined);
    assert.equal(validateUsername('ab'), 'INVALID_LENGTH');
    assert.equal(validateUsername('a'.repeat(USERNAME_MAX_LENGTH + 1)), 'INVALID_LENGTH');
    assert.equal(validateUsername('bad-name'), 'INVALID_CHARACTER');
    assert.equal(validateUsername('@qadeer'), 'INVALID_CHARACTER');
    assert.equal(validateUsername('12345'), 'INVALID_NO_LETTERS');
    assert.equal(validateUsername('___'), 'INVALID_NO_LETTERS');
    assert.equal(validateUsername('.qadeer'), 'INVALID_PERIODS');
    assert.equal(validateUsername('qadeer.'), 'INVALID_PERIODS');
    assert.equal(validateUsername('qa..deer'), 'INVALID_PERIODS');
    assert.equal(validateUsername('www.qadeer'), 'INVALID_WWW_PREFIX');
    assert.equal(validateUsername('qadeer.com'), 'INVALID_DOMAIN_SUFFIX');
    assert.equal(validateUsername('mywhatsappname'), 'INVALID_WORD');
    assert.equal(validateUsername('INSTAGRAMfan'), 'INVALID_WORD');
});

test('username key, normalize, error codes and MEX query ids', () => {
    assert.equal(isUsernameKey('1234'), true);
    assert.equal(isUsernameKey('ABC123'), true);
    assert.equal(isUsernameKey('12345'), false);
    assert.equal(isUsernameKey('abc123'), false);
    assert.equal(isUsernameKey('AB12'), false);
    assert.equal(isUsernameKey(undefined), false);
    assert.equal(normalizeUsername('@qadeer'), 'qadeer');
    assert.equal(normalizeUsername('qadeer'), 'qadeer');
    assert.equal(UsernameErrorCode.NOT_AVAILABLE, 40601);
    assert.equal(UsernameErrorCode.SET_OVER_LIMIT, 40602);
    assert.equal(UsernameErrorCode.CHANGE_BLOCKED, 40603);
    assert.equal(UsernameErrorCode.KEY_REQUESTOR_RATE_LIMITED, 42901);
    assert.equal(UsernameErrorCode.KEY_REQUESTEE_RATE_LIMITED, 42902);
    assert.equal(QueryIds.USERNAME_GET, '25347099718279209');
    assert.equal(QueryIds.USERNAME_SET, '25757341163897635');
    assert.equal(QueryIds.USERNAME_CHECK, '26122779627399568');
    assert.equal(QueryIds.USERNAME_KEY_SET, '9749436995157074');
});

test('message key and group metadata usernames prefer the LID', () => {
    assert.deepEqual(
        getMessageKeyUsernames({
            remoteJid: '111@s.whatsapp.net',
            remoteJidAlt: '222@lid',
            remoteJidUsername: 'remote_user',
            participant: '333@s.whatsapp.net',
            participantAlt: '444@hosted.lid',
            participantUsername: 'part_user'
        }),
        [
            { id: '222@lid', username: 'remote_user' },
            { id: '444@hosted.lid', username: 'part_user' }
        ]
    );
    assert.deepEqual(
        getMessageKeyUsernames({ remoteJid: '111@s.whatsapp.net', remoteJidUsername: 'remote_user' }),
        [
            { id: '111@s.whatsapp.net', username: 'remote_user' },
            { id: undefined, username: undefined }
        ]
    );
    assert.deepEqual(
        getGroupMetadataUsernames({
            owner: '111@lid',
            ownerUsername: 'owner_user',
            subjectOwner: '222@lid',
            subjectOwnerUsername: undefined,
            descOwner: undefined,
            descOwnerUsername: undefined,
            participants: [
                { id: '333@s.whatsapp.net', lid: '444@lid', username: 'member_user' },
                { id: '555@lid', username: 'lid_member' }
            ]
        }),
        [
            { id: '111@lid', username: 'owner_user' },
            { id: '222@lid', username: undefined },
            { id: undefined, username: undefined },
            { id: '444@lid', username: 'member_user' },
            { id: '555@lid', username: 'lid_member' }
        ]
    );
    // metadata without a participants array must not throw
    assert.equal(getGroupMetadataUsernames({}).length, 3);
});

test('username USync parser reads Buffer content, empty means none', () => {
    const protocol = new USyncUsernameProtocol();
    assert.equal(protocol.parser({ tag: 'username', attrs: {}, content: Buffer.from('qadeer', 'utf-8') }), 'qadeer');
    assert.equal(protocol.parser({ tag: 'username', attrs: {}, content: new Uint8Array(Buffer.from('khan', 'utf-8')) }), 'khan');
    assert.equal(protocol.parser({ tag: 'username', attrs: {}, content: 'plain' }), 'plain');
    assert.equal(protocol.parser({ tag: 'username', attrs: {}, content: Buffer.alloc(0) }), null);
    assert.equal(protocol.parser({ tag: 'username', attrs: {}, content: '' }), null);
    assert.equal(protocol.parser({ tag: 'username', attrs: {} }), null);
    assert.equal(protocol.parser({ tag: 'other', attrs: {}, content: 'x' }), null);
    assert.throws(
        () => protocol.parser({ tag: 'username', attrs: {}, content: [{ tag: 'error', attrs: { code: '404', text: 'nope' } }] }),
        /nope/
    );
});

test('LID USync parser guards error children and missing val', () => {
    const protocol = new USyncLIDProtocol();
    assert.equal(protocol.parser({ tag: 'lid', attrs: { val: '222@lid' } }), '222@lid');
    assert.equal(protocol.parser({ tag: 'lid', attrs: {} }), null);
    assert.equal(protocol.parser({ tag: 'lid', attrs: { val: '' } }), null);
    assert.equal(
        protocol.parser({ tag: 'lid', attrs: { val: '222@lid' }, content: [{ tag: 'error', attrs: { code: '500' } }] }),
        null
    );
    assert.equal(protocol.parser({ tag: 'other', attrs: { val: 'x' } }), null);
});

test('USyncQuery result exposes pn_jid as pn and parses username buffers', () => {
    const query = new USyncQuery().withLIDProtocol().withUsernameProtocol();
    query.withUser(new USyncUser().withId('222@lid'));
    const result = query.parseUSyncQueryResult({
        tag: 'iq',
        attrs: { type: 'result' },
        content: [
            {
                tag: 'usync',
                attrs: {},
                content: [
                    {
                        tag: 'list',
                        attrs: {},
                        content: [
                            {
                                tag: 'user',
                                attrs: { jid: '222@lid', pn_jid: '111@s.whatsapp.net' },
                                content: [
                                    { tag: 'lid', attrs: { val: '222@lid' } },
                                    { tag: 'username', attrs: {}, content: Buffer.from('qadeer', 'utf-8') }
                                ]
                            }
                        ]
                    }
                ]
            }
        ]
    });
    assert.deepEqual(result.list, [{ lid: '222@lid', username: 'qadeer', id: '222@lid', pn: '111@s.whatsapp.net' }]);
});

const makeHelpers = (overrides = {}) => {
    const events = [];
    const mexCalls = [];
    const deps = {
        ev: { emit: (event, arg) => events.push([event, arg]) },
        authState: { creds: { me: { id: '111@s.whatsapp.net', lid: '222@lid' } } },
        query: async () => {
            throw new Error('query not stubbed');
        },
        generateMessageTag: () => 'tag-1',
        executeUSyncQuery: async () => ({ list: [] }),
        shouldIgnoreJid: jid => jid === '999@lid',
        executeWMexQuery: async (variables, queryId, dataPath) => {
            mexCalls.push({ variables, queryId, dataPath });
            return { result: 'SUCCESS' };
        },
        ...overrides
    };
    if (!overrides.ev) {
        // the real socket applies creds.update onto the credentials object
        deps.ev = {
            emit: (event, arg) => {
                events.push([event, arg]);
                if (event === 'creds.update') {
                    Object.assign(deps.authState.creds, arg);
                }
            }
        };
    }
    return { helpers: makeUsernameHelpers(deps), events, mexCalls, deps };
};

test('learnUsernames emits once, dedups, normalizes hosted and strips @', () => {
    const { helpers, events } = makeHelpers();
    helpers.learnUsernames([{ id: '333@hosted.lid', username: '@member' }]);
    helpers.learnUsernames([{ id: '333@lid', username: 'member' }]);
    assert.deepEqual(events, [['contacts.update', [{ id: '333@lid', username: 'member' }]]]);
    assert.equal(helpers.getKnownUsername('333@hosted.lid'), 'member');
    // ignored: shouldIgnoreJid, oversized, empty, missing id
    helpers.learnUsernames([
        { id: '999@lid', username: 'ignored' },
        { id: '444@lid', username: 'x'.repeat(USERNAME_MAX_LENGTH + 1) },
        { id: '555@lid', username: '' },
        { id: undefined, username: 'nobody' },
        { id: '666@lid', username: undefined }
    ]);
    assert.equal(events.length, 1);
    // removal emits username: undefined exactly once
    helpers.learnUsernames([{ id: '333@lid', username: null }]);
    helpers.learnUsernames([{ id: '333@lid', username: null }]);
    assert.deepEqual(events[1], ['contacts.update', [{ id: '333@lid', username: undefined }]]);
    assert.equal(events.length, 2);
    assert.equal(helpers.getKnownUsername('333@lid'), undefined);
});

test('learnUsernames explicit changes reject stale traffic', () => {
    const { helpers, events } = makeHelpers();
    helpers.learnUsernames([{ id: '333@lid', username: 'new_name' }], 200, true);
    helpers.learnUsernames([{ id: '333@lid', username: 'old_name' }], 100);
    assert.equal(helpers.getKnownUsername('333@lid'), 'new_name');
    assert.equal(events.length, 1);
    helpers.learnUsernames([{ id: '333@lid', username: null }], 300, true);
    helpers.learnUsernames([{ id: '333@lid', username: 'old_name' }], 250);
    assert.equal(helpers.getKnownUsername('333@lid'), undefined);
    assert.equal(events.length, 2);
});

test('getKnownUsername answers own LID from creds; endUsernames clears', () => {
    const { helpers, deps } = makeHelpers();
    deps.authState.creds.me.username = '@mine';
    assert.equal(helpers.getKnownUsername('222@lid'), 'mine');
    assert.equal(helpers.getKnownUsername('222@hosted.lid'), 'mine');
    helpers.learnUsernames([{ id: '333@lid', username: 'member' }]);
    helpers.endUsernames();
    assert.equal(helpers.getKnownUsername('333@lid'), undefined);
});

test('getUsername syncs creds.me.username and maps 404 to nulls', async () => {
    const { helpers, events } = makeHelpers({
        executeWMexQuery: async () => ({ username_info: { username: '@mine', state: 'ACTIVE', pin: '1234' } })
    });
    assert.deepEqual(await helpers.getUsername(), { username: 'mine', state: 'ACTIVE', key: '1234' });
    assert.deepEqual(events, [['creds.update', { me: { id: '111@s.whatsapp.net', lid: '222@lid', username: 'mine' } }]]);

    const missing = makeHelpers({
        executeWMexQuery: async () => {
            throw new Boom('not found', { statusCode: 404 });
        }
    });
    missing.deps.authState.creds.me.username = 'old_name';
    assert.deepEqual(await missing.helpers.getUsername(), { username: null, state: null, key: null });
    assert.equal(missing.events[0][1].me.username, undefined);

    const failing = makeHelpers({
        executeWMexQuery: async () => {
            throw new Boom('Failed to parse WMex response.', { statusCode: 502 });
        }
    });
    await assert.rejects(failing.helpers.getUsername(), err => err.output.statusCode === 502);
});

test('setUsername reads state first and sends reserved flag; remove sends empty variables', async () => {
    const calls = [];
    const { helpers, events } = makeHelpers({
        executeWMexQuery: async (variables, queryId, dataPath) => {
            calls.push({ variables, queryId, dataPath });
            if (queryId === QueryIds.USERNAME_GET) {
                return { username_info: { username: 'held_name', state: 'RESERVED' } };
            }
            return { result: 'SUCCESS' };
        }
    });
    await helpers.setUsername('@new_name');
    assert.equal(calls.length, 2);
    assert.equal(calls[1].queryId, QueryIds.USERNAME_SET);
    assert.equal(calls[1].dataPath, 'xwa2_username_set');
    assert.equal(calls[1].variables.input, 'new_name');
    assert.equal(calls[1].variables.reserved, true);
    assert.equal(calls[1].variables.source, 'USER_INPUT');
    assert.ok(calls[1].variables.session_id);
    assert.equal(events.at(-1)[1].me.username, 'new_name');

    await helpers.removeUsername();
    assert.deepEqual(calls.at(-1).variables, {});
    assert.equal(events.at(-1)[1].me.username, undefined);

    await assert.rejects(helpers.setUsername('bad-name'), err => err.output.statusCode === 400 && err.data.error === 'INVALID_CHARACTER');
});

test('checkUsernameAvailability and username key helpers', async () => {
    const calls = [];
    const { helpers } = makeHelpers({
        executeWMexQuery: async (variables, queryId) => {
            calls.push({ variables, queryId });
            return { result: 'FAILURE', suggestions: ['qadeer1', 'qadeer_2'] };
        }
    });
    assert.deepEqual(await helpers.checkUsernameAvailability('@qadeer'), {
        available: false,
        suggestions: ['qadeer1', 'qadeer_2']
    });
    assert.equal(calls[0].queryId, QueryIds.USERNAME_CHECK);
    assert.equal(calls[0].variables.input, 'qadeer');

    await assert.rejects(helpers.setUsernameKey('abc123'), err => err.output.statusCode === 400);
    assert.equal(calls.length, 1, 'invalid key must not reach the network');
    // SUCCESS is required: the stub answers FAILURE, so a valid key still throws
    await assert.rejects(helpers.setUsernameKey('ABC123'), /Failed to set username key/);
    assert.deepEqual(calls.at(-1).variables, { pin: 'ABC123' });
    assert.equal(calls.at(-1).queryId, QueryIds.USERNAME_KEY_SET);
    await assert.rejects(helpers.removeUsernameKey(), /Failed to set username key/);
    assert.deepEqual(calls.at(-1).variables, {});
});

test('applySyncedOwnUsername respects explicit-change timestamps', async () => {
    const { helpers, events } = makeHelpers();
    helpers.learnUsernames([{ id: '222@lid', username: 'synced_name' }], 200, true);
    await helpers.applySyncedOwnUsername('stale_name', 100);
    assert.equal(events.filter(([event]) => event === 'creds.update').length, 0);
    await helpers.applySyncedOwnUsername('synced_name', 300);
    const credsUpdates = events.filter(([event]) => event === 'creds.update');
    assert.equal(credsUpdates.length, 1);
    assert.equal(credsUpdates[0][1].me.username, 'synced_name');
});

test('fetchUsernames queries the username protocol and learns results', async () => {
    let seenQuery;
    const { helpers, events } = makeHelpers({
        executeUSyncQuery: async usyncQuery => {
            seenQuery = usyncQuery;
            return {
                list: [
                    { id: '333@lid', username: 'member' },
                    { id: '444@lid' }
                ]
            };
        }
    });
    assert.deepEqual(await helpers.fetchUsernames('333@lid', '444@lid'), [
        { id: '333@lid', username: 'member' },
        { id: '444@lid', username: null }
    ]);
    assert.deepEqual(seenQuery.protocols.map(p => p.name), ['username']);
    assert.deepEqual(seenQuery.users.map(u => u.id), ['333@lid', '444@lid']);
    // a fetched `null` is learned as a removal, so the app is told once
    assert.deepEqual(events, [
        [
            'contacts.update',
            [
                { id: '333@lid', username: 'member' },
                { id: '444@lid', username: undefined }
            ]
        ]
    ]);
});

const resolveReply = (userAttrs, contactAttrs, contactContent) => ({
    tag: 'iq',
    attrs: { type: 'result' },
    content: [
        {
            tag: 'usync',
            attrs: {},
            content: [
                {
                    tag: 'list',
                    attrs: {},
                    content: userAttrs
                        ? [
                              {
                                  tag: 'user',
                                  attrs: userAttrs,
                                  content: [{ tag: 'contact', attrs: contactAttrs, ...(contactContent ? { content: contactContent } : {}) }]
                              }
                          ]
                        : []
                }
            ]
        }
    ]
});

test('resolveUsername found, keyRequired, out and empty replies', async () => {
    let sentNode;
    const found = makeHelpers({
        query: async node => {
            sentNode = node;
            return resolveReply({ jid: '333@lid' }, { username: 'member' });
        }
    });
    assert.deepEqual(await found.helpers.resolveUsername('@member', { key: '1234' }), { lid: '333@lid', username: 'member' });
    const usyncNode = sentNode.content[0];
    assert.equal(usyncNode.content[0].content[0].attrs.addressing_mode, 'lid');
    assert.deepEqual(usyncNode.content[1].content[0].content[0].attrs, { username: 'member', pin: '1234' });
    assert.deepEqual(found.events, [['contacts.upsert', [{ id: '333@lid', username: 'member' }]]]);
    assert.equal(found.helpers.getKnownUsername('333@lid'), 'member');

    const noKey = makeHelpers({ query: async node => ((sentNode = node), resolveReply({}, { username: 'member' })) });
    assert.deepEqual(await noKey.helpers.resolveUsername('member'), { keyRequired: true });
    assert.deepEqual(sentNode.content[0].content[1].content[0].content[0].attrs, { username: 'member' });

    const out = makeHelpers({ query: async () => resolveReply({ jid: '333@lid' }, { type: 'out' }) });
    assert.equal(await out.helpers.resolveUsername('ghost'), null);

    const empty = makeHelpers({ query: async () => resolveReply(null, {}) });
    assert.equal(await empty.helpers.resolveUsername('ghost'), null);

    const errored = makeHelpers({
        query: async () => resolveReply({ jid: '333@lid' }, {}, [{ tag: 'error', attrs: { code: '429', text: 'slow down' } }])
    });
    await assert.rejects(errored.helpers.resolveUsername('member'), /slow down/);
});

test('decode fromMe is server-aware: same digits on the other server are a stranger', () => {
    const meId = '123@s.whatsapp.net';
    const meLid = '456@lid';
    const dm = from => decodeMessageNode({ tag: 'message', attrs: { id: '1', from, t: '1700000000' } }, meId, meLid).fullMessage.key;
    assert.equal(dm('123@s.whatsapp.net').fromMe, true);
    assert.equal(dm('123@hosted').fromMe, true);
    assert.equal(dm('456@lid').fromMe, true);
    assert.equal(dm('456@hosted.lid').fromMe, true);
    assert.equal(dm('123@lid').fromMe, false, 'LID with my phone digits is not me');
    assert.equal(dm('123@hosted.lid').fromMe, false);
    assert.equal(dm('456@s.whatsapp.net').fromMe, false, 'phone number with my LID digits is not me');
    assert.equal(dm('456@hosted').fromMe, false);
    assert.equal(dm('789@lid').fromMe, false);

    const group = participant =>
        decodeMessageNode(
            { tag: 'message', attrs: { id: '1', from: '120363@g.us', participant, t: '1700000000' } },
            meId,
            meLid
        ).fullMessage.key;
    assert.equal(group('456@lid').fromMe, true);
    assert.equal(group('123@lid').fromMe, false);
    assert.equal(group('456@s.whatsapp.net').fromMe, false);
    assert.equal(group('123@s.whatsapp.net').fromMe, true);

    const status = participant =>
        decodeMessageNode(
            { tag: 'message', attrs: { id: '1', from: 'status@broadcast', participant, t: '1700000000' } },
            meId,
            meLid
        );
    assert.equal(status('456@lid').fullMessage.key.fromMe, true);
    assert.equal(status('456@lid').msgType, 'direct_peer_status');
    assert.equal(status('123@lid').fullMessage.key.fromMe, false);
    assert.equal(status('123@lid').msgType, 'other_status');

    const newsletter = from =>
        decodeMessageNode({ tag: 'message', attrs: { id: '1', from, t: '1700000000' } }, meId, meLid).fullMessage.key;
    assert.equal(newsletter('456@newsletter').fromMe, false);
    assert.equal(newsletter('789@newsletter').fromMe, false);
});

test('decode recipient stanzas: only my own copies, remoteJidAlt is the recipient alt', () => {
    const meId = '123@s.whatsapp.net';
    const meLid = '456@lid';
    assert.throws(
        () =>
            decodeMessageNode(
                { tag: 'message', attrs: { id: '1', from: '123@lid', recipient: '789@lid', t: '1700000000' } },
                meId,
                meLid
            ),
        /receipient present, but msg not from me/
    );
    const key = decodeMessageNode(
        {
            tag: 'message',
            attrs: {
                id: '1',
                from: '456@lid',
                recipient: '789@lid',
                addressing_mode: 'lid',
                peer_recipient_pn: '7890@s.whatsapp.net',
                peer_recipient_username: 'recipient_user',
                t: '1700000000'
            }
        },
        meId,
        meLid
    ).fullMessage.key;
    assert.equal(key.fromMe, true);
    assert.equal(key.remoteJid, '789@lid');
    assert.equal(key.remoteJidAlt, '7890@s.whatsapp.net');
    assert.equal(key.remoteJidUsername, 'recipient_user');

    // peer_recipient_* is not the sender alt when a recipient is present
    const ctx = extractAddressingContext({
        attrs: { from: '456@lid', recipient: '789@lid', addressing_mode: 'lid', peer_recipient_pn: '7890@s.whatsapp.net' }
    });
    assert.equal(ctx.senderAlt, undefined);
    assert.equal(ctx.recipientAlt, '7890@s.whatsapp.net');
    // without a recipient it is the peer sender alt (legacy self stanza)
    const peerCtx = extractAddressingContext({
        attrs: { from: '789@lid', addressing_mode: 'lid', peer_recipient_pn: '7890@s.whatsapp.net' }
    });
    assert.equal(peerCtx.senderAlt, '7890@s.whatsapp.net');
});

const makeOnWhatsAppStub = ({ phoneList = [], lidList = [], lidError, storedPn = null } = {}) => {
    const queries = [];
    const stored = [];
    const onWhatsApp = makeOnWhatsApp({
        logger: { warn: () => {} },
        lidMapping: {
            getPNForLID: async () => storedPn,
            storeLIDPNMappings: async pairs => stored.push(...pairs)
        },
        executeUSyncQuery: async usyncQuery => {
            queries.push(usyncQuery);
            const protocols = usyncQuery.protocols.map(p => p.name);
            if (protocols.includes('contact')) {
                return { list: phoneList };
            }
            if (lidError) {
                throw lidError;
            }
            return { list: lidList };
        }
    });
    return { onWhatsApp, queries, stored };
};

test('onWhatsApp phone input keeps shape and adds lid when answered', async () => {
    const { onWhatsApp, queries, stored } = makeOnWhatsAppStub({
        phoneList: [{ id: '111@s.whatsapp.net', contact: true, lid: '222@lid' }]
    });
    assert.deepEqual(await onWhatsApp('111@s.whatsapp.net'), [{ jid: '111@s.whatsapp.net', exists: true, lid: '222@lid' }]);
    assert.deepEqual(queries[0].protocols.map(p => p.name), ['contact', 'lid']);
    assert.deepEqual(stored, [{ lid: '222@lid', pn: '111@s.whatsapp.net' }]);

    const noLid = makeOnWhatsAppStub({ phoneList: [{ id: '111@s.whatsapp.net', contact: true }] });
    assert.deepEqual(await noLid.onWhatsApp('+111'), [{ jid: '111@s.whatsapp.net', exists: true }]);

    const absent = makeOnWhatsAppStub({ phoneList: [{ id: '111@s.whatsapp.net', contact: false }] });
    assert.deepEqual(await absent.onWhatsApp('111'), []);
});

test('onWhatsApp LID input queries the server instead of skipping', async () => {
    const withPn = makeOnWhatsAppStub({ lidList: [{ id: '222@lid', lid: '222@lid', pn: '111@s.whatsapp.net' }] });
    assert.deepEqual(await withPn.onWhatsApp('222@lid'), [{ jid: '111@s.whatsapp.net', exists: true, lid: '222@lid' }]);
    assert.deepEqual(withPn.queries[0].protocols.map(p => p.name), ['lid']);
    assert.deepEqual(withPn.queries[0].users.map(u => u.id), ['222@lid']);
    assert.deepEqual(withPn.stored, [{ lid: '222@lid', pn: '111@s.whatsapp.net' }]);

    const storedOnly = makeOnWhatsAppStub({ lidList: [{ id: '222@lid', lid: '222@lid' }], storedPn: '111@s.whatsapp.net' });
    assert.deepEqual(await storedOnly.onWhatsApp('222@hosted.lid'), [
        { jid: '111@s.whatsapp.net', exists: true, lid: '222@lid' }
    ]);

    const hidden = makeOnWhatsAppStub({ lidList: [{ id: '222@lid', lid: '222@lid' }] });
    assert.deepEqual(await hidden.onWhatsApp('222@lid'), [{ jid: '222@lid', exists: true, lid: '222@lid' }]);

    const unknown = makeOnWhatsAppStub({ lidList: [] });
    assert.deepEqual(await unknown.onWhatsApp('222@lid'), []);
});

test('onWhatsApp mixed input survives LID query failure; LID-only failure throws', async () => {
    const mixed = makeOnWhatsAppStub({
        phoneList: [{ id: '111@s.whatsapp.net', contact: true }],
        lidError: new Error('lid lookup down')
    });
    assert.deepEqual(await mixed.onWhatsApp('111@s.whatsapp.net', '222@lid'), [{ jid: '111@s.whatsapp.net', exists: true }]);

    const lidOnly = makeOnWhatsAppStub({ lidError: new Error('lid lookup down') });
    await assert.rejects(lidOnly.onWhatsApp('222@lid'), /lid lookup down/);

    const none = makeOnWhatsAppStub();
    assert.deepEqual(await none.onWhatsApp(), []);
    assert.equal(none.queries.length, 0);
});

test('address change filter: once, never stale, unhandled may retry', () => {
    const accept = makeAddressChangeFilter();
    const first = accept('111@lid', '222@lid', 100);
    assert.equal(typeof first, 'function');
    // not marked handled yet: the same change is let through again
    assert.equal(typeof accept('111@lid', '222@lid', 100), 'function');
    first();
    assert.equal(accept('111@lid', '222@lid', 100), undefined, 'duplicate after handled');
    assert.equal(accept('222@lid', '333@lid', 50), undefined, 'older than the last change of 222@lid');
    assert.equal(typeof accept('222@lid', '333@lid', 150), 'function');
});

test('OnDemandLRU allocates lazily, evicts past the bound and clears', () => {
    const cache = new OnDemandLRU(2);
    assert.equal(cache.size, 0);
    assert.equal(cache.get('a'), undefined);
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);
    assert.equal(cache.size, 2);
    assert.equal(cache.has('a'), false);
    assert.equal(cache.peek('c'), 3);
    cache.clear();
    assert.equal(cache.size, 0);
    assert.deepEqual([...cache.keys()], []);
});
