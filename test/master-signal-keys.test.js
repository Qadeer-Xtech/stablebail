import assert from 'node:assert/strict';
import test from 'node:test';
import { makeLibSignalRepository } from '../lib/Signal/libsignal.js';
import { Curve, generateSignalPubKey } from '../lib/Utils/crypto.js';
import { encodeBigEndian } from '../lib/Utils/generics.js';
import {
    askForKeys,
    assertCompleteBundle,
    isNewerThan,
    keyRequests,
    parseAndInjectE2ESessions,
    seeIdentity,
    undatedIdentities,
    xmppPreKey,
    xmppSignedPreKey
} from '../lib/Utils/signal.js';

const makeUser = (jid, fill = 1) => ({
    tag: 'user',
    attrs: { jid },
    content: [
        { tag: 'registration', attrs: {}, content: encodeBigEndian(1234) },
        { tag: 'identity', attrs: {}, content: Buffer.alloc(32, fill) },
        xmppPreKey({ public: Buffer.alloc(32, fill + 1) }, 1),
        xmppSignedPreKey({
            keyId: 1,
            keyPair: { public: Buffer.alloc(32, fill + 2) },
            signature: Buffer.alloc(64, fill)
        })
    ]
});
const answerOf = users => ({
    tag: 'iq',
    attrs: {},
    content: [{ tag: 'list', attrs: {}, content: users }]
});
const dropChild = (user, tag) => {
    user.content = user.content.filter(child => child.tag !== tag);
};
const childOf = (user, tag) => user.content.find(child => child.tag === tag);

const badDeviceCases = [
    ['no registration ID', user => dropChild(user, 'registration')],
    ['an empty registration ID', user => { childOf(user, 'registration').content = Buffer.alloc(0); }],
    ['no identity', user => dropChild(user, 'identity')],
    ['an identity of the wrong size', user => { childOf(user, 'identity').content = Buffer.alloc(31, 1); }],
    ['no signed pre-key', user => dropChild(user, 'skey')],
    ['a signed pre-key without ID', user => dropChild(childOf(user, 'skey'), 'id')],
    ['a signed pre-key without value', user => dropChild(childOf(user, 'skey'), 'value')],
    ['a signed pre-key value of the wrong size', user => { childOf(childOf(user, 'skey'), 'value').content = Buffer.alloc(31, 1); }],
    ['a signed pre-key without signature', user => dropChild(childOf(user, 'skey'), 'signature')],
    ['a signed pre-key signature of the wrong size', user => { childOf(childOf(user, 'skey'), 'signature').content = Buffer.alloc(63, 1); }],
    ['a one-time key without ID', user => dropChild(childOf(user, 'key'), 'id')],
    ['a one-time key without value', user => dropChild(childOf(user, 'key'), 'value')],
    ['no content', user => { user.content = undefined; }],
    ['no JID', user => { user.attrs = {}; }],
    ['an empty JID', user => { user.attrs.jid = ''; }],
    ['a JID without user', user => { user.attrs.jid = '@lid'; }],
    ['a JID without server', user => { user.attrs.jid = '222'; }],
    ['a JID with a non-numeric device', user => { user.attrs.jid = '222:abc@lid'; }],
    ['a JID with a negative device', user => { user.attrs.jid = '222:-1@lid'; }],
    ['a hosted device with another server', user => { user.attrs.jid = '222:99@lid'; }],
    ['a user error node', user => { user.content = [{ tag: 'error', attrs: { code: '404', text: 'gone' } }]; }]
];

for (const [name, edit] of badDeviceCases) {
    test(`incomplete keys (${name}) fail for that device only`, async () => {
        const injected = [];
        const repository = { injectE2ESession: async bundle => { injected.push(bundle.jid); } };
        const users = [makeUser('111@lid', 1), makeUser('222@lid', 4), makeUser('333@lid', 7)];
        edit(users[1]);
        const withoutKeys = new Set(['111@lid', '222@lid', '333@lid']);
        await assert.rejects(parseAndInjectE2ESessions(answerOf(users), repository, true, withoutKeys));
        assert.deepEqual(injected, ['111@lid', '333@lid']);
        assert.deepEqual([...withoutKeys], ['222@lid']);
    });
}

