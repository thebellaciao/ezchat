import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import zlib from 'node:zlib';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import type {
  AuthUser,
  GroupChatInfo,
  GroupWrappedKey,
  LinkPreviewResponse,
  ServerWsEvent,
  UserProfile,
  WireMessage,
} from './src/types';
import {
  deriveSharedAesKey,
  encryptPayloadWithAesKey,
  generateGroupAesKey,
  generateIdentityKeyPair,
  wrapGroupKeyForMember,
  wrapPrivateKeyWithPassword,
  type WrappedPrivateKeyBundle,
} from './src/utils/crypto';
import { isValidHandle, normalizeHandle } from './src/utils/validation';

dotenv.config();

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'ezchat-store.gz');
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

interface StoredUser extends AuthUser {
  passwordHash: string;
  passwordSalt: string;
  contacts: string[];
  createdAt: number;
}

interface StoreState {
  users: Record<string, StoredUser>;
  groups: Record<string, GroupChatInfo>;
  dmMessages: Record<string, WireMessage[]>;
  groupMessages: Record<string, WireMessage[]>;
}

interface AuthedRequest extends Request {
  userHandle?: string;
}

let state: StoreState = {
  users: {},
  groups: {},
  dmMessages: {},
  groupMessages: {},
};

let saveTimer: NodeJS.Timeout | null = null;

function makeSvgAvatar(label: string, accent: string): string {
  const clean = (label || 'EZ').replace(/[^a-zA-Z0-9 ]/g, '').trim() || 'EZ';
  const initials = clean
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" rx="24" fill="#0E2218"/><circle cx="40" cy="40" r="34" fill="${accent}" fill-opacity="0.18" stroke="${accent}" stroke-opacity="0.5" stroke-width="2"/><text x="40" y="47" text-anchor="middle" font-family="sans-serif" font-weight="700" font-size="24" fill="#FFFFFF">${initials}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function hashPassword(password: string, salt?: string): { hash: string; salt: string } {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, actualSalt, 64).toString('hex');
  return { hash: derived, salt: actualSalt };
}

function verifyPassword(password: string, hash: string, salt: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const target = Buffer.from(hash, 'hex');
  if (derived.length !== target.length) return false;
  return crypto.timingSafeEqual(derived, target);
}

function signSessionToken(handle: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      h: handle,
      exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
      jti: crypto.randomBytes(8).toString('hex'),
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      h?: string;
      exp?: number;
    };
    if (!parsed.h || !parsed.exp || parsed.exp < Date.now()) return null;
    if (!state.users[parsed.h]) return null;
    return parsed.h;
  } catch {
    return null;
  }
}

export function dmChatId(a: string, b: string): string {
  const sorted = [normalizeHandle(a), normalizeHandle(b)].sort();
  return `dm:${sorted[0]}:${sorted[1]}`;
}

function toPublicProfile(u: StoredUser): UserProfile {
  return {
    handle: u.handle,
    name: u.name,
    bio: u.bio,
    dp: u.dp,
    publicKey: u.publicKey,
  };
}

function scheduleSave(): void {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const json = JSON.stringify(state);
      const gz = zlib.gzipSync(Buffer.from(json, 'utf8'), { level: 9 });
      fs.writeFileSync(STORE_PATH, gz);
    } catch (err) {
      console.error('Failed to persist store:', err);
    }
  }, 150);
}

