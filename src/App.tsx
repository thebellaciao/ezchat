import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AuthView } from './components/AuthView';
import { ChatPane } from './components/ChatPane';
import { ChatSidebar } from './components/ChatSidebar';
import {
  AddGroupMemberModal,
  ImageLightbox,
  PlusActionModal,
  ProfileModal,
  VaultModal,
} from './components/Modals';
import {
  addContactByHandle,
  addGroupMemberApi,
  createGroupApi,
  fetchBootstrap,
  fetchLinkPreviewApi,
  loginAccount,
  lookupUserByHandle,
  pullVaultFromGithubGistApi,
  registerAccount,
  sendDmMessageApi,
  sendGroupMessageApi,
  syncVaultToGithubGistApi,
  updateProfileApi,
} from './services/api';
import type {
  AuthUser,
  ChatThreadSummary,
  DecryptedMessage,
  GroupChatInfo,
  LinkPreviewResponse,
  ServerWsEvent,
  UserProfile,
  WireMessage,
} from './types';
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
  type CompactVaultData,
  type PlainMessagePayload,
} from './utils/crypto';
import { normalizeHandle } from './utils/validation';

function dmChatId(a: string, b: string): string {
  const sorted = [normalizeHandle(a), normalizeHandle(b)].sort();
  return `dm:${sorted[0]}:${sorted[1]}`;
}