test('hosted device 99 and plain devices are accepted', async () => {
    const injected = [];
    const repository = { injectE2ESession: async bundle => { injected.push(bundle); } };
    const users = [
        makeUser('111:99@hosted', 1),
        makeUser('222:99@hosted.lid', 4),
        makeUser('333:0@s.whatsapp.net', 7),
        makeUser('444@lid', 10)
    ];
    await parseAndInjectE2ESessions(answerOf(users), repository, true);
    assert.deepEqual(injected.map(bundle => bundle.jid), users.map(user => user.attrs.jid));
    assert.ok(injected.every(bundle => bundle.onlyIfMissing === true));
    assert.ok(injected.every(bundle => bundle.session.identityKey.length === 33));
});

test('a bundle without a one-time pre-key is accepted', async () => {
    const injected = [];
    const repository = { injectE2ESession: async bundle => { injected.push(bundle); } };
    const user = makeUser('111@lid', 1);
    dropChild(user, 'key');
    await parseAndInjectE2ESessions(answerOf([user]), repository);
    assert.equal(injected.length, 1);
    assert.equal(injected[0].session.preKey, undefined);
});

test('a store failure is thrown as such and stops the rest', async () => {
    const attempted = [];
    const repository = {
        injectE2ESession: async bundle => {
            attempted.push(bundle.jid);
            throw new Error('disk full');
        }
    };
    const withoutKeys = new Set(['111@lid', '222@lid']);
    await assert.rejects(
        parseAndInjectE2ESessions(answerOf([makeUser('111@lid', 1), makeUser('222@lid', 4)]), repository, true, withoutKeys),
        /disk full/
    );
    assert.deepEqual(attempted, ['111@lid']);
    assert.equal(withoutKeys.size, 0);
});

test('an unusable bundle from inject counts for that device only', async () => {
    const injected = [];
    const repository = {
        injectE2ESession: async bundle => {
            if (bundle.jid === '222@lid') {
                const err = new Error('the keys are incomplete');
                err.code = 'INVALID_BUNDLE';
                throw err;
            }
            injected.push(bundle.jid);
        }
    };
    const users = [makeUser('111@lid', 1), makeUser('222@lid', 4), makeUser('333@lid', 7)];
    await assert.rejects(parseAndInjectE2ESessions(answerOf(users), repository, true), /incomplete/);
    assert.deepEqual(injected, ['111@lid', '333@lid']);
});

test('assertCompleteBundle checks the whole bundle', () => {
    const session = {
        registrationId: 1,
        identityKey: generateSignalPubKey(Buffer.alloc(32, 1)),
        signedPreKey: {
            keyId: 1,
            publicKey: Buffer.alloc(32, 2),
            signature: Buffer.alloc(64, 3)
        }
    };
    assert.doesNotThrow(() => assertCompleteBundle({ jid: '111@lid', session }));
    assert.doesNotThrow(() => assertCompleteBundle({
        jid: '111@lid',
        session: { ...session, preKey: { keyId: 2, publicKey: Buffer.alloc(32, 4) } }
    }));
    const bad = [
        { jid: '111@lid', session: { ...session, registrationId: -1 } },
        { jid: '111@lid', session: { ...session, identityKey: Buffer.alloc(33, 1) } },
        { jid: '111@lid', session: { ...session, signedPreKey: undefined } },
        { jid: '111@lid', session: { ...session, preKey: { keyId: 2, publicKey: Buffer.alloc(31, 4) } } },
        { jid: '111:99@s.whatsapp.net', session },
        undefined
    ];
    for (const bundle of bad) {
        assert.throws(() => assertCompleteBundle(bundle), err => err.code === 'INVALID_BUNDLE');
    }
});

