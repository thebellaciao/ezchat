export interface PlainLinkPreview {
  /** URL */
  u: string;
  /** Title */
  t: string;
  /** Description */
  d?: string;
  /** Image URL */
  p?: string;
  /** Site name */
  s?: string;
}

export interface PlainMessagePayload {
  /** Text body */
  t?: string;
  /** Compressed image data URL */
  i?: string;
  /** Link preview metadata */
  l?: PlainLinkPreview;
  /** Client timestamp */
  ts: number;
}

export interface EncryptedEnvelope {
  /** Base64url 12-byte IV */
  n: string;
  /** Base64url AES-GCM ciphertext */
  c: string;
}

export interface WrappedPrivateKeyBundle {
  /** Base64url 16-byte PBKDF2 salt */
  s: string;
  /** Base64url 12-byte AES-GCM IV */
  n: string;
  /** Base64url encrypted PKCS8 private key */
  k: string;
}

export interface VaultChatRecord {
  id: string;
  kind: 'dm' | 'group';
  title: string;
  handle?: string;
  members?: string[];
  messages: Array<{
    id: string;
    sender: string;
    ts: number;
    payload: PlainMessagePayload;
  }>;
}

export interface CompactVaultData {
  owner: string;
  exportedAt: number;
  contacts: Array<{ h: string; n: string; b?: string }>;
  chats: VaultChatRecord[];
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function getSubtle(): SubtleCrypto {
  const c = globalThis.crypto;
  if (!c?.subtle) {
    throw new Error('Web Crypto API is unavailable in this environment');
  }
  return c.subtle;
}

export function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function fromBase64Url(b64u: string): Uint8Array {
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  const binary = atob(b64 + pad);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function compressDeflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === 'undefined') {
    return data;
  }
  const cs = new CompressionStream('deflate-raw');
  const readPromise = new Response(cs.readable).arrayBuffer();
  const writer = cs.writable.getWriter();
  await writer.write(new Uint8Array(data));
  await writer.close();
  const buf = await readPromise;
  return new Uint8Array(buf);
}

async function decompressDeflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    return data;
  }
  const ds = new DecompressionStream('deflate-raw');
  const readPromise = new Response(ds.readable).arrayBuffer();
  const writer = ds.writable.getWriter();
  await writer.write(new Uint8Array(data));
  await writer.close();
  const buf = await readPromise;
  return new Uint8Array(buf);
}

export async function generateIdentityKeyPair(): Promise<{
  publicKeyB64u: string;
  privateKey: CryptoKey;
  publicKey: CryptoKey;
}> {
  const subtle = getSubtle();
  const pair = await subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveKey', 'deriveBits']
  );
  const spki = await subtle.exportKey('spki', pair.publicKey);
  return {
    publicKeyB64u: toBase64Url(new Uint8Array(spki)),
    privateKey: pair.privateKey,
    publicKey: pair.publicKey,
  };
}

export async function importPublicKey(publicKeyB64u: string): Promise<CryptoKey> {
  const subtle = getSubtle();
  const raw = fromBase64Url(publicKeyB64u);
  return subtle.importKey(
    'spki',
    toArrayBuffer(raw),
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    []
  );
}

