import { isSignalError } from 'libsignal';
import { KEY_BUNDLE_TYPE } from '../Defaults/index.js';
import { assertNodeErrorFree, getBinaryNodeChild, getBinaryNodeChildBuffer, getBinaryNodeChildren, getBinaryNodeChildUInt, getServerFromDomainType, jidDecode, S_WHATSAPP_NET, WAJIDDomains } from '../WABinary/index.js';
import { Curve, generateSignalPubKey } from './crypto.js';
import { encodeBigEndian } from './generics.js';
function chunk(array, size) {
    const chunks = [];
    for (let i = 0; i < array.length; i += size) {
        chunks.push(array.slice(i, i + size));
    }
    return chunks;
}
export const createSignalIdentity = (wid, accountSignatureKey) => {
    return {
        identifier: { name: wid, deviceId: 0 },
        identifierKey: generateSignalPubKey(accountSignatureKey)
    };
};
export const getPreKeys = async ({ get }, min, limit) => {
    const idList = [];
    for (let id = min; id < limit; id++) {
        idList.push(id.toString());
    }
    return get('pre-key', idList);
};
export const generateOrGetPreKeys = (creds, range) => {
    const avaliable = creds.nextPreKeyId - creds.firstUnuploadedPreKeyId;
    const remaining = range - avaliable;
    const lastPreKeyId = creds.nextPreKeyId + remaining - 1;
    const newPreKeys = {};
    if (remaining > 0) {
        for (let i = creds.nextPreKeyId; i <= lastPreKeyId; i++) {
            newPreKeys[i] = Curve.generateKeyPair();
        }
    }
    return {
        newPreKeys,
        lastPreKeyId,
        preKeysRange: [creds.firstUnuploadedPreKeyId, range]
    };
};
export const xmppSignedPreKey = (key) => ({
    tag: 'skey',
    attrs: {},
    content: [
        { tag: 'id', attrs: {}, content: encodeBigEndian(key.keyId, 3) },
        { tag: 'value', attrs: {}, content: key.keyPair.public },
        { tag: 'signature', attrs: {}, content: key.signature }
    ]
});
export const xmppPreKey = (pair, id) => ({
    tag: 'key',
    attrs: {},
    content: [
        { tag: 'id', attrs: {}, content: encodeBigEndian(id, 3) },
        { tag: 'value', attrs: {}, content: pair.public }
    ]
});
const isValidUInt = (n) => typeof n === 'number' && Number.isInteger(n) && n >= 0;
const invalidBundleError = (message) => {
    const err = new Error(message);
    err.code = 'INVALID_BUNDLE';
    return err;
};
const isSignalPublicKey = (key) => key instanceof Uint8Array &&
    (key.length === 32 || (key.length === 33 && key[0] === KEY_BUNDLE_TYPE[0]));
/**
 * Throws if the keys of a device can't be used. Checked before the session is
 * set up, so the error counts for this device only and the other devices in
 * the same answer still get their sessions. A malformed bundle must never
 * reach the session store: it would replace a working session (or the stored
 * identity) with one that can never decrypt.
 */
export const assertCompleteBundle = (bundle) => {
    const { jid, session } = bundle ?? {};
    const { user, device, server } = jidDecode(jid) ?? {};
    const isHosted = server === 'hosted' || server === 'hosted.lid';
    if (!user || !server ||
        (device !== undefined && (!Number.isInteger(device) || device < 0)) ||
        (device === 99 && !isHosted)) {
        throw invalidBundleError('the keys are for a malformed JID');
    }
    const { registrationId, identityKey, signedPreKey, preKey } = session ?? {};
    if (!isValidUInt(registrationId) ||
        !isSignalPublicKey(identityKey) ||
        !isValidUInt(signedPreKey?.keyId) ||
        !isSignalPublicKey(signedPreKey?.publicKey) ||
        !(signedPreKey?.signature instanceof Uint8Array) ||
        signedPreKey.signature.length !== 64 ||
        (preKey && (!isValidUInt(preKey.keyId) || !isSignalPublicKey(preKey.publicKey)))) {
        throw invalidBundleError('the keys are incomplete');
    }
};
/**
 * Tells whether a session is newer than the keys in an answer. A contact can
 * register again after we asked for their keys and write to us before the
 * answer is used; their message starts a session with the new identity, and
 * the keys in the answer are of the old registration. Requests for keys are
 * numbered, and while one is open the identities that arrive are noted, so an
 * answer no longer replaces a session that a message or a later answer has
 * started since the request. Identities from the offline queue are older than
 * the request and don't count (see `undatedIdentities`).
 */
