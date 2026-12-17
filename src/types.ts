import type { EncryptedEnvelope, PlainMessagePayload, WrappedPrivateKeyBundle } from './utils/crypto';

export interface UserProfile {
  handle: string;
  name: string;
  bio: string;
  dp: string;
  publicKey: string;
}

export interface AuthUser extends UserProfile {
  wrappedPrivateKey: WrappedPrivateKeyBundle;
}

export interface WireMessage {
  id: string;
  chatId: string;
  sender: string;
  ts: number;
  n: string;
  c: string;
}

export interface DecryptedMessage {
  id: string;
  chatId: string;
  sender: string;
  ts: number;
  payload: PlainMessagePayload;
  decryptError?: boolean;
}

export interface GroupWrappedKey {
  wrappedBy: string;
  n: string;
  c: string;
}

export interface GroupChatInfo {
  id: string;
  name: string;
  dp: string;
  createdBy: string;
  createdAt: number;
  members: string[];
  wrappedKeys: Record<string, GroupWrappedKey>;
}

export interface ChatThreadSummary {
  id: string;
  kind: 'dm' | 'group';
  title: string;
  subtitle: string;
  dp: string;
  handle?: string;
  members?: string[];
  lastTs: number;
  lastPreview: string;
  unread: number;
}

export interface LinkPreviewResponse {
  url: string;
  title: string;
  description?: string;
  image?: string;
  siteName?: string;
}

export type ServerWsEvent =
  | { type: 'auth:ok'; handle: string }
  | { type: 'auth:error'; error: string }
  | { type: 'message:dm'; message: WireMessage; peerProfile?: UserProfile }
  | { type: 'message:group'; message: WireMessage }
  | { type: 'group:created'; group: GroupChatInfo; memberProfiles: UserProfile[] }
  | { type: 'group:updated'; group: GroupChatInfo; memberProfiles: UserProfile[] }
  | { type: 'profile:updated'; profile: UserProfile }
  | { type: 'presence:update'; onlineHandles: string[] };

export type EncryptedKeyEnvelope = EncryptedEnvelope;