async function deriveKeyFromPassword(password: string, salt: Uint8Array, iterations = 120000): Promise<CryptoKey> {
  const subtle = getSubtle();
  const keyMaterial = await subtle.importKey(
    'raw',
    textEncoder.encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function wrapPrivateKeyWithPassword(
  privateKey: CryptoKey,
  password: string
): Promise<WrappedPrivateKeyBundle> {
  const subtle = getSubtle();
  const pkcs8 = new Uint8Array(await subtle.exportKey('pkcs8', privateKey));
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const wrappingKey = await deriveKeyFromPassword(password, salt);
  const encrypted = new Uint8Array(
    await subtle.encrypt({ name: 'AES-GCM', iv: toArrayBuffer(iv) }, wrappingKey, toArrayBuffer(pkcs8))
  );
  return {
    s: toBase64Url(salt),
    n: toBase64Url(iv),
    k: toBase64Url(encrypted),
  };
}

export async function unwrapPrivateKeyWithPassword(
  bundle: WrappedPrivateKeyBundle,
  password: string
): Promise<CryptoKey> {
  const subtle = getSubtle();
  const salt = fromBase64Url(bundle.s);
  const iv = fromBase64Url(bundle.n);
  const encrypted = fromBase64Url(bundle.k);
  const wrappingKey = await deriveKeyFromPassword(password, salt);
  const pkcs8 = await subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    wrappingKey,
    toArrayBuffer(encrypted)
  );
  return subtle.importKey(
    'pkcs8',
    pkcs8,
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveKey', 'deriveBits']
  );
}

export async function deriveSharedAesKey(
  myPrivateKey: CryptoKey,
  peerPublicKeyB64u: string
): Promise<CryptoKey> {
  const subtle = getSubtle();
  const peerPublicKey = await importPublicKey(peerPublicKeyB64u);
  return subtle.deriveKey(
    { name: 'ECDH', public: peerPublicKey },
    myPrivateKey,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
}

export async function generateGroupAesKey(): Promise<CryptoKey> {
  const subtle = getSubtle();
  return subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}

export async function exportAesKeyRawB64u(key: CryptoKey): Promise<string> {
  const subtle = getSubtle();
  const raw = new Uint8Array(await subtle.exportKey('raw', key));
  return toBase64Url(raw);
}

export async function importAesKeyRawB64u(rawB64u: string): Promise<CryptoKey> {
  const subtle = getSubtle();
  const raw = fromBase64Url(rawB64u);
  return subtle.importKey('raw', toArrayBuffer(raw), { name: 'AES-GCM', length: 256 }, true, [
    'encrypt',
    'decrypt',
  ]);
}

export async function encryptPayloadWithAesKey(
  aesKey: CryptoKey,
  payload: PlainMessagePayload
): Promise<EncryptedEnvelope> {
  const subtle = getSubtle();
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const jsonBytes = textEncoder.encode(JSON.stringify(payload));
  const compressed = await compressDeflateRaw(jsonBytes);
  const ct = new Uint8Array(
    await subtle.encrypt({ name: 'AES-GCM', iv: toArrayBuffer(iv) }, aesKey, toArrayBuffer(compressed))
  );
  return {
    n: toBase64Url(iv),
    c: toBase64Url(ct),
  };
}

export async function decryptPayloadWithAesKey(
  aesKey: CryptoKey,
  envelope: EncryptedEnvelope
): Promise<PlainMessagePayload> {
  const subtle = getSubtle();
  const iv = fromBase64Url(envelope.n);
  const ct = fromBase64Url(envelope.c);
  const decrypted = new Uint8Array(
    await subtle.decrypt({ name: 'AES-GCM', iv: toArrayBuffer(iv) }, aesKey, toArrayBuffer(ct))
  );
  try {
    const inflated = await decompressDeflateRaw(decrypted);
    return JSON.parse(textDecoder.decode(inflated)) as PlainMessagePayload;
  } catch {
    return JSON.parse(textDecoder.decode(decrypted)) as PlainMessagePayload;
  }
}

export async function wrapGroupKeyForMember(
  groupKey: CryptoKey,
  myPrivateKey: CryptoKey,
  memberPublicKeyB64u: string
): Promise<EncryptedEnvelope> {
  const subtle = getSubtle();
  const sharedKey = await deriveSharedAesKey(myPrivateKey, memberPublicKeyB64u);
  const rawGroupKey = new Uint8Array(await subtle.exportKey('raw', groupKey));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      sharedKey,
      toArrayBuffer(rawGroupKey)
    )
  );
  return {
    n: toBase64Url(iv),
    c: toBase64Url(ct),
  };
}

export async function unwrapGroupKeyFromMember(
  wrapped: EncryptedEnvelope,
  myPrivateKey: CryptoKey,
  senderPublicKeyB64u: string
): Promise<CryptoKey> {
  const subtle = getSubtle();
  const sharedKey = await deriveSharedAesKey(myPrivateKey, senderPublicKeyB64u);
  const iv = fromBase64Url(wrapped.n);
  const ct = fromBase64Url(wrapped.c);
  const rawGroupKey = await subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    sharedKey,
    toArrayBuffer(ct)
  );
  return subtle.importKey('raw', rawGroupKey, { name: 'AES-GCM', length: 256 }, true, [
    'encrypt',
    'decrypt',
  ]);
}

export async function computeKeyFingerprint(publicKeyB64u: string): Promise<string> {
  const subtle = getSubtle();
  const raw = fromBase64Url(publicKeyB64u);
  const hash = new Uint8Array(await subtle.digest('SHA-256', toArrayBuffer(raw)));
  return Array.from(hash.slice(0, 6))
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(':');
}

/**
 * Packs the entire chat history into a compact encrypted GitHub-ready vault string:
 * Format: EZC1.<salt_b64u>.<iv_b64u>.<deflate_aes256gcm_b64u>
 */
export async function packCompactEncryptedVault(
  vault: CompactVaultData,
  passphrase: string
): Promise<string> {
  const subtle = getSubtle();
  const jsonBytes = textEncoder.encode(JSON.stringify(vault));
  const compressed = await compressDeflateRaw(jsonBytes);
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKeyFromPassword(passphrase, salt);
  const encrypted = new Uint8Array(
    await subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      key,
      toArrayBuffer(compressed)
    )
  );
  return `EZC1.${toBase64Url(salt)}.${toBase64Url(iv)}.${toBase64Url(encrypted)}`;
}

export async function unpackCompactEncryptedVault(
  packed: string,
  passphrase: string
): Promise<CompactVaultData> {
  const subtle = getSubtle();
  const parts = packed.trim().split('.');
  if (parts.length !== 4 || parts[0] !== 'EZC1') {
    throw new Error('Invalid EZ Chat vault format');
  }
  const salt = fromBase64Url(parts[1]);
  const iv = fromBase64Url(parts[2]);
  const ct = fromBase64Url(parts[3]);
  const key = await deriveKeyFromPassword(passphrase, salt);
  const decrypted = new Uint8Array(
    await subtle.decrypt({ name: 'AES-GCM', iv: toArrayBuffer(iv) }, key, toArrayBuffer(ct))
  );
  const inflated = await decompressDeflateRaw(decrypted);
  return JSON.parse(textDecoder.decode(inflated)) as CompactVaultData;
}