/** Only while a request of these credentials is open: which identities were seen, and when */
const openKeyRequests = new WeakMap();
/** Orders the requests and the messages. It is not a time, which the system can change. */
let keyRequestOrder = 0;
/** The request that an answer, or the keys of one device in it, belongs to */
export const keyRequests = new WeakMap();
const identityName = (identity) => Buffer.from(identity.subarray(-32)).toString('base64');
export const endKeyRequest = (answer, request = keyRequests.get(answer)) => {
    if (!request || !keyRequests.delete(answer))
        return;
    const open = openKeyRequests.get(request.creds);
    if (open && !--open.count)
        openKeyRequests.delete(request.creds);
};
/** Asks for keys. The request is open until `parseAndInjectE2ESessions` is done with the answer. */
export const askForKeys = async (creds, ask) => {
    if (!creds || typeof creds !== 'object')
        return ask();
    const open = openKeyRequests.get(creds) ?? { count: 0, seen: new Map() };
    open.count++;
    openKeyRequests.set(creds, open);
    const request = { creds, order: ++keyRequestOrder };
    // stands for the answer until there is one
    keyRequests.set(request, request);
    try {
        const answer = await ask();
        keyRequests.set(answer, request);
        keyRequests.delete(request);
        return answer;
    }
    catch (error) {
        endKeyRequest(request);
        throw error;
    }
};
/** Identities about to be saved that say nothing about now: from a message sent while we were offline, or an answer */
export const undatedIdentities = new WeakSet();
/** Notes that a device has this identity: it has just sent it, or `request` has given it. */
export const seeIdentity = (creds, identity, request) => {
    if (!(identity instanceof Uint8Array) || identity.length < 32)
        return;
    const seen = openKeyRequests.get(creds)?.seen;
    if (!seen || (!request && undatedIdentities.has(identity)))
        return;
    const name = identityName(identity);
    seen.set(name, Math.max(seen.get(name) ?? 0, request?.order ?? ++keyRequestOrder));
};
/** Whether a device has sent this identity, or a later request has given it, since `request` */
export const isNewerThan = (request, identity) => identity instanceof Uint8Array && identity.length >= 32 &&
    (openKeyRequests.get(request.creds)?.seen.get(identityName(identity)) ?? 0) > request.order;
export const extractE2ESessionFromRetryReceipt = (receipt) => {
    const keysNode = getBinaryNodeChild(receipt, 'keys');
    if (!keysNode)
        return null;
    const typeBuf = getBinaryNodeChildBuffer(keysNode, 'type');
    if (typeBuf?.length !== 1 || typeBuf[0] !== KEY_BUNDLE_TYPE[0])
        return null;
    const identity = getBinaryNodeChildBuffer(keysNode, 'identity');
    const skey = getBinaryNodeChild(keysNode, 'skey');
    if (identity?.length !== 32 || !skey)
        return null;
    const registrationId = getBinaryNodeChildUInt(receipt, 'registration', 4);
    if (!isValidUInt(registrationId))
        return null;
    const signedPubKey = getBinaryNodeChildBuffer(skey, 'value');
    const signedSig = getBinaryNodeChildBuffer(skey, 'signature');
    const signedKeyId = getBinaryNodeChildUInt(skey, 'id', 3);
    if (signedPubKey?.length !== 32 || !signedSig || !isValidUInt(signedKeyId)) {
        return null;
    }
    const preKeyNode = getBinaryNodeChild(keysNode, 'key');
    let preKey;
    if (preKeyNode) {
        const preKeyPub = getBinaryNodeChildBuffer(preKeyNode, 'value');
        const preKeyId = getBinaryNodeChildUInt(preKeyNode, 'id', 3);
        if (preKeyPub?.length !== 32 || !isValidUInt(preKeyId)) {
            return null;
        }
        preKey = { keyId: preKeyId, publicKey: generateSignalPubKey(preKeyPub) };
    }
    return {
        registrationId,
        identityKey: generateSignalPubKey(identity),
        signedPreKey: {
            keyId: signedKeyId,
            publicKey: generateSignalPubKey(signedPubKey),
            signature: signedSig
        },
        preKey
    };
};
/**
 * Reads the keys WhatsApp sent for some devices, and starts a session with each.
 *
 * @param node - WhatsApp's answer
 * @param repository - the Signal repository, `sock.signalRepository`
 * @param onlyIfMissing - keeps a working session with the same identity key that was set up since the keys were asked for
 * @param withoutKeys - only for internal use. Devices to look out for: those that got usable keys are removed, and all
 * of them when a session can't be saved, as asking for the keys again wouldn't help
 * @throws the first error of a device, after the other devices are done. If a session can't be saved, the rest is
 * skipped and the error of the store is thrown
 */