test('key requests are numbered and forgotten when done or failed', async () => {
    const creds = {};
    const identity = Buffer.alloc(32, 1);
    const answer = await askForKeys(creds, async () => answerOf([]));
    const request = keyRequests.get(answer);
    assert.ok(request);
    await assert.rejects(askForKeys(creds, () => Promise.reject(new Error('timed out'))), /timed out/);
    seeIdentity(creds, identity);
    assert.equal(isNewerThan(request, identity), true);
    await parseAndInjectE2ESessions(answer, { injectE2ESession: async () => {} });
    assert.equal(keyRequests.has(answer), false);
    assert.equal(isNewerThan(request, identity), false);
    // nothing is noted without an open request
    seeIdentity(creds, identity);
    assert.equal(isNewerThan(request, identity), false);
});

test('an undated (offline) identity does not count as newer', async () => {
    const creds = {};
    const offlineIdentity = Buffer.alloc(32, 9);
    const liveIdentity = Buffer.alloc(32, 10);
    undatedIdentities.add(offlineIdentity);
    let arrive;
    const answerPromise = askForKeys(creds, () => new Promise(resolve => { arrive = () => resolve(answerOf([])); }));
    seeIdentity(creds, offlineIdentity);
    seeIdentity(creds, liveIdentity);
    arrive();
    const answer = await answerPromise;
    const request = keyRequests.get(answer);
    assert.equal(isNewerThan(request, offlineIdentity), false);
    assert.equal(isNewerThan(request, liveIdentity), true);
    await parseAndInjectE2ESessions(answer, { injectE2ESession: async () => {} });
});

test('bundles in an answer carry its request', async () => {
    const creds = {};
    const seen = [];
    const repository = {
        injectE2ESession: async bundle => { seen.push(keyRequests.get(bundle)); }
    };
    const answer = await askForKeys(creds, async () => answerOf([makeUser('111@lid', 1)]));
    const request = keyRequests.get(answer);
    await parseAndInjectE2ESessions(answer, repository, false);
    assert.deepEqual(seen, [request]);
});

// --- the real repository, with an in-memory key store ---

const logger = {
    trace: () => {},
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
    child: () => logger
};

const makeAccount = () => {
    const identity = Curve.generateKeyPair();
    const signedPreKeyPair = Curve.generateKeyPair();
    const creds = {
        registrationId: 1234,
        signedIdentityKey: identity,
        signedPreKey: {
            keyId: 1,
            keyPair: signedPreKeyPair,
            signature: Curve.sign(identity.private, generateSignalPubKey(signedPreKeyPair.public))
        }
    };
    const data = new Map();
    const keys = {
        get: async (type, ids) => Object.fromEntries(ids.map(id => [id, data.get(`${type}:${id}`)])),
        set: async update => {
            for (const [type, rows] of Object.entries(update)) {
                for (const [id, value] of Object.entries(rows)) {
                    if (value == null) {
                        data.delete(`${type}:${id}`);
                    }
                    else {
                        data.set(`${type}:${id}`, value);
                    }
                }
            }
        },
        transactWith: async (scope, work) => work()
    };
    const repository = makeLibSignalRepository({ creds, keys }, logger, async () => null);
    return { creds, data, repository };
};

const makePeer = (identity = Curve.generateKeyPair()) => {
    const signedPreKeyPair = Curve.generateKeyPair();
    const signedPreKey = {
        keyId: 7,
        keyPair: signedPreKeyPair,
        signature: Curve.sign(identity.private, generateSignalPubKey(signedPreKeyPair.public))
    };
    return {
        identity,
        signedPreKey,
        session: {
            registrationId: 4242,
            identityKey: generateSignalPubKey(identity.public),
            signedPreKey: {
                keyId: signedPreKey.keyId,
                publicKey: generateSignalPubKey(signedPreKeyPair.public),
                signature: signedPreKey.signature
            }
        }
    };
};

const peerAnswer = (peer, jid) => answerOf([{
    tag: 'user',
    attrs: { jid },
    content: [
        { tag: 'registration', attrs: {}, content: encodeBigEndian(peer.session.registrationId) },
        { tag: 'identity', attrs: {}, content: peer.identity.public },
        xmppSignedPreKey(peer.signedPreKey)
    ]
}]);