async function seedDemoDataIfEmpty(): Promise<void> {
  if (Object.keys(state.users).length > 0) return;

  const demoPass = 'ezchat-demo';
  const alexKeys = await generateIdentityKeyPair();
  const mayaKeys = await generateIdentityKeyPair();

  const alexWrapped = await wrapPrivateKeyWithPassword(alexKeys.privateKey, demoPass);
  const mayaWrapped = await wrapPrivateKeyWithPassword(mayaKeys.privateKey, demoPass);

  const alexHash = hashPassword(demoPass);
  const mayaHash = hashPassword(demoPass);

  const now = Date.now();

  state.users['@alex'] = {
    handle: '@alex',
    name: 'Alex Mercer',
    bio: 'Security engineer. Share my @alex handle to connect.',
    dp: makeSvgAvatar('Alex Mercer', '#10B981'),
    publicKey: alexKeys.publicKeyB64u,
    wrappedPrivateKey: alexWrapped,
    passwordHash: alexHash.hash,
    passwordSalt: alexHash.salt,
    contacts: ['@maya'],
    createdAt: now - 3600_000,
  };

  state.users['@maya'] = {
    handle: '@maya',
    name: 'Maya Lin',
    bio: 'Systems & cryptography. Always encrypted.',
    dp: makeSvgAvatar('Maya Lin', '#22C55E'),
    publicKey: mayaKeys.publicKeyB64u,
    wrappedPrivateKey: mayaWrapped,
    passwordHash: mayaHash.hash,
    passwordSalt: mayaHash.salt,
    contacts: ['@alex'],
    createdAt: now - 3500_000,
  };

  const sharedDmKey = await deriveSharedAesKey(mayaKeys.privateKey, alexKeys.publicKeyB64u);
  const chatId = dmChatId('@alex', '@maya');

  const env1 = await encryptPayloadWithAesKey(sharedDmKey, {
    t: 'Hey Alex! Welcome to EZ Chat — every message and image here is end-to-end encrypted.',
    ts: now - 180_000,
  });
  const env2 = await encryptPayloadWithAesKey(sharedDmKey, {
    t: 'Check out the spec over at https://example.com when you have a minute.',
    l: {
      u: 'https://example.com',
      t: 'Example Domain',
      d: 'Compact end-to-end encrypted link preview demo.',
      s: 'example.com',
    },
    ts: now - 90_000,
  });

  state.dmMessages[chatId] = [
    {
      id: `m_${crypto.randomBytes(6).toString('hex')}`,
      chatId,
      sender: '@maya',
      ts: now - 180_000,
      n: env1.n,
      c: env1.c,
    },
    {
      id: `m_${crypto.randomBytes(6).toString('hex')}`,
      chatId,
      sender: '@maya',
      ts: now - 90_000,
      n: env2.n,
      c: env2.c,
    },
  ];

  // Seed one E2EE group chat between @alex and @maya
  const groupKey = await generateGroupAesKey();
  const wrappedForAlex = await wrapGroupKeyForMember(
    groupKey,
    alexKeys.privateKey,
    alexKeys.publicKeyB64u
  );
  const wrappedForMaya = await wrapGroupKeyForMember(
    groupKey,
    alexKeys.privateKey,
    mayaKeys.publicKeyB64u
  );
  const grpId = 'grp_greenroom';
  state.groups[grpId] = {
    id: grpId,
    name: 'Greenroom',
    dp: makeSvgAvatar('Green Room', '#16A34A'),
    createdBy: '@alex',
    createdAt: now - 240_000,
    members: ['@alex', '@maya'],
    wrappedKeys: {
      '@alex': { wrappedBy: '@alex', n: wrappedForAlex.n, c: wrappedForAlex.c },
      '@maya': { wrappedBy: '@alex', n: wrappedForMaya.n, c: wrappedForMaya.c },
    },
  };

  const grpMsg = await encryptPayloadWithAesKey(groupKey, {
    t: 'Greenroom created. Add any @handle to start an encrypted group thread.',
    ts: now - 120_000,
  });
  state.groupMessages[grpId] = [
    {
      id: `g_${crypto.randomBytes(6).toString('hex')}`,
      chatId: grpId,
      sender: '@alex',
      ts: now - 120_000,
      n: grpMsg.n,
      c: grpMsg.c,
    },
  ];

  scheduleSave();
}

function loadStore(): void {
  try {
    if (fs.existsSync(STORE_PATH)) {
      const gz = fs.readFileSync(STORE_PATH);
      const raw = zlib.gunzipSync(gz).toString('utf8');
      const parsed = JSON.parse(raw) as StoreState;
      if (parsed && typeof parsed.users === 'object') {
        state = {
          users: parsed.users || {},
          groups: parsed.groups || {},
          dmMessages: parsed.dmMessages || {},
          groupMessages: parsed.groupMessages || {},
        };
      }
    }
  } catch (err) {
    console.warn('Could not load existing vault store, starting fresh:', err);
  }
}

function isPrivateOrBlockedIp(ip: string): boolean {
  if (!net.isIP(ip)) return true;
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  const lower = ip.toLowerCase();
  if (lower === '::1' || lower === '::') return true;
  if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) return true;
  if (lower.startsWith('::ffff:')) {
    return isPrivateOrBlockedIp(lower.slice(7));
  }
  return false;
}