export const parseAndInjectE2ESessions = async (node, repository, onlyIfMissing, withoutKeys) => {
    try {
        await injectBundles(node, repository, onlyIfMissing, withoutKeys);
    }
    finally {
        endKeyRequest(node);
    }
};
const injectBundles = async (answer, repository, onlyIfMissing, withoutKeys) => {
    const request = keyRequests.get(answer);
    // only a key of the right size is prefixed; a short or missing one stays
    // unusable so assertCompleteBundle rejects this device, not the answer
    const prefixedKey = (key) => isSignalPublicKey(key) ? generateSignalPubKey(key) : undefined;
    const extractKey = (key) => key
        ? {
            keyId: getBinaryNodeChildUInt(key, 'id', 3),
            publicKey: prefixedKey(getBinaryNodeChildBuffer(key, 'value')),
            signature: getBinaryNodeChildBuffer(key, 'signature')
        }
        : undefined;
    // a <user> can carry its own <error> (e.g. a removed companion device). As WAWebFetchPrekeysJob and
    // WAWebManageE2ESessionsJob do, the other users' bundles are still injected before the first error is thrown.
    // The same goes for a bundle that can't be used (WAWebProcessKeyBundle)
    const nodes = [];
    let firstError;
    for (const user of getBinaryNodeChildren(getBinaryNodeChild(answer, 'list'), 'user')) {
        try {
            assertNodeErrorFree(user);
            nodes.push(user);
        }
        catch (err) {
            firstError ?? (firstError = err);
        }
    }
    // Most of the work in repository.injectE2ESession is CPU intensive, not IO
    // So Promise.all doesn't really help here,
    // but blocks even loop if we're using it inside keys.transaction, and it makes it "sync" actually
    // This way we chunk it in smaller parts and between those parts we can yield to the event loop
    // It's rare case when you need to E2E sessions for so many users, but it's possible
    const chunkSize = 100;
    const chunks = chunk(nodes, chunkSize);
    for (const nodesChunk of chunks) {
        for (const node of nodesChunk) {
            let bundle;
            try {
                bundle = {
                    jid: node.attrs?.jid,
                    onlyIfMissing,
                    session: {
                        registrationId: getBinaryNodeChildUInt(node, 'registration', 4),
                        identityKey: prefixedKey(getBinaryNodeChildBuffer(node, 'identity')),
                        signedPreKey: extractKey(getBinaryNodeChild(node, 'skey')),
                        preKey: extractKey(getBinaryNodeChild(node, 'key'))
                    }
                };
                assertCompleteBundle(bundle);
            }
            catch (err) {
                firstError ?? (firstError = err);
                continue;
            }
            if (request)
                keyRequests.set(bundle, request);
            try {
                await repository.injectE2ESession(bundle);
                withoutKeys?.delete(bundle.jid);
            }
            catch (err) {
                // Keys that can't be used are a SignalError. Anything else is the store, which already retried for a while
                // and would do so again for each device
                if (!isSignalError(err) && err?.code !== 'INVALID_BUNDLE') {
                    withoutKeys?.clear();
                    throw err;
                }
                firstError ?? (firstError = err);
            }
        }
    }
    if (firstError) {
        throw firstError;
    }
};
export const extractDeviceJids = (result, myJid, myLid, excludeZeroDevices) => {
    const { user: myUser, device: myDevice } = jidDecode(myJid);
    const extracted = [];
    for (const userResult of result) {
        const { devices, id } = userResult;
        const decoded = jidDecode(id), { user, server } = decoded;
        const { domainType: userDomainType } = decoded;
        const deviceList = devices?.deviceList;
        if (!Array.isArray(deviceList))
            continue;
        for (const { id: device, keyIndex, isHosted } of deviceList) {
            if ((!excludeZeroDevices || device !== 0) && // if zero devices are not-excluded, or device is non zero
                ((myUser !== user && myLid !== user) || myDevice !== device) && // either different user or if me user, not this device
                (device === 0 || !!keyIndex) // ensure that "key-index" is specified for "non-zero" devices, produces a bad req otherwise
            ) {
                // Per device on purpose: one shared variable let a hosted device
                // leave the domain rewritten for every device listed after it.
                let domainType = userDomainType;
                // Device 99 must always be on the hosted domain. An already-hosted
                // LID stays on the LID side: mapping it to plain HOSTED would move
                // the JID into the PN namespace and address the wrong session.
                if (isHosted || device === 99) {
                    const isLidSide = domainType === WAJIDDomains.LID || domainType === WAJIDDomains.HOSTED_LID;
                    domainType = isLidSide ? WAJIDDomains.HOSTED_LID : WAJIDDomains.HOSTED;
                }
                extracted.push({
                    user,
                    device,
                    domainType,
                    server: getServerFromDomainType(server, domainType)
                });
            }
        }
    }
    return extracted;
};
/**
 * get the next N keys for upload or processing
 * @param count number of pre-keys to get or generate
 */
