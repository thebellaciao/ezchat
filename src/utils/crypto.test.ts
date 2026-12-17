import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeKeyFingerprint,
  decryptPayloadWithAesKey,
  deriveSharedAesKey,
  encryptPayloadWithAesKey,
  generateGroupAesKey,
  generateIdentityKeyPair,
  packCompactEncryptedVault,
  unpackCompactEncryptedVault,
  unwrapGroupKeyFromMember,
  unwrapPrivateKeyWithPassword,
  wrapGroupKeyForMember,
  wrapPrivateKeyWithPassword,
} from './crypto';
import { extractFirstUrl, isValidHandle, normalizeHandle, sanitizeDisplayUrl } from './validation';

test('ECDH keypair wraps and unwraps with login password', async () => {
  const pair = await generateIdentityKeyPair();
  const bundle = await wrapPrivateKeyWithPassword(pair.privateKey, 'strong-pass-123');
  const unwrapped = await unwrapPrivateKeyWithPassword(bundle, 'strong-pass-123');
  const peer = await generateIdentityKeyPair();

  const k1 = await deriveSharedAesKey(unwrapped, peer.publicKeyB64u);
  const k2 = await deriveSharedAesKey(peer.privateKey, pair.publicKeyB64u);

  const envelope = await encryptPayloadWithAesKey(k1, {
    t: 'Hello from Alice!',
    l: { u: 'https://example.com', t: 'Example Domain', s: 'example.com' },
    ts: 1734400000000,
  });

  const decoded = await decryptPayloadWithAesKey(k2, envelope);
  assert.equal(decoded.t, 'Hello from Alice!');
  assert.equal(decoded.l?.t, 'Example Domain');
  assert.equal(decoded.ts, 1734400000000);
});

test('Group AES key wraps per member and decrypts group messages', async () => {
  const alice = await generateIdentityKeyPair();
  const bob = await generateIdentityKeyPair();
  const groupKey = await generateGroupAesKey();

  const wrappedForBob = await wrapGroupKeyForMember(groupKey, alice.privateKey, bob.publicKeyB64u);
  const bobGroupKey = await unwrapGroupKeyFromMember(
    wrappedForBob,
    bob.privateKey,
    alice.publicKeyB64u
  );

  const msg = await encryptPayloadWithAesKey(groupKey, {
    t: 'Group sync works!',
    ts: 1734400001000,
  });
  const dec = await decryptPayloadWithAesKey(bobGroupKey, msg);
  assert.equal(dec.t, 'Group sync works!');
});

test('Compact encrypted GitHub vault (.ezc) round-trips and stays compact', async () => {
  const sample = {
    owner: '@alice',
    exportedAt: 1734400000000,
    contacts: [{ h: '@bob', n: 'Bob', b: 'Builder' }],
    chats: [
      {
        id: 'dm:@alice:@bob',
        kind: 'dm' as const,
        title: 'Bob',
        handle: '@bob',
        messages: [
          {
            id: 'm1',
            sender: '@alice',
            ts: 1734400000000,
            payload: { t: 'Repeated compact message payload '.repeat(8), ts: 1734400000000 },
          },
        ],
      },
    ],
  };

  const packed = await packCompactEncryptedVault(sample, 'vault-secret');
  assert.equal(packed.startsWith('EZC1.'), true);
  assert.equal(packed.split('.').length, 4);

  const unpacked = await unpackCompactEncryptedVault(packed, 'vault-secret');
  assert.equal(unpacked.owner, '@alice');
  assert.equal(unpacked.chats[0].messages[0].payload.t, sample.chats[0].messages[0].payload.t);

  await assert.rejects(() => unpackCompactEncryptedVault(packed, 'wrong-secret'));
});

test('Fingerprint, handle validation, and URL sanitization work properly', async () => {
  const pair = await generateIdentityKeyPair();
  const fp = await computeKeyFingerprint(pair.publicKeyB64u);
  assert.match(fp, /^([0-9A-F]{2}:){5}[0-9A-F]{2}$/);

  assert.equal(normalizeHandle('  Alice_99 '), '@alice_99');
  assert.equal(isValidHandle('@alice_99'), true);
  assert.equal(isValidHandle('@a'), false);
  assert.equal(isValidHandle('@bad handle!'), false);

  assert.equal(extractFirstUrl('Check https://example.com/test?a=1.'), 'https://example.com/test?a=1');
  assert.equal(sanitizeDisplayUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeDisplayUrl('https://example.com/pic.png'), 'https://example.com/pic.png');
});