async function assertSafeExternalUrl(rawUrl: string): Promise<URL> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http/https URLs allowed');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Credentials in URL are not allowed');
  }
  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Local hostnames are blocked');
  }
  if (net.isIP(host)) {
    if (isPrivateOrBlockedIp(host)) throw new Error('Private IP blocked');
    return parsed;
  }
  const records = await dns.lookup(host, { all: true });
  if (!records.length) throw new Error('DNS resolution failed');
  for (const r of records) {
    if (isPrivateOrBlockedIp(r.address)) {
      throw new Error('Private IP blocked');
    }
  }
  return parsed;
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .trim();
}

function extractMetaTag(html: string, attrName: string, attrValue: string): string | undefined {
  const escaped = attrValue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re1 = new RegExp(
    `<meta[^>]*${attrName}\\s*=\\s*["']${escaped}["'][^>]*content\\s*=\\s*["']([^"']*)["'][^>]*>`,
    'i'
  );
  const re2 = new RegExp(
    `<meta[^>]*content\\s*=\\s*["']([^"']*)["'][^>]*${attrName}\\s*=\\s*["']${escaped}["'][^>]*>`,
    'i'
  );
  const m = html.match(re1) || html.match(re2);
  return m?.[1] ? decodeHtmlEntities(m[1]) : undefined;
}

async function fetchSafeLinkPreview(rawUrl: string): Promise<LinkPreviewResponse> {
  let currentUrl = await assertSafeExternalUrl(rawUrl);

  for (let hop = 0; hop < 3; hop++) {
    const res = await fetch(currentUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(4500),
      headers: {
        'User-Agent': 'EZChatLinkBot/1.0 (+https://ezchat.local)',
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
      },
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) break;
      const next = new URL(location, currentUrl);
      currentUrl = await assertSafeExternalUrl(next.toString());
      continue;
    }

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('text/html') && !contentType.includes('application/xhtml+xml')) {
      return {
        url: currentUrl.toString(),
        title: currentUrl.hostname,
        siteName: currentUrl.hostname,
      };
    }

    const reader = res.body?.getReader();
    let html = '';
    if (reader) {
      const decoder = new TextDecoder();
      let total = 0;
      while (total < 200_000) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        html += decoder.decode(value, { stream: true });
        if (html.toLowerCase().includes('</head>')) break;
      }
      await reader.cancel().catch(() => {});
    }

    const ogTitle =
      extractMetaTag(html, 'property', 'og:title') ||
      extractMetaTag(html, 'name', 'twitter:title');
    const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
    const title = ogTitle || (titleTag ? decodeHtmlEntities(titleTag) : currentUrl.hostname);
    const description =
      extractMetaTag(html, 'property', 'og:description') ||
      extractMetaTag(html, 'name', 'description') ||
      extractMetaTag(html, 'name', 'twitter:description');
    const rawImg =
      extractMetaTag(html, 'property', 'og:image') ||
      extractMetaTag(html, 'name', 'twitter:image');
    const siteName =
      extractMetaTag(html, 'property', 'og:site_name') || currentUrl.hostname;

    let image: string | undefined;
    if (rawImg) {
      try {
        const imgUrl = new URL(rawImg, currentUrl);
        if (imgUrl.protocol === 'http:' || imgUrl.protocol === 'https:') {
          image = imgUrl.toString();
        }
      } catch {
        // ignore invalid image URL
      }
    }

    return {
      url: currentUrl.toString(),
      title: title.slice(0, 140),
      description: description ? description.slice(0, 220) : undefined,
      image,
      siteName: siteName.slice(0, 60),
    };
  }

  return {
    url: currentUrl.toString(),
    title: currentUrl.hostname,
    siteName: currentUrl.hostname,
  };
}