export default function App() {
  // Auth token & private key stay strictly in React memory
  const [token, setToken] = useState<string | null>(null);
  const [me, setMe] = useState<AuthUser | null>(null);
  const [myFingerprint, setMyFingerprint] = useState('');
  const privateKeyRef = useRef<CryptoKey | null>(null);

  const [profilesByHandle, setProfilesByHandle] = useState<Record<string, UserProfile>>({});
  const [contactHandles, setContactHandles] = useState<string[]>([]);
  const [groups, setGroups] = useState<Record<string, GroupChatInfo>>({});
  const [messagesByChat, setMessagesByChat] = useState<Record<string, DecryptedMessage[]>>({});
  const [unreadByChat, setUnreadByChat] = useState<Record<string, number>>({});
  const [onlineHandles, setOnlineHandles] = useState<Set<string>>(new Set());

  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const activeChatRef = useRef<string | null>(null);
  useEffect(() => {
    activeChatRef.current = activeChatId;
  }, [activeChatId]);

  const [mobileView, setMobileView] = useState<'list' | 'chat'>('list');
  const [searchQuery, setSearchQuery] = useState('');
  const [showPlusModal, setShowPlusModal] = useState(false);
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [showVaultModal, setShowVaultModal] = useState(false);
  const [showAddMemberModal, setShowAddMemberModal] = useState(false);
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);

  const dmKeyCacheRef = useRef<Map<string, CryptoKey>>(new Map());
  const groupKeyCacheRef = useRef<Map<string, CryptoKey>>(new Map());
  const profilesRef = useRef<Record<string, UserProfile>>({});
  useEffect(() => {
    profilesRef.current = profilesByHandle;
  }, [profilesByHandle]);

  const groupsRef = useRef<Record<string, GroupChatInfo>>({});
  useEffect(() => {
    groupsRef.current = groups;
  }, [groups]);

  const getDmAesKey = useCallback(
    async (peerHandle: string, peerPubKey?: string): Promise<CryptoKey> => {
      const cached = dmKeyCacheRef.current.get(peerHandle);
      if (cached) return cached;
      const myPriv = privateKeyRef.current;
      const pub = peerPubKey || profilesRef.current[peerHandle]?.publicKey;
      if (!myPriv || !pub) {
        throw new Error('Missing encryption keys for contact');
      }
      const key = await deriveSharedAesKey(myPriv, pub);
      dmKeyCacheRef.current.set(peerHandle, key);
      return key;
    },
    []
  );

  const getGroupAesKey = useCallback(
    async (group: GroupChatInfo, currentMeHandle: string, knownProfiles: Record<string, UserProfile>) => {
      const cached = groupKeyCacheRef.current.get(group.id);
      if (cached) return cached;
      const myPriv = privateKeyRef.current;
      const wrapped = group.wrappedKeys[currentMeHandle];
      if (!myPriv || !wrapped) {
        throw new Error('Missing group decryption key');
      }
      const senderPub =
        wrapped.wrappedBy === currentMeHandle
          ? me?.publicKey || knownProfiles[currentMeHandle]?.publicKey
          : knownProfiles[wrapped.wrappedBy]?.publicKey;
      if (!senderPub) {
        throw new Error('Missing group key wrapper public key');
      }
      const key = await unwrapGroupKeyFromMember(
        { n: wrapped.n, c: wrapped.c },
        myPriv,
        senderPub
      );
      groupKeyCacheRef.current.set(group.id, key);
      return key;
    },
    [me?.publicKey]
  );

  const decryptWireMessages = useCallback(
    async (
      wireList: WireMessage[],
      aesKeyPromise: Promise<CryptoKey>
    ): Promise<DecryptedMessage[]> => {
      let aesKey: CryptoKey | null = null;
      try {
        aesKey = await aesKeyPromise;
      } catch {
        aesKey = null;
      }
      const out: DecryptedMessage[] = [];
      for (const m of wireList) {
        if (!aesKey) {
          out.push({
            id: m.id,
            chatId: m.chatId,
            sender: m.sender,
            ts: m.ts,
            payload: { ts: m.ts },
            decryptError: true,
          });
          continue;
        }
        try {
          const payload = await decryptPayloadWithAesKey(aesKey, { n: m.n, c: m.c });
          out.push({ id: m.id, chatId: m.chatId, sender: m.sender, ts: m.ts, payload });
        } catch {
          out.push({
            id: m.id,
            chatId: m.chatId,
            sender: m.sender,
            ts: m.ts,
            payload: { ts: m.ts },
            decryptError: true,
          });
        }
      }
      return out;
    },
    []
  );

  const loadFullSession = useCallback(
    async (authToken: string, authUser: AuthUser, privKey: CryptoKey) => {
      privateKeyRef.current = privKey;
      dmKeyCacheRef.current.clear();
      groupKeyCacheRef.current.clear();

      const fp = await computeKeyFingerprint(authUser.publicKey);
      setMyFingerprint(fp);
      setMe(authUser);
      setToken(authToken);

      const boot = await fetchBootstrap(authToken);
      const profileMap: Record<string, UserProfile> = {
        [boot.user.handle]: boot.user,
      };
      for (const c of boot.contacts) {
        profileMap[c.handle] = c;
      }
      profilesRef.current = profileMap;
      setProfilesByHandle(profileMap);
      setContactHandles(boot.contactHandles);
      setOnlineHandles(new Set(boot.onlineHandles));

      const groupMap: Record<string, GroupChatInfo> = {};
      for (const g of boot.groups) {
        groupMap[g.id] = g;
      }
      groupsRef.current = groupMap;
      setGroups(groupMap);

      const decByChat: Record<string, DecryptedMessage[]> = {};
      for (const peerHandle of boot.contactHandles) {
        const cid = dmChatId(boot.user.handle, peerHandle);
        const rawList = boot.dmMessages[cid] || [];
        const peer = profileMap[peerHandle];
        if (peer) {
          decByChat[cid] = await decryptWireMessages(
            rawList,
            deriveSharedAesKey(privKey, peer.publicKey).then((k) => {
              dmKeyCacheRef.current.set(peerHandle, k);
              return k;
            })
          );
        }
      }

      for (const g of boot.groups) {
        const rawList = boot.groupMessages[g.id] || [];
        decByChat[g.id] = await decryptWireMessages(
          rawList,
          (async () => {
            const wrapped = g.wrappedKeys[boot.user.handle];
            if (!wrapped) throw new Error('No group key');
            const wrapperPub =
              wrapped.wrappedBy === boot.user.handle
                ? boot.user.publicKey
                : profileMap[wrapped.wrappedBy]?.publicKey;
            if (!wrapperPub) throw new Error('No wrapper key');
            const gk = await unwrapGroupKeyFromMember(
              { n: wrapped.n, c: wrapped.c },
              privKey,
              wrapperPub
            );
            groupKeyCacheRef.current.set(g.id, gk);
            return gk;
          })()
        );
      }

      setMessagesByChat(decByChat);

      const firstDm = boot.contactHandles[0]
        ? dmChatId(boot.user.handle, boot.contactHandles[0])
        : null;
      const firstGrp = boot.groups[0]?.id || null;
      setActiveChatId(firstDm || firstGrp);
    },
    [decryptWireMessages]
  );

  // WebSocket real-time connection
  useEffect(() => {
    if (!token || !me) return;
    let closed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (closed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${proto}//${window.location.host}/ws`);

      ws.onopen = () => {
        ws?.send(JSON.stringify({ type: 'auth', token }));
      };

      ws.onmessage = async (ev) => {
        try {
          const event = JSON.parse(String(ev.data)) as ServerWsEvent;
          if (event.type === 'presence:update') {
            setOnlineHandles(new Set(event.onlineHandles));
          } else if (event.type === 'profile:updated') {
            setProfilesByHandle((prev) => ({
              ...prev,
              [event.profile.handle]: event.profile,
            }));
          } else if (event.type === 'message:dm') {
            const { message, peerProfile } = event;
            const peerHandle =
              message.sender === me.handle
                ? message.chatId.split(':').slice(1).find((h) => h !== me.handle) || ''
                : message.sender;

            if (peerProfile) {
              setProfilesByHandle((prev) => ({ ...prev, [peerProfile.handle]: peerProfile }));
              setContactHandles((prev) =>
                prev.includes(peerProfile.handle) ? prev : [...prev, peerProfile.handle]
              );
            }

            let decMsg: DecryptedMessage;
            try {
              const key = await getDmAesKey(peerHandle, peerProfile?.publicKey);
              const payload = await decryptPayloadWithAesKey(key, {
                n: message.n,
                c: message.c,
              });
              decMsg = {
                id: message.id,
                chatId: message.chatId,
                sender: message.sender,
                ts: message.ts,
                payload,
              };
            } catch {
              decMsg = {
                id: message.id,
                chatId: message.chatId,
                sender: message.sender,
                ts: message.ts,
                payload: { ts: message.ts },
                decryptError: true,
              };
            }

            setMessagesByChat((prev) => {
              const existing = prev[message.chatId] || [];
              if (existing.some((m) => m.id === decMsg.id)) return prev;
              return { ...prev, [message.chatId]: [...existing, decMsg] };
            });

            if (activeChatRef.current !== message.chatId && message.sender !== me.handle) {
              setUnreadByChat((prev) => ({
                ...prev,
                [message.chatId]: (prev[message.chatId] || 0) + 1,
              }));
            }
          } else if (event.type === 'group:created' || event.type === 'group:updated') {
            setProfilesByHandle((prev) => {
              const next = { ...prev };
              for (const p of event.memberProfiles) next[p.handle] = p;
              return next;
            });
            setGroups((prev) => ({ ...prev, [event.group.id]: event.group }));
          } else if (event.type === 'message:group') {
            const { message } = event;
            const grp = groupsRef.current[message.chatId];
            if (!grp) return;

            let decMsg: DecryptedMessage;
            try {
              const gk = await getGroupAesKey(grp, me.handle, profilesRef.current);
              const payload = await decryptPayloadWithAesKey(gk, {
                n: message.n,
                c: message.c,
              });
              decMsg = {
                id: message.id,
                chatId: message.chatId,
                sender: message.sender,
                ts: message.ts,
                payload,
              };
            } catch {
              decMsg = {
                id: message.id,
                chatId: message.chatId,
                sender: message.sender,
                ts: message.ts,
                payload: { ts: message.ts },
                decryptError: true,
              };
            }

            setMessagesByChat((prev) => {
              const existing = prev[message.chatId] || [];
              if (existing.some((m) => m.id === decMsg.id)) return prev;
              return { ...prev, [message.chatId]: [...existing, decMsg] };
            });

            if (activeChatRef.current !== message.chatId && message.sender !== me.handle) {
              setUnreadByChat((prev) => ({
                ...prev,
                [message.chatId]: (prev[message.chatId] || 0) + 1,
              }));
            }
          }
        } catch {
          // ignore malformed event
        }
      };

      ws.onclose = () => {
        if (!closed) {
          reconnectTimer = setTimeout(connect, 1800);
        }
      };
    };

    connect();
    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [token, me, getDmAesKey, getGroupAesKey]);

  const handleLogin = async (handle: string, password: string) => {
    const res = await loginAccount({ handle, password });
    const privKey = await unwrapPrivateKeyWithPassword(res.user.wrappedPrivateKey, password);
    await loadFullSession(res.token, res.user, privKey);
  };

  const handleRegister = async (payload: {
    handle: string;
    password: string;
    name: string;
    bio: string;
    dp: string;
  }) => {
    const pair = await generateIdentityKeyPair();
    const wrappedPrivateKey = await wrapPrivateKeyWithPassword(pair.privateKey, payload.password);
    const res = await registerAccount({
      handle: payload.handle,
      password: payload.password,
      name: payload.name,
      bio: payload.bio,
      dp: payload.dp,
      publicKey: pair.publicKeyB64u,
      wrappedPrivateKey,
    });
    await loadFullSession(res.token, res.user, pair.privateKey);
  };

  const handleLogout = () => {
    setToken(null);
    setMe(null);
    privateKeyRef.current = null;
    dmKeyCacheRef.current.clear();
    groupKeyCacheRef.current.clear();
    setProfilesByHandle({});
    setContactHandles([]);
    setGroups({});
    setMessagesByChat({});
    setActiveChatId(null);
    setUnreadByChat({});
  };

  const handleSelectChat = (chatId: string) => {
    setActiveChatId(chatId);
    setMobileView('chat');
    setUnreadByChat((prev) => {
      if (!prev[chatId]) return prev;
      const next = { ...prev };
      delete next[chatId];
      return next;
    });
  };

  const handleAddContact = async (handle: string) => {
    if (!token || !me) return;
    const res = await addContactByHandle(token, handle);
    setProfilesByHandle((prev) => ({ ...prev, [res.profile.handle]: res.profile }));
    setContactHandles((prev) =>
      prev.includes(res.profile.handle) ? prev : [...prev, res.profile.handle]
    );
    const dec = await decryptWireMessages(
      res.messages,
      getDmAesKey(res.profile.handle, res.profile.publicKey)
    );
    setMessagesByChat((prev) => ({ ...prev, [res.chatId]: dec }));
    handleSelectChat(res.chatId);
  };

  const handleCreateGroup = async (payload: {
    name: string;
    dp: string;
    members: UserProfile[];
  }) => {
    if (!token || !me || !privateKeyRef.current) return;
    const groupKey = await generateGroupAesKey();
    const myWrapped = await wrapGroupKeyForMember(
      groupKey,
      privateKeyRef.current,
      me.publicKey
    );
    const wrappedKeys: Record<string, { wrappedBy: string; n: string; c: string }> = {
      [me.handle]: { wrappedBy: me.handle, n: myWrapped.n, c: myWrapped.c },
    };

    for (const member of payload.members) {
      const w = await wrapGroupKeyForMember(groupKey, privateKeyRef.current, member.publicKey);
      wrappedKeys[member.handle] = { wrappedBy: me.handle, n: w.n, c: w.c };
    }

    const res = await createGroupApi(token, {
      name: payload.name,
      dp: payload.dp,
      wrappedKeys,
    });
    groupKeyCacheRef.current.set(res.group.id, groupKey);
    setProfilesByHandle((prev) => {
      const next = { ...prev };
      for (const p of res.memberProfiles) next[p.handle] = p;
      return next;
    });
    setGroups((prev) => ({ ...prev, [res.group.id]: res.group }));
    setMessagesByChat((prev) => ({ ...prev, [res.group.id]: [] }));
    handleSelectChat(res.group.id);
  };

  const handleAddGroupMember = async (handle: string) => {
    if (!token || !me || !privateKeyRef.current || !activeChatId) return;
    const grp = groups[activeChatId];
    if (!grp) return;
    const { profile } = await lookupUserByHandle(token, handle);
    const gk = await getGroupAesKey(grp, me.handle, profilesByHandle);
    const wrapped = await wrapGroupKeyForMember(gk, privateKeyRef.current, profile.publicKey);
    const res = await addGroupMemberApi(token, grp.id, {
      handle: profile.handle,
      wrappedKey: { wrappedBy: me.handle, n: wrapped.n, c: wrapped.c },
    });
    setProfilesByHandle((prev) => {
      const next = { ...prev };
      for (const p of res.memberProfiles) next[p.handle] = p;
      return next;
    });
    setGroups((prev) => ({ ...prev, [res.group.id]: res.group }));
  };

  const handleSaveProfile = async (payload: { name: string; bio: string; dp?: string }) => {
    if (!token || !me) return;
    const res = await updateProfileApi(token, payload);
    setMe((prev) => (prev ? { ...prev, ...res.profile } : prev));
    setProfilesByHandle((prev) => ({ ...prev, [res.profile.handle]: res.profile }));
  };

  const handleFetchLinkPreview = useCallback(
    async (url: string): Promise<LinkPreviewResponse | null> => {
      if (!token) return null;
      try {
        const res = await fetchLinkPreviewApi(token, url);
        return res.preview;
      } catch {
        return null;
      }
    },
    [token]
  );

  const handleSendMessage = async (payload: {
    text: string;
    imageDataUrl?: string;
    linkPreview?: LinkPreviewResponse;
  }) => {
    if (!token || !me || !activeChatId) return;
    const plain: PlainMessagePayload = {
      ts: Date.now(),
    };
    if (payload.text) plain.t = payload.text;
    if (payload.imageDataUrl) plain.i = payload.imageDataUrl;
    if (payload.linkPreview) {
      plain.l = {
        u: payload.linkPreview.url,
        t: payload.linkPreview.title,
        d: payload.linkPreview.description,
        p: payload.linkPreview.image,
        s: payload.linkPreview.siteName,
      };
    }

    const clientMsgId = `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

    if (activeChatId.startsWith('dm:')) {
      const peerHandle = activeChatId.split(':').slice(1).find((h) => h !== me.handle);
      if (!peerHandle) return;
      const aesKey = await getDmAesKey(peerHandle);
      const envelope = await encryptPayloadWithAesKey(aesKey, plain);
      const res = await sendDmMessageApi(token, {
        toHandle: peerHandle,
        envelope,
        clientMsgId,
      });
      setMessagesByChat((prev) => {
        const existing = prev[activeChatId] || [];
        if (existing.some((m) => m.id === res.message.id)) return prev;
        return {
          ...prev,
          [activeChatId]: [
            ...existing,
            { id: res.message.id, chatId: activeChatId, sender: me.handle, ts: res.message.ts, payload: plain },
          ],
        };
      });
    } else {
      const grp = groups[activeChatId];
      if (!grp) return;
      const gk = await getGroupAesKey(grp, me.handle, profilesByHandle);
      const envelope = await encryptPayloadWithAesKey(gk, plain);
      const res = await sendGroupMessageApi(token, grp.id, { envelope, clientMsgId });
      setMessagesByChat((prev) => {
        const existing = prev[activeChatId] || [];
        if (existing.some((m) => m.id === res.message.id)) return prev;
        return {
          ...prev,
          [activeChatId]: [
            ...existing,
            { id: res.message.id, chatId: activeChatId, sender: me.handle, ts: res.message.ts, payload: plain },
          ],
        };
      });
    }
  };

  // Build threads for sidebar
  const threads: ChatThreadSummary[] = useMemo(() => {
    if (!me) return [];
    const list: ChatThreadSummary[] = [];

    for (const peerHandle of contactHandles) {
      const peer = profilesByHandle[peerHandle];
      if (!peer) continue;
      const cid = dmChatId(me.handle, peerHandle);
      const msgs = messagesByChat[cid] || [];
      const last = msgs[msgs.length - 1];
      const preview = last
        ? last.payload.t || (last.payload.i ? 'Photo attachment' : last.payload.l?.t || 'Encrypted message')
        : peer.bio || peer.handle;

      list.push({
        id: cid,
        kind: 'dm',
        title: peer.name,
        subtitle: peer.handle,
        dp: peer.dp,
        handle: peer.handle,
        lastTs: last?.ts || 0,
        lastPreview: preview,
        unread: unreadByChat[cid] || 0,
      });
    }

    for (const grp of Object.values(groups)) {
      const msgs = messagesByChat[grp.id] || [];
      const last = msgs[msgs.length - 1];
      const preview = last
        ? `${last.sender}: ${last.payload.t || (last.payload.i ? 'Photo' : 'Link')}`
        : `${grp.members.length} members`;

      list.push({
        id: grp.id,
        kind: 'group',
        title: grp.name,
        subtitle: `${grp.members.length} members`,
        dp: grp.dp,
        members: grp.members,
        lastTs: last?.ts || grp.createdAt,
        lastPreview: preview,
        unread: unreadByChat[grp.id] || 0,
      });
    }

    return list.sort((a, b) => b.lastTs - a.lastTs);
  }, [me, contactHandles, profilesByHandle, groups, messagesByChat, unreadByChat]);

  const activeChat = useMemo(() => {
    if (!activeChatId || !me) return null;
    if (activeChatId.startsWith('dm:')) {
      const peerHandle = activeChatId.split(':').slice(1).find((h) => h !== me.handle);
      const peer = peerHandle ? profilesByHandle[peerHandle] : undefined;
      if (!peer) return null;
      return { kind: 'dm' as const, chatId: activeChatId, peer };
    }
    const grp = groups[activeChatId];
    if (!grp) return null;
    const memberProfiles = grp.members.map((h) => profilesByHandle[h]).filter(Boolean);
    return { kind: 'group' as const, chatId: activeChatId, group: grp, members: memberProfiles };
  }, [activeChatId, me, profilesByHandle, groups]);

  const buildVaultPayload = useCallback((): CompactVaultData => {
    if (!me) throw new Error('Not signed in');
    return {
      owner: me.handle,
      exportedAt: Date.now(),
      contacts: contactHandles
        .map((h) => profilesByHandle[h])
        .filter(Boolean)
        .map((c) => ({ h: c.handle, n: c.name, b: c.bio || undefined })),
      chats: threads.map((t) => ({
        id: t.id,
        kind: t.kind,
        title: t.title,
        handle: t.handle,
        members: t.members,
        messages: (messagesByChat[t.id] || []).map((m) => ({
          id: m.id,
          sender: m.sender,
          ts: m.ts,
          payload: m.payload,
        })),
      })),
    };
  }, [me, contactHandles, profilesByHandle, threads, messagesByChat]);

  const vaultStats = useMemo(() => {
    let msgCount = 0;
    for (const arr of Object.values(messagesByChat)) msgCount += arr.length;
    const estJsonBytes = JSON.stringify(messagesByChat).length;
    // Deflate + base64url typically compresses JSON by ~55%
    return {
      chatCount: threads.length,
      messageCount: msgCount,
      estPackedSize: Math.max(64, Math.round(estJsonBytes * 0.55)),
    };
  }, [messagesByChat, threads.length]);

  const mergeImportedVault = useCallback((vault: CompactVaultData): number => {
    let count = 0;
    setMessagesByChat((prev) => {
      const next = { ...prev };
      for (const c of vault.chats) {
        const existing = next[c.id] || [];
        const existingIds = new Set(existing.map((m) => m.id));
        const merged = [...existing];
        for (const m of c.messages) {
          count++;
          if (!existingIds.has(m.id)) {
            merged.push({
              id: m.id,
              chatId: c.id,
              sender: m.sender,
              ts: m.ts,
              payload: m.payload,
            });
          }
        }
        merged.sort((a, b) => a.ts - b.ts);
        next[c.id] = merged;
      }
      return next;
    });
    return count;
  }, []);

  if (!token || !me) {
    return <AuthView onLogin={handleLogin} onRegister={handleRegister} />;
  }

  return (
    <div className="h-screen w-screen overflow-hidden bg-[#08100C] text-white flex">
      <div
        className={`${
          mobileView === 'list' ? 'flex' : 'hidden'
        } md:flex w-full md:w-auto h-full shrink-0`}
      >
        <ChatSidebar
          me={me}
          threads={threads}
          activeChatId={activeChatId}
          searchQuery={searchQuery}
          onlineHandles={onlineHandles}
          onSearchChange={setSearchQuery}
          onSelectChat={handleSelectChat}
          onOpenPlus={() => setShowPlusModal(true)}
          onOpenProfile={() => setShowProfileModal(true)}
          onOpenVault={() => setShowVaultModal(true)}
          onLogout={handleLogout}
        />
      </div>

      <div
        className={`${
          mobileView === 'chat' ? 'flex' : 'hidden'
        } md:flex flex-1 h-full min-w-0`}
      >
        <ChatPane
          meHandle={me.handle}
          activeChat={activeChat}
          messages={activeChatId ? messagesByChat[activeChatId] || [] : []}
          onlineHandles={onlineHandles}
          keyFingerprint={myFingerprint}
          onFetchLinkPreview={handleFetchLinkPreview}
          onSendMessage={handleSendMessage}
          onBackMobile={() => setMobileView('list')}
          onOpenPlus={() => setShowPlusModal(true)}
          onOpenVault={() => setShowVaultModal(true)}
          onOpenAddGroupMember={() => setShowAddMemberModal(true)}
          onOpenLightbox={(src) => setLightboxSrc(src)}
        />
      </div>

      {showPlusModal && (
        <PlusActionModal
          contacts={contactHandles.map((h) => profilesByHandle[h]).filter(Boolean)}
          onClose={() => setShowPlusModal(false)}
          onLookupHandle={async (h) => {
            const res = await lookupUserByHandle(token, h);
            return res.profile;
          }}
          onAddContact={handleAddContact}
          onCreateGroup={handleCreateGroup}
        />
      )}

      {showProfileModal && (
        <ProfileModal
          me={me}
          fingerprint={myFingerprint}
          onClose={() => setShowProfileModal(false)}
          onSave={handleSaveProfile}
        />
      )}

      {showVaultModal && (
        <VaultModal
          chatCount={vaultStats.chatCount}
          messageCount={vaultStats.messageCount}
          packedPreviewSize={vaultStats.estPackedSize}
          onClose={() => setShowVaultModal(false)}
          onExportVaultFile={async (passphrase) => {
            const packed = await packCompactEncryptedVault(buildVaultPayload(), passphrase);
            const cleanHandle = me.handle.replace(/^@/, '');
            return {
              filename: `ezchat-${cleanHandle}.ezc`,
              content: packed,
            };
          }}
          onImportVaultFile={async (content, passphrase) => {
            const unpacked = await unpackCompactEncryptedVault(content, passphrase);
            return mergeImportedVault(unpacked);
          }}
          onGithubSync={async ({ passphrase, githubToken, gistId }) => {
            const packed = await packCompactEncryptedVault(buildVaultPayload(), passphrase);
            const cleanHandle = me.handle.replace(/^@/, '');
            return syncVaultToGithubGistApi(token, {
              githubToken,
              gistId: gistId || undefined,
              filename: `ezchat-${cleanHandle}.ezc`,
              encryptedVault: packed,
            });
          }}
          onGithubPull={async ({ passphrase, githubToken, gistId }) => {
            const pulled = await pullVaultFromGithubGistApi(token, { githubToken, gistId });
            const unpacked = await unpackCompactEncryptedVault(pulled.encryptedVault, passphrase);
            return mergeImportedVault(unpacked);
          }}
        />
      )}

      {showAddMemberModal && activeChat?.kind === 'group' && (
        <AddGroupMemberModal
          group={activeChat.group}
          onClose={() => setShowAddMemberModal(false)}
          onAddMember={handleAddGroupMember}
        />
      )}

      {lightboxSrc && <ImageLightbox src={lightboxSrc} onClose={() => setLightboxSrc(null)} />}
    </div>
  );
}