export const getNextPreKeys = async ({ creds, keys }, count) => {
    const { newPreKeys, lastPreKeyId, preKeysRange } = generateOrGetPreKeys(creds, count);
    const update = {
        nextPreKeyId: Math.max(lastPreKeyId + 1, creds.nextPreKeyId),
        firstUnuploadedPreKeyId: Math.max(creds.firstUnuploadedPreKeyId, lastPreKeyId + 1)
    };
    await keys.set({ 'pre-key': newPreKeys });
    const preKeys = await getPreKeys(keys, preKeysRange[0], preKeysRange[0] + preKeysRange[1]);
    return { update, preKeys };
};
/**
 * Build the IQ node for a pre-key upload and split the creds update into
 * two halves: an "allocation" update that's safe to commit immediately
 * (advances `nextPreKeyId` so a parallel generation never reuses the
 * same id range), and a "commit" update that should only be committed
 * AFTER the server confirms the upload (advances `firstUnuploadedPreKeyId`
 * — applying it before the server actually has the keys means a later
 * upload-failure would leave generated-but-never-uploaded keys orphaned
 * in the local store, since subsequent upload calls would skip past them).
 *
 * Stage 10 (M2 closure): the previous single `update` collapsed both
 * fields and was emitted before the upload completed, so a permanent
 * upload failure permanently lost the generated keys.
 */
export const getNextPreKeysNode = async (state, count) => {
    const { creds } = state;
    const { update, preKeys } = await getNextPreKeys(state, count);
    const allocUpdate = { nextPreKeyId: update.nextPreKeyId };
    const commitUpdate = { firstUnuploadedPreKeyId: update.firstUnuploadedPreKeyId };
    const node = {
        tag: 'iq',
        attrs: {
            xmlns: 'encrypt',
            type: 'set',
            to: S_WHATSAPP_NET
        },
        content: [
            { tag: 'registration', attrs: {}, content: encodeBigEndian(creds.registrationId) },
            { tag: 'type', attrs: {}, content: KEY_BUNDLE_TYPE },
            { tag: 'identity', attrs: {}, content: creds.signedIdentityKey.public },
            { tag: 'list', attrs: {}, content: Object.keys(preKeys).map(k => xmppPreKey(preKeys[+k], +k)) },
            xmppSignedPreKey(creds.signedPreKey)
        ]
    };
    const result = { allocUpdate, commitUpdate, node };
    Object.defineProperty(result, 'update', {
        enumerable: false,
        get() {
            if (!warnedPreKeysNodeUpdate) {
                warnedPreKeysNodeUpdate = true;
                process.emitWarning('getNextPreKeysNode(...).update is deprecated. Apply allocUpdate before uploading and commitUpdate after the server confirms the upload.', { type: 'DeprecationWarning', code: 'BAILEYS_PREKEYS_NODE_UPDATE' });
            }
            return { ...allocUpdate, ...commitUpdate };
        }
    });
    return result;
};
let warnedPreKeysNodeUpdate = false;