function sanitizeImageInput(raw: unknown, fallbackLabel: string): string {
  if (typeof raw !== 'string' || !raw.trim()) {
    return makeSvgAvatar(fallbackLabel, '#10B981');
  }
  const trimmed = raw.trim();
  if (
    /^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-zA-Z0-9+/=]+$/.test(trimmed) &&
    trimmed.length <= 350_000
  ) {
    return trimmed;
  }
  if (trimmed.startsWith('data:image/svg+xml;utf8,') && trimmed.length <= 10_000) {
    return trimmed;
  }
  return makeSvgAvatar(fallbackLabel, '#10B981');
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const token = header.slice(7).trim();
  const handle = verifySessionToken(token);
  if (!handle) {
    res.status(401).json({ error: 'Invalid or expired session' });
    return;
  }
  req.userHandle = handle;
  next();
}

async function startServer(): Promise<void> {
  loadStore();
  await seedDemoDataIfEmpty();

  const app = express();
  app.use(express.json({ limit: '2mb' }));

  const clientsByHandle = new Map<string, Set<WebSocket>>();

  function sendToHandle(handle: string, event: ServerWsEvent): void {
    const sockets = clientsByHandle.get(handle);
    if (!sockets) return;
    const payload = JSON.stringify(event);
    for (const ws of sockets) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(payload);
      }
    }
  }

  function broadcastPresence(): void {
    const onlineHandles = Array.from(clientsByHandle.keys());
    const payload = JSON.stringify({ type: 'presence:update', onlineHandles } satisfies ServerWsEvent);
    for (const sockets of clientsByHandle.values()) {
      for (const ws of sockets) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(payload);
        }
      }
    }
  }

  // Register account
  app.post('/api/auth/register', (req: Request, res: Response) => {
    const { handle: rawHandle, password, name, bio, dp, publicKey, wrappedPrivateKey } = req.body as {
      handle?: string;
      password?: string;
      name?: string;
      bio?: string;
      dp?: string;
      publicKey?: string;
      wrappedPrivateKey?: WrappedPrivateKeyBundle;
    };

    if (!rawHandle || !isValidHandle(rawHandle)) {
      res.status(400).json({ error: 'Handle must be 2–24 letters, numbers, or underscores' });
      return;
    }
    const handle = normalizeHandle(rawHandle);
    if (state.users[handle]) {
      res.status(409).json({ error: `${handle} is already taken` });
      return;
    }
    if (typeof password !== 'string' || password.length < 4 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 4 and 128 characters' });
      return;
    }
    if (
      typeof publicKey !== 'string' ||
      !publicKey ||
      !wrappedPrivateKey ||
      typeof wrappedPrivateKey.s !== 'string' ||
      typeof wrappedPrivateKey.n !== 'string' ||
      typeof wrappedPrivateKey.k !== 'string'
    ) {
      res.status(400).json({ error: 'Invalid encryption key bundle' });
      return;
    }

    const displayName =
      typeof name === 'string' && name.trim() ? name.trim().slice(0, 48) : handle.slice(1);
    const displayBio = typeof bio === 'string' ? bio.trim().slice(0, 160) : '';
    const displayDp = sanitizeImageInput(dp, displayName);
    const { hash, salt } = hashPassword(password);

    const newUser: StoredUser = {
      handle,
      name: displayName,
      bio: displayBio,
      dp: displayDp,
      publicKey,
      wrappedPrivateKey,
      passwordHash: hash,
      passwordSalt: salt,
      contacts: [],
      createdAt: Date.now(),
    };

    state.users[handle] = newUser;
    scheduleSave();

    const token = signSessionToken(handle);
    res.status(201).json({
      token,
      user: {
        ...toPublicProfile(newUser),
        wrappedPrivateKey: newUser.wrappedPrivateKey,
      },
    });
  });

  // Login account
  app.post('/api/auth/login', (req: Request, res: Response) => {
    const { handle: rawHandle, password } = req.body as { handle?: string; password?: string };
    if (!rawHandle || typeof password !== 'string') {
      res.status(400).json({ error: 'Handle and password are required' });
      return;
    }
    const handle = normalizeHandle(rawHandle);
    const user = state.users[handle];
    if (!user || !verifyPassword(password, user.passwordHash, user.passwordSalt)) {
      res.status(401).json({ error: 'Invalid @handle or password' });
      return;
    }

    const token = signSessionToken(handle);
    res.json({
      token,
      user: {
        ...toPublicProfile(user),
        wrappedPrivateKey: user.wrappedPrivateKey,
      },
    });
  });

  // Bootstrap full user state (contacts, groups, encrypted messages)
  app.get('/api/bootstrap', requireAuth, (req: AuthedRequest, res: Response) => {
    const me = state.users[req.userHandle!];
    if (!me) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const contactProfiles: Record<string, UserProfile> = {};
    for (const h of me.contacts) {
      if (state.users[h]) {
        contactProfiles[h] = toPublicProfile(state.users[h]);
      }
    }

    const myGroups = Object.values(state.groups).filter((g) => g.members.includes(me.handle));
    for (const g of myGroups) {
      for (const m of g.members) {
        if (m !== me.handle && state.users[m] && !contactProfiles[m]) {
          contactProfiles[m] = toPublicProfile(state.users[m]);
        }
      }
    }

    const dmMessages: Record<string, WireMessage[]> = {};
    for (const h of me.contacts) {
      const id = dmChatId(me.handle, h);
      dmMessages[id] = state.dmMessages[id] || [];
    }

    const groupMessages: Record<string, WireMessage[]> = {};
    for (const g of myGroups) {
      groupMessages[g.id] = state.groupMessages[g.id] || [];
    }

    res.json({
      user: {
        ...toPublicProfile(me),
        wrappedPrivateKey: me.wrappedPrivateKey,
      },
      contacts: Object.values(contactProfiles),
      contactHandles: me.contacts,
      groups: myGroups,
      dmMessages,
      groupMessages,
      onlineHandles: Array.from(clientsByHandle.keys()),
    });
  });

  // Lookup any user by @handle
  app.get('/api/users/lookup', requireAuth, (req: AuthedRequest, res: Response) => {
    const raw = String(req.query.handle || '');
    if (!isValidHandle(raw)) {
      res.status(400).json({ error: 'Enter a valid @handle (2–24 letters/numbers/_)' });
      return;
    }
    const handle = normalizeHandle(raw);
    const target = state.users[handle];
    if (!target) {
      res.status(404).json({ error: `No account found for ${handle}` });
      return;
    }
    res.json({ profile: toPublicProfile(target) });
  });

  // Add contact by @handle
  app.post('/api/contacts', requireAuth, (req: AuthedRequest, res: Response) => {
    const me = state.users[req.userHandle!];
    const { handle: raw } = req.body as { handle?: string };
    if (!raw || !isValidHandle(raw)) {
      res.status(400).json({ error: 'Valid @handle required' });
      return;
    }
    const targetHandle = normalizeHandle(raw);
    if (targetHandle === me.handle) {
      res.status(400).json({ error: 'You cannot add yourself as a contact' });
      return;
    }
    const target = state.users[targetHandle];
    if (!target) {
      res.status(404).json({ error: `User ${targetHandle} does not exist` });
      return;
    }
    if (!me.contacts.includes(targetHandle)) {
      me.contacts.push(targetHandle);
      scheduleSave();
    }
    const chatId = dmChatId(me.handle, targetHandle);
    res.json({
      profile: toPublicProfile(target),
      chatId,
      messages: state.dmMessages[chatId] || [],
    });
  });

  // Update own profile (name, description/bio, dp)
  app.patch('/api/profile', requireAuth, (req: AuthedRequest, res: Response) => {
    const me = state.users[req.userHandle!];
    const { name, bio, dp } = req.body as { name?: string; bio?: string; dp?: string };
    if (typeof name === 'string' && name.trim()) {
      me.name = name.trim().slice(0, 48);
    }
    if (typeof bio === 'string') {
      me.bio = bio.trim().slice(0, 160);
    }
    if (typeof dp === 'string' && dp.trim()) {
      me.dp = sanitizeImageInput(dp, me.name);
    }
    scheduleSave();

    const updated = toPublicProfile(me);
    for (const contactHandle of me.contacts) {
      sendToHandle(contactHandle, { type: 'profile:updated', profile: updated });
    }
    res.json({ profile: updated });
  });

  // Send E2EE DM
  app.post('/api/messages/dm', requireAuth, (req: AuthedRequest, res: Response) => {
    const me = state.users[req.userHandle!];
    const { toHandle: rawTo, envelope, clientMsgId } = req.body as {
      toHandle?: string;
      envelope?: { n?: string; c?: string };
      clientMsgId?: string;
    };

    if (!rawTo || !isValidHandle(rawTo)) {
      res.status(400).json({ error: 'Valid recipient @handle required' });
      return;
    }
    const toHandle = normalizeHandle(rawTo);
    const recipient = state.users[toHandle];
    if (!recipient) {
      res.status(404).json({ error: 'Recipient not found' });
      return;
    }
    if (!envelope || typeof envelope.n !== 'string' || typeof envelope.c !== 'string') {
      res.status(400).json({ error: 'Encrypted envelope is required' });
      return;
    }
    if (envelope.c.length > 1_200_000) {
      res.status(413).json({ error: 'Encrypted payload too large' });
      return;
    }

    if (!me.contacts.includes(toHandle)) {
      me.contacts.push(toHandle);
    }
    if (!recipient.contacts.includes(me.handle)) {
      recipient.contacts.push(me.handle);
    }

    const chatId = dmChatId(me.handle, toHandle);
    const msg: WireMessage = {
      id:
        typeof clientMsgId === 'string' && clientMsgId.length <= 40
          ? clientMsgId
          : `m_${crypto.randomBytes(6).toString('hex')}`,
      chatId,
      sender: me.handle,
      ts: Date.now(),
      n: envelope.n,
      c: envelope.c,
    };

    if (!state.dmMessages[chatId]) state.dmMessages[chatId] = [];
    if (!state.dmMessages[chatId].some((m) => m.id === msg.id)) {
      state.dmMessages[chatId].push(msg);
      if (state.dmMessages[chatId].length > 500) {
        state.dmMessages[chatId] = state.dmMessages[chatId].slice(-500);
      }
      scheduleSave();
    }

    sendToHandle(toHandle, {
      type: 'message:dm',
      message: msg,
      peerProfile: toPublicProfile(me),
    });
    sendToHandle(me.handle, {
      type: 'message:dm',
      message: msg,
      peerProfile: toPublicProfile(recipient),
    });

    res.status(201).json({ message: msg });
  });

  // Create E2EE Group
  app.post('/api/groups', requireAuth, (req: AuthedRequest, res: Response) => {
    const me = state.users[req.userHandle!];
    const { name, dp, wrappedKeys } = req.body as {
      name?: string;
      dp?: string;
      wrappedKeys?: Record<string, GroupWrappedKey>;
    };

    if (!name || typeof name !== 'string' || !name.trim()) {
      res.status(400).json({ error: 'Group name is required' });
      return;
    }
    if (!wrappedKeys || typeof wrappedKeys !== 'object' || !wrappedKeys[me.handle]) {
      res.status(400).json({ error: 'Encrypted group keys are required' });
      return;
    }

    const members = Object.keys(wrappedKeys)
      .map(normalizeHandle)
      .filter((h) => Boolean(state.users[h]));
    if (!members.includes(me.handle)) members.unshift(me.handle);

    const groupId = `grp_${crypto.randomBytes(5).toString('hex')}`;
    const cleanName = name.trim().slice(0, 48);
    const group: GroupChatInfo = {
      id: groupId,
      name: cleanName,
      dp: sanitizeImageInput(dp, cleanName),
      createdBy: me.handle,
      createdAt: Date.now(),
      members,
      wrappedKeys,
    };

    state.groups[groupId] = group;
    state.groupMessages[groupId] = [];
    scheduleSave();

    const memberProfiles = members.map((h) => toPublicProfile(state.users[h]));
    for (const member of members) {
      sendToHandle(member, { type: 'group:created', group, memberProfiles });
    }

    res.status(201).json({ group, memberProfiles });
  });

  // Add member to existing E2EE Group
  app.post('/api/groups/:groupId/members', requireAuth, (req: AuthedRequest, res: Response) => {
    const me = state.users[req.userHandle!];
    const groupId = String(req.params.groupId);
    const group = state.groups[groupId];
    if (!group || !group.members.includes(me.handle)) {
      res.status(404).json({ error: 'Group not found' });
      return;
    }

    const { handle: rawHandle, wrappedKey } = req.body as {
      handle?: string;
      wrappedKey?: GroupWrappedKey;
    };
    if (!rawHandle || !isValidHandle(rawHandle)) {
      res.status(400).json({ error: 'Valid @handle required' });
      return;
    }
    const targetHandle = normalizeHandle(rawHandle);
    if (!state.users[targetHandle]) {
      res.status(404).json({ error: `User ${targetHandle} not found` });
      return;
    }
    if (!wrappedKey || typeof wrappedKey.n !== 'string' || typeof wrappedKey.c !== 'string') {
      res.status(400).json({ error: 'Wrapped group key required' });
      return;
    }

    if (!group.members.includes(targetHandle)) {
      group.members.push(targetHandle);
    }
    group.wrappedKeys[targetHandle] = {
      wrappedBy: me.handle,
      n: wrappedKey.n,
      c: wrappedKey.c,
    };
    scheduleSave();

    const memberProfiles = group.members.map((h) => toPublicProfile(state.users[h]));
    for (const member of group.members) {
      sendToHandle(member, { type: 'group:updated', group, memberProfiles });
    }

    res.json({ group, memberProfiles });
  });

  // Send E2EE Group message
  app.post('/api/groups/:groupId/messages', requireAuth, (req: AuthedRequest, res: Response) => {
    const me = state.users[req.userHandle!];
    const groupId = String(req.params.groupId);
    const group = state.groups[groupId];
    if (!group || !group.members.includes(me.handle)) {
      res.status(404).json({ error: 'Group not found' });
      return;
    }

    const { envelope, clientMsgId } = req.body as {
      envelope?: { n?: string; c?: string };
      clientMsgId?: string;
    };
    if (!envelope || typeof envelope.n !== 'string' || typeof envelope.c !== 'string') {
      res.status(400).json({ error: 'Encrypted envelope is required' });
      return;
    }
    if (envelope.c.length > 1_200_000) {
      res.status(413).json({ error: 'Encrypted payload too large' });
      return;
    }

    const msg: WireMessage = {
      id:
        typeof clientMsgId === 'string' && clientMsgId.length <= 40
          ? clientMsgId
          : `g_${crypto.randomBytes(6).toString('hex')}`,
      chatId: groupId,
      sender: me.handle,
      ts: Date.now(),
      n: envelope.n,
      c: envelope.c,
    };

    if (!state.groupMessages[groupId]) state.groupMessages[groupId] = [];
    if (!state.groupMessages[groupId].some((m) => m.id === msg.id)) {
      state.groupMessages[groupId].push(msg);
      if (state.groupMessages[groupId].length > 500) {
        state.groupMessages[groupId] = state.groupMessages[groupId].slice(-500);
      }
      scheduleSave();
    }

    for (const member of group.members) {
      sendToHandle(member, { type: 'message:group', message: msg });
    }

    res.status(201).json({ message: msg });
  });

  // Safe Link Preview Fetcher (SSRF protected)
  app.get('/api/link-preview', requireAuth, async (req: AuthedRequest, res: Response) => {
    const rawUrl = String(req.query.url || '').trim();
    if (!rawUrl || rawUrl.length > 2048) {
      res.status(400).json({ error: 'Valid URL is required' });
      return;
    }
    try {
      const preview = await fetchSafeLinkPreview(rawUrl);
      res.json({ preview });
    } catch {
      try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          res.json({
            preview: {
              url: parsed.toString(),
              title: parsed.hostname,
              siteName: parsed.hostname,
            } satisfies LinkPreviewResponse,
          });
          return;
        }
      } catch {
        // invalid URL
      }
      res.status(400).json({ error: 'Could not preview URL' });
    }
  });

  // Compact Encrypted GitHub Gist Sync (passes already-encrypted EZC1 string only)
  app.post('/api/github/gist-sync', requireAuth, async (req: AuthedRequest, res: Response) => {
    const { githubToken, gistId, filename, encryptedVault } = req.body as {
      githubToken?: string;
      gistId?: string;
      filename?: string;
      encryptedVault?: string;
    };
    if (!githubToken || typeof githubToken !== 'string') {
      res.status(400).json({ error: 'GitHub Personal Access Token is required' });
      return;
    }
    if (!encryptedVault || typeof encryptedVault !== 'string' || !encryptedVault.startsWith('EZC1.')) {
      res.status(400).json({ error: 'Compact encrypted EZC1 payload required' });
      return;
    }
    const safeName =
      typeof filename === 'string' && /^[a-zA-Z0-9._-]{3,48}$/.test(filename)
        ? filename
        : 'ezchat.vault.ezc';

    try {
      const cleanGistId =
        typeof gistId === 'string' && /^[a-f0-9]{10,40}$/i.test(gistId.trim())
          ? gistId.trim()
          : '';
      const endpoint = cleanGistId
        ? `https://api.github.com/gists/${cleanGistId}`
        : 'https://api.github.com/gists';

      const ghRes = await fetch(endpoint, {
        method: cleanGistId ? 'PATCH' : 'POST',
        signal: AbortSignal.timeout(8000),
        headers: {
          Authorization: `Bearer ${githubToken.trim()}`,
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
          'User-Agent': 'EZChat-Vault-Sync',
        },
        body: JSON.stringify({
          description: 'EZ Chat Encrypted Vault Backup (EZC1)',
          public: false,
          files: {
            [safeName]: {
              content: encryptedVault,
            },
          },
        }),
      });

      const body = (await ghRes.json()) as { id?: string; html_url?: string; message?: string };
      if (!ghRes.ok) {
        res.status(ghRes.status).json({ error: body.message || 'GitHub sync failed' });
        return;
      }

      res.json({
        gistId: body.id,
        htmlUrl: body.html_url,
        filename: safeName,
        bytes: encryptedVault.length,
      });
    } catch {
      res.status(502).json({ error: 'Could not reach GitHub API' });
    }
  });

  app.post('/api/github/gist-pull', requireAuth, async (req: AuthedRequest, res: Response) => {
    const { githubToken, gistId } = req.body as { githubToken?: string; gistId?: string };
    if (!githubToken || typeof githubToken !== 'string') {
      res.status(400).json({ error: 'GitHub Personal Access Token is required' });
      return;
    }
    const cleanGistId =
      typeof gistId === 'string' && /^[a-f0-9]{10,40}$/i.test(gistId.trim()) ? gistId.trim() : '';
    if (!cleanGistId) {
      res.status(400).json({ error: 'Valid GitHub Gist ID is required' });
      return;
    }

    try {
      const ghRes = await fetch(`https://api.github.com/gists/${cleanGistId}`, {
        signal: AbortSignal.timeout(8000),
        headers: {
          Authorization: `Bearer ${githubToken.trim()}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'EZChat-Vault-Sync',
        },
      });
      const body = (await ghRes.json()) as {
        message?: string;
        files?: Record<string, { content?: string; filename?: string }>;
      };
      if (!ghRes.ok || !body.files) {
        res.status(ghRes.status).json({ error: body.message || 'Could not fetch Gist' });
        return;
      }

      const fileEntry = Object.values(body.files).find(
        (f) => typeof f.content === 'string' && f.content.trim().startsWith('EZC1.')
      );
      if (!fileEntry?.content) {
        res.status(404).json({ error: 'No EZC1 encrypted vault file found in Gist' });
        return;
      }

      res.json({
        encryptedVault: fileEntry.content.trim(),
        filename: fileEntry.filename || 'ezchat.vault.ezc',
      });
    } catch {
      res.status(502).json({ error: 'Could not reach GitHub API' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws: WebSocket) => {
    let authedHandle: string | null = null;

    const authTimeout = setTimeout(() => {
      if (!authedHandle && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'auth:error', error: 'Auth timeout' } satisfies ServerWsEvent));
        ws.close();
      }
    }, 8000);

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as { type?: string; token?: string };
        if (msg.type === 'auth' && typeof msg.token === 'string') {
          const handle = verifySessionToken(msg.token);
          if (!handle) {
            ws.send(
              JSON.stringify({ type: 'auth:error', error: 'Invalid token' } satisfies ServerWsEvent)
            );
            ws.close();
            return;
          }
          clearTimeout(authTimeout);
          authedHandle = handle;
          if (!clientsByHandle.has(handle)) {
            clientsByHandle.set(handle, new Set());
          }
          clientsByHandle.get(handle)!.add(ws);
          ws.send(JSON.stringify({ type: 'auth:ok', handle } satisfies ServerWsEvent));
          broadcastPresence();
        }
      } catch {
        // ignore malformed frames
      }
    });

    ws.on('close', () => {
      clearTimeout(authTimeout);
      if (authedHandle) {
        const set = clientsByHandle.get(authedHandle);
        if (set) {
          set.delete(ws);
          if (set.size === 0) clientsByHandle.delete(authedHandle);
        }
        broadcastPresence();
      }
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`EZ Chat server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