/** Asks for the keys; the answer carries the peer's keys and arrives when the returned function is called. */
const requestKeys = (me, peer, jid) => {
    let arrive;
    const answerPromise = askForKeys(me.creds, () => new Promise(resolve => {
        arrive = () => resolve(peerAnswer(peer, jid));
    }));
    return async onlyIfMissing => {
        arrive();
        await parseAndInjectE2ESessions(await answerPromise, me.repository, onlyIfMissing);
    };
};

const storedIdentity = me => [...me.data.entries()]
    .filter(([key]) => key.startsWith('identity-key:'))
    .map(([, value]) => Buffer.from(value.subarray(-32)).toString('hex'));
const storedSessions = me => [...me.data.entries()]
    .filter(([key]) => key.startsWith('session:'))
    .map(([key, value]) => [key, JSON.stringify(value, (k, v) => v?.type === 'Buffer' ? v.data : v instanceof Uint8Array ? [...v] : v)]);

const PEER = '9222:3@lid';

for (const onlyIfMissing of [true, false]) {
    test(`keep the session a message started since the request (onlyIfMissing: ${onlyIfMissing})`, async () => {
        const me = makeAccount();
        const before = makePeer();
        const after = makePeer();
        const finish = requestKeys(me, before, PEER);
        // the contact registered again and wrote to us: a session with the new identity
        await me.repository.injectE2ESession({ jid: PEER, session: after.session });
        await finish(onlyIfMissing);
        assert.deepEqual(storedIdentity(me), [after.identity.public.toString('hex')]);
        assert.equal((await me.repository.validateSession(PEER)).exists, true);
    });

    test(`keep the session of a later answer (onlyIfMissing: ${onlyIfMissing})`, async () => {
        const me = makeAccount();
        const before = makePeer();
        const after = makePeer();
        const first = requestKeys(me, before, PEER);
        const second = requestKeys(me, after, PEER);
        await second(onlyIfMissing);
        await first(onlyIfMissing);
        assert.deepEqual(storedIdentity(me), [after.identity.public.toString('hex')]);
    });

    test(`a later answer still replaces an earlier one (onlyIfMissing: ${onlyIfMissing})`, async () => {
        const me = makeAccount();
        const before = makePeer();
        const after = makePeer();
        const first = requestKeys(me, before, PEER);
        const second = requestKeys(me, after, PEER);
        await first(onlyIfMissing);
        await second(onlyIfMissing);
        assert.deepEqual(storedIdentity(me), [after.identity.public.toString('hex')]);
    });
}

test('replace a session from before the request', async () => {
    const me = makeAccount();
    const before = makePeer();
    const after = makePeer();
    await me.repository.injectE2ESession({ jid: PEER, session: before.session });
    await requestKeys(me, after, PEER)(false);
    assert.deepEqual(storedIdentity(me), [after.identity.public.toString('hex')]);
});

test('onlyIfMissing keeps a working session with the same identity', async () => {
    const me = makeAccount();
    const peer = makePeer();
    await me.repository.injectE2ESession({ jid: PEER, session: peer.session });
    const sessionsBefore = storedSessions(me);
    // same identity, fresh signed pre-key in the answer
    const sameIdentity = makePeer(peer.identity);
    await requestKeys(me, sameIdentity, PEER)(true);
    assert.deepEqual(storedSessions(me), sessionsBefore);
    // forced, the answer sets the session up again
    await requestKeys(me, sameIdentity, PEER)(false);
    assert.notDeepEqual(storedSessions(me), sessionsBefore);
});

test('a malformed bundle never touches the stored session or identity', async () => {
    const me = makeAccount();
    const peer = makePeer();
    await me.repository.injectE2ESession({ jid: PEER, session: peer.session });
    const sessionsBefore = storedSessions(me);
    const identityBefore = storedIdentity(me);
    const badSession = { ...makePeer().session, identityKey: Buffer.alloc(31, 1) };
    await assert.rejects(
        me.repository.injectE2ESession({ jid: PEER, session: badSession }),
        err => err.code === 'INVALID_BUNDLE'
    );
    assert.deepEqual(storedSessions(me), sessionsBefore);
    assert.deepEqual(storedIdentity(me), identityBefore);
});
