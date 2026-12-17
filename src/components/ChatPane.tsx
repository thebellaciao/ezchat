import {
  ArrowLeft,
  ExternalLink,
  Image as ImageIcon,
  Link2,
  Lock,
  Send,
  ShieldCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import type {
  DecryptedMessage,
  GroupChatInfo,
  LinkPreviewResponse,
  UserProfile,
} from '../types';
import { compressImageFile } from '../utils/image';
import { extractFirstUrl, formatCompactTime, sanitizeDisplayUrl } from '../utils/validation';
import { Avatar } from './Avatar';

interface ChatPaneProps {
  meHandle: string;
  activeChat:
    | { kind: 'dm'; chatId: string; peer: UserProfile }
    | { kind: 'group'; chatId: string; group: GroupChatInfo; members: UserProfile[] }
    | null;
  messages: DecryptedMessage[];
  onlineHandles: Set<string>;
  keyFingerprint: string;
  onFetchLinkPreview: (url: string) => Promise<LinkPreviewResponse | null>;
  onSendMessage: (payload: {
    text: string;
    imageDataUrl?: string;
    linkPreview?: LinkPreviewResponse;
  }) => Promise<void>;
  onBackMobile: () => void;
  onOpenPlus: () => void;
  onOpenVault: () => void;
  onOpenAddGroupMember: () => void;
  onOpenLightbox: (src: string) => void;
}

export function ChatPane({
  meHandle,
  activeChat,
  messages,
  onlineHandles,
  keyFingerprint,
  onFetchLinkPreview,
  onSendMessage,
  onBackMobile,
  onOpenPlus,
  onOpenVault,
  onOpenAddGroupMember,
  onOpenLightbox,
}: ChatPaneProps) {
  const [draft, setDraft] = useState('');
  const [attachedImg, setAttachedImg] = useState<string | null>(null);
  const [linkPreview, setLinkPreview] = useState<LinkPreviewResponse | null>(null);
  const [previewDismissedUrl, setPreviewDismissedUrl] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [sending, setSending] = useState(false);
  const [showKeyInfo, setShowKeyInfo] = useState(false);
  const [sendError, setSendError] = useState('');

  const feedRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setShowKeyInfo(false);
    setSendError('');
  }, [activeChat?.chatId]);

  useEffect(() => {
    if (feedRef.current) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight;
    }
  }, [messages.length, activeChat?.chatId]);

  // Auto-detect first URL in draft and fetch preview
  useEffect(() => {
    const detected = extractFirstUrl(draft);
    if (!detected) {
      setLinkPreview(null);
      setPreviewDismissedUrl(null);
      return;
    }
    if (detected === previewDismissedUrl || linkPreview?.url === detected) {
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoadingPreview(true);
      try {
        const res = await onFetchLinkPreview(detected);
        if (!cancelled && res) {
          setLinkPreview(res);
        }
      } finally {
        if (!cancelled) setLoadingPreview(false);
      }
    }, 350);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [draft, previewDismissedUrl, linkPreview?.url, onFetchLinkPreview]);

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSendError('');
    try {
      const compressed = await compressImageFile(file, 900, 0.72);
      setAttachedImg(compressed);
    } catch {
      setSendError('Could not compress that image');
    }
  };

  const triggerSend = async () => {
    if (!activeChat || sending) return;
    const trimmed = draft.trim();
    if (!trimmed && !attachedImg) return;

    setSending(true);
    setSendError('');
    try {
      let finalPreview = linkPreview || undefined;
      const urlInText = extractFirstUrl(trimmed);
      if (urlInText && !finalPreview && urlInText !== previewDismissedUrl) {
        finalPreview = (await onFetchLinkPreview(urlInText)) || undefined;
      }

      await onSendMessage({
        text: trimmed,
        imageDataUrl: attachedImg || undefined,
        linkPreview: finalPreview,
      });
      setDraft('');
      setAttachedImg(null);
      setLinkPreview(null);
      setPreviewDismissedUrl(null);
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Failed to send encrypted message');
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void triggerSend();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void triggerSend();
    }
  };

  if (!activeChat) {
    return (
      <main className="flex-1 h-full bg-[#08100C] flex flex-col items-center justify-center p-6 text-center">
        <div className="max-w-md w-full rounded-2xl border border-emerald-900/60 bg-[#0D1A13] p-8 shadow-xl">
          <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center mx-auto mb-4">
            <Lock className="w-6 h-6 text-emerald-400" />
          </div>
          <h2 className="text-xl font-bold text-white tracking-tight">Select a chat to start</h2>
          <p className="mt-2 text-sm text-emerald-100/70 leading-relaxed">
            Every message, compressed picture, and link preview is encrypted before it leaves your
            browser. Add anyone by their <span className="font-mono text-white">@handle</span>.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={onOpenPlus}
              className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#07130D] text-xs font-semibold transition-colors cursor-pointer"
            >
              + Add @handle or Group
            </button>
            <button
              type="button"
              onClick={onOpenVault}
              className="px-4 py-2.5 rounded-xl bg-white hover:bg-emerald-50 text-[#0B1912] text-xs font-semibold transition-colors cursor-pointer"
            >
              GitHub Encrypted Vault
            </button>
          </div>
        </div>
      </main>
    );
  }

  const isGroup = activeChat.kind === 'group';
  const title = isGroup ? activeChat.group.name : activeChat.peer.name;
  const dp = isGroup ? activeChat.group.dp : activeChat.peer.dp;
  const subtitle = isGroup
    ? `${activeChat.group.members.length} members · ${activeChat.group.members.join(', ')}`
    : `${activeChat.peer.handle}${activeChat.peer.bio ? ` · ${activeChat.peer.bio}` : ''}`;
  const isPeerOnline = !isGroup && onlineHandles.has(activeChat.peer.handle);

  return (
    <main className="flex-1 h-full flex flex-col bg-[#08100C] min-w-0">
      {/* Chat Header */}
      <header className="px-4 sm:px-6 py-3 bg-[#0B1711] border-b border-emerald-900/50 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBackMobile}
            aria-label="Back to chat list"
            className="md:hidden w-9 h-9 rounded-xl flex items-center justify-center text-white hover:bg-white/10 transition-colors shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>

          <Avatar
            src={dp}
            name={title}
            handle={isGroup ? '' : activeChat.peer.handle}
            size="md"
            online={isPeerOnline}
            isGroup={isGroup}
          />

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm sm:text-base font-bold text-white truncate">{title}</h2>
              {isGroup && <Users className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
            </div>
            <p className="text-xs text-emerald-100/65 truncate">{subtitle}</p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isGroup && (
            <button
              type="button"
              onClick={onOpenAddGroupMember}
              aria-label="Add member to group"
              className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5 text-emerald-400" />
              <span className="hidden sm:inline">Add Member</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowKeyInfo((v) => !v)}
            aria-label="Toggle encryption details"
            className={`px-3 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showKeyInfo
                ? 'bg-emerald-500 text-[#07130D]'
                : 'bg-[#12241B] text-emerald-300 hover:bg-[#173024] border border-emerald-800/60'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>E2EE</span>
          </button>
        </div>
      </header>

      {/* Optional E2EE Fingerprint Verification Bar */}
      {showKeyInfo && (
        <div className="px-4 sm:px-6 py-2.5 bg-[#0F2117] border-b border-emerald-800/50 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-emerald-100/80">
            End-to-end encrypted with P-256 ECDH &amp; AES-256-GCM. Only participants hold decryption
            keys.
          </span>
          <span className="font-mono text-white">Key ID: {keyFingerprint}</span>
        </div>
      )}

      {/* Message Feed */}
      <div
        ref={feedRef}
        data-testid="message-feed"
        className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-3"
      >
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-12">
            <div className="px-4 py-3 rounded-2xl bg-[#0E1E16] border border-emerald-900/50 max-w-sm">
              <p className="text-sm font-semibold text-white">Encrypted channel ready</p>
              <p className="mt-1 text-xs text-emerald-100/65 leading-relaxed">
                Send a message, compressed photo, or paste any link to generate an encrypted preview.
              </p>
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const isMine = msg.sender === meHandle;
            const imgSrc = msg.payload.i ? sanitizeDisplayUrl(msg.payload.i) : null;
            const link = msg.payload.l;
            const safeLinkHref = link?.u ? sanitizeDisplayUrl(link.u) : null;
            const safeLinkPic = link?.p ? sanitizeDisplayUrl(link.p) : null;

            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
              >
                {isGroup && !isMine && (
                  <span className="text-[11px] font-mono text-emerald-300/80 mb-1 ml-1">
                    {msg.sender}
                  </span>
                )}

                <div
                  className={`max-w-[85%] sm:max-w-[70%] rounded-2xl px-4 py-2.5 shadow-sm ${
                    isMine
                      ? 'bg-emerald-600 text-white rounded-br-md'
                      : 'bg-white text-[#0B1912] rounded-bl-md'
                  }`}
                >
                  {msg.decryptError ? (
                    <p className="text-xs italic opacity-75">
                      Encrypted message (created before your key was added)
                    </p>
                  ) : (
                    <>
                      {imgSrc && (
                        <button
                          type="button"
                          onClick={() => onOpenLightbox(imgSrc)}
                          aria-label="View attached image"
                          className="block mb-2 rounded-xl overflow-hidden border border-black/10 cursor-zoom-in"
                        >
                          <img
                            src={imgSrc}
                            alt="Encrypted attachment"
                            referrerPolicy="no-referrer"
                            className="max-h-64 w-auto object-cover"
                          />
                        </button>
                      )}

                      {msg.payload.t && (
                        <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">
                          {msg.payload.t}
                        </p>
                      )}

                      {link && safeLinkHref && (
                        <a
                          href={safeLinkHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`mt-2 block rounded-xl overflow-hidden border transition-colors ${
                            isMine
                              ? 'bg-[#082216] border-emerald-400/30 hover:border-emerald-300/60 text-white'
                              : 'bg-emerald-50/70 border-emerald-900/15 hover:bg-emerald-50 text-[#0B1912]'
                          }`}
                        >
                          {safeLinkPic && (
                            <img
                              src={safeLinkPic}
                              alt={link.t || 'Link preview'}
                              referrerPolicy="no-referrer"
                              className="w-full max-h-36 object-cover border-b border-black/10"
                            />
                          )}
                          <div className="p-2.5">
                            <div className="flex items-center justify-between gap-2 text-[11px] opacity-70 font-mono">
                              <span className="truncate">{link.s || safeLinkHref}</span>
                              <ExternalLink className="w-3 h-3 shrink-0" />
                            </div>
                            <div className="mt-0.5 text-xs font-semibold line-clamp-2">
                              {link.t}
                            </div>
                            {link.d && (
                              <div className="mt-0.5 text-[11px] opacity-75 line-clamp-2">
                                {link.d}
                              </div>
                            )}
                          </div>
                        </a>
                      )}
                    </>
                  )}

                  <div
                    className={`mt-1 text-[10px] font-mono tabular-nums text-right ${
                      isMine ? 'text-emerald-100/80' : 'text-emerald-950/50'
                    }`}
                  >
                    {formatCompactTime(msg.ts)}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Composer */}
      <div className="p-3 sm:p-4 bg-[#0B1711] border-t border-emerald-900/50 shrink-0">
        {sendError && (
          <div role="alert" className="mb-2 px-3 py-1.5 rounded-lg bg-red-950/80 border border-red-700/60 text-xs text-red-200">
            {sendError}
          </div>
        )}

        {/* Pending Attachment / Link Preview Strip */}
        {(attachedImg || linkPreview || loadingPreview) && (
          <div className="mb-2.5 flex flex-wrap items-center gap-2.5">
            {attachedImg && (
              <div className="relative inline-flex items-center gap-2 p-1.5 rounded-xl bg-[#12241B] border border-emerald-800/60">
                <img
                  src={attachedImg}
                  alt="Attachment preview"
                  className="w-12 h-12 rounded-lg object-cover"
                />
                <span className="text-xs text-emerald-100 pr-1">Compressed image</span>
                <button
                  type="button"
                  onClick={() => setAttachedImg(null)}
                  aria-label="Remove attached image"
                  className="w-6 h-6 rounded-lg bg-black/40 hover:bg-black/70 text-white flex items-center justify-center cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {loadingPreview && (
              <div className="px-3 py-2 rounded-xl bg-[#12241B] border border-emerald-800/60 text-xs text-emerald-200 flex items-center gap-2">
                <Link2 className="w-3.5 h-3.5 text-emerald-400" />
                <span>Fetching link preview...</span>
              </div>
            )}

            {linkPreview && !loadingPreview && (
              <div className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-white text-[#0B1912] max-w-md">
                {linkPreview.image && sanitizeDisplayUrl(linkPreview.image) && (
                  <img
                    src={linkPreview.image}
                    alt={linkPreview.title}
                    referrerPolicy="no-referrer"
                    className="w-10 h-10 rounded-lg object-cover shrink-0"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-semibold truncate">{linkPreview.title}</div>
                  <div className="text-[11px] text-emerald-800/70 font-mono truncate">
                    {linkPreview.siteName || linkPreview.url}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewDismissedUrl(linkPreview.url);
                    setLinkPreview(null);
                  }}
                  aria-label="Dismiss link preview"
                  className="w-6 h-6 rounded-lg hover:bg-emerald-950/10 flex items-center justify-center shrink-0 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex items-end gap-2">
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            aria-label="Attach picture"
            title="Attach compressed picture"
            className="w-10 h-10 rounded-xl bg-[#12241B] hover:bg-[#183125] border border-emerald-800/60 text-emerald-300 flex items-center justify-center shrink-0 transition-colors cursor-pointer"
          >
            <ImageIcon className="w-4 h-4" />
          </button>

          <textarea
            rows={1}
            aria-label="Message input"
            placeholder="Write an encrypted message or paste a link..."
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={handleKeyDown}
            className="flex-1 min-h-[40px] max-h-32 px-3.5 py-2.5 rounded-xl bg-white text-[#0B1912] placeholder:text-emerald-950/45 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-emerald-400"
          />

          <button
            type="submit"
            disabled={sending || (!draft.trim() && !attachedImg)}
            aria-label="Send encrypted message"
            className="h-10 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-[#07130D] font-semibold text-xs flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer"
          >
            <Send className="w-4 h-4" />
            <span className="hidden sm:inline">{sending ? 'Sending' : 'Send'}</span>
          </button>
        </form>
      </div>
    </main>
  );
}
