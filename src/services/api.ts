import type {
  AuthUser,
  GroupChatInfo,
  GroupWrappedKey,
  LinkPreviewResponse,
  UserProfile,
  WireMessage,
} from '../types';
import type { EncryptedEnvelope, WrappedPrivateKeyBundle } from '../utils/crypto';

export interface BootstrapResponse {
  user: AuthUser;
  contacts: UserProfile[];
  contactHandles: string[];
  groups: GroupChatInfo[];
  dmMessages: Record<string, WireMessage[]>;
  groupMessages: Record<string, WireMessage[]>;
  onlineHandles: string[];
}

async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(path, { ...options, headers });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export function registerAccount(payload: {
  handle: string;
  password: string;
  name: string;
  bio: string;
  dp: string;
  publicKey: string;
  wrappedPrivateKey: WrappedPrivateKeyBundle;
}) {
  return apiFetch<{ token: string; user: AuthUser }>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function loginAccount(payload: { handle: string; password: string }) {
  return apiFetch<{ token: string; user: AuthUser }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchBootstrap(token: string) {
  return apiFetch<BootstrapResponse>('/api/bootstrap', { method: 'GET' }, token);
}

export function lookupUserByHandle(token: string, handle: string) {
  return apiFetch<{ profile: UserProfile }>(
    `/api/users/lookup?handle=${encodeURIComponent(handle)}`,
    { method: 'GET' },
    token
  );
}

export function addContactByHandle(token: string, handle: string) {
  return apiFetch<{ profile: UserProfile; chatId: string; messages: WireMessage[] }>(
    '/api/contacts',
    {
      method: 'POST',
      body: JSON.stringify({ handle }),
    },
    token
  );
}

export function updateProfileApi(
  token: string,
  payload: { name: string; bio: string; dp?: string }
) {
  return apiFetch<{ profile: UserProfile }>(
    '/api/profile',
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
    token
  );
}

export function sendDmMessageApi(
  token: string,
  payload: { toHandle: string; envelope: EncryptedEnvelope; clientMsgId: string }
) {
  return apiFetch<{ message: WireMessage }>(
    '/api/messages/dm',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    token
  );
}

export function createGroupApi(
  token: string,
  payload: { name: string; dp?: string; wrappedKeys: Record<string, GroupWrappedKey> }
) {
  return apiFetch<{ group: GroupChatInfo; memberProfiles: UserProfile[] }>(
    '/api/groups',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    token
  );
}

export function addGroupMemberApi(
  token: string,
  groupId: string,
  payload: { handle: string; wrappedKey: GroupWrappedKey }
) {
  return apiFetch<{ group: GroupChatInfo; memberProfiles: UserProfile[] }>(
    `/api/groups/${encodeURIComponent(groupId)}/members`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    token
  );
}

export function sendGroupMessageApi(
  token: string,
  groupId: string,
  payload: { envelope: EncryptedEnvelope; clientMsgId: string }
) {
  return apiFetch<{ message: WireMessage }>(
    `/api/groups/${encodeURIComponent(groupId)}/messages`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    token
  );
}

export function fetchLinkPreviewApi(token: string, url: string) {
  return apiFetch<{ preview: LinkPreviewResponse }>(
    `/api/link-preview?url=${encodeURIComponent(url)}`,
    { method: 'GET' },
    token
  );
}

export function syncVaultToGithubGistApi(
  token: string,
  payload: { githubToken: string; gistId?: string; filename: string; encryptedVault: string }
) {
  return apiFetch<{ gistId: string; htmlUrl: string; filename: string; bytes: number }>(
    '/api/github/gist-sync',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    token
  );
}

export function pullVaultFromGithubGistApi(
  token: string,
  payload: { githubToken: string; gistId: string }
) {
  return apiFetch<{ encryptedVault: string; filename: string }>(
    '/api/github/gist-pull',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    token
  );
}
