import { Archive, LogOut, Plus, Search, Settings, Users } from 'lucide-react';
import type { ChatThreadSummary, UserProfile } from '../types';
import { formatCompactTime } from '../utils/validation';
import { Avatar } from './Avatar';

interface ChatSidebarProps {
  me: UserProfile;
  threads: ChatThreadSummary[];
  activeChatId: string | null;
  searchQuery: string;
  onlineHandles: Set<string>;
  onSearchChange: (val: string) => void;
  onSelectChat: (chatId: string) => void;
  onOpenPlus: () => void;
  onOpenProfile: () => void;
  onOpenVault: () => void;
  onLogout: () => void;
}

export function ChatSidebar({
  me,
  threads,
  activeChatId,
  searchQuery,
  onlineHandles,
  onSearchChange,
  onSelectChat,
  onOpenPlus,
  onOpenProfile,
  onOpenVault,
  onLogout,
}: ChatSidebarProps) {
  const filtered = threads.filter((t) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.trim().toLowerCase();
    return (
      t.title.toLowerCase().includes(q) ||
      (t.handle && t.handle.toLowerCase().includes(q)) ||
      t.lastPreview.toLowerCase().includes(q)
    );
  });

  return (
    <aside className="w-full md:w-[330px] lg:w-[350px] shrink-0 h-full flex flex-col bg-[#0B1711] border-r border-emerald-900/50">
      {/* Compact Brand & Account Top Strip */}
      <div className="px-4 py-3.5 border-b border-emerald-900/50 flex items-center justify-between gap-2 bg-[#09140E]">
        <button
          type="button"
          onClick={onOpenProfile}
          className="flex items-center gap-2.5 min-w-0 text-left group cursor-pointer rounded-xl p-1 -ml-1 hover:bg-white/5 transition-colors"
          title="Edit profile"
        >
          <Avatar src={me.dp} name={me.name} handle={me.handle} size="sm" online />
          <div className="min-w-0">
            <div className="text-sm font-semibold text-white truncate leading-tight">
              {me.name}
            </div>
            <div className="text-xs font-mono text-emerald-400 truncate">{me.handle}</div>
          </div>
        </button>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onOpenVault}
            aria-label="Encrypted GitHub Vault"
            title="Encrypted GitHub Vault (.ezc)"
            className="w-9 h-9 rounded-xl flex items-center justify-center text-emerald-200/80 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <Archive className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onOpenProfile}
            aria-label="Edit Profile"
            title="Profile Settings"
            className="w-9 h-9 rounded-xl flex items-center justify-center text-emerald-200/80 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <Settings className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onLogout}
            aria-label="Sign out"
            title="Sign out"
            className="w-9 h-9 rounded-xl flex items-center justify-center text-emerald-200/80 hover:text-red-300 hover:bg-white/10 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Search + Prominent '+' Add Contact / Group Button */}
      <div className="p-3 border-b border-emerald-900/40 flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-emerald-400/70 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            aria-label="Search chats"
            placeholder="Search @handles or chats"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#112219] border border-emerald-900/60 text-xs text-white placeholder:text-emerald-200/40 focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
        </div>
        <button
          type="button"
          onClick={onOpenPlus}
          aria-label="Add contact or create group"
          title="Add @handle or New Group"
          className="h-9 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#07130D] font-semibold text-xs flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4 stroke-[2.5]" />
          <span>Add</span>
        </button>
      </div>

      {/* Chat List */}
      <div className="flex-1 overflow-y-auto px-2 py-2 space-y-1" data-testid="chat-thread-list">
        {filtered.length === 0 ? (
          <div className="px-4 py-10 text-center">
            <p className="text-sm font-medium text-white/85">No chats yet</p>
            <p className="mt-1 text-xs text-emerald-200/60 leading-relaxed">
              Click the <span className="text-emerald-400 font-semibold">+ Add</span> button above
              and type a friend&apos;s <span className="font-mono">@handle</span> to start messaging.
            </p>
          </div>
        ) : (
          filtered.map((thread) => {
            const isActive = thread.id === activeChatId;
            const isOnline =
              thread.kind === 'dm' && thread.handle ? onlineHandles.has(thread.handle) : false;
            return (
              <button
                key={thread.id}
                type="button"
                onClick={() => onSelectChat(thread.id)}
                className={`w-full px-3 py-2.5 rounded-xl flex items-center gap-3 text-left transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-white text-[#0B1912] shadow-sm'
                    : 'text-white hover:bg-[#12251B]'
                }`}
              >
                <Avatar
                  src={thread.dp}
                  name={thread.title}
                  handle={thread.handle}
                  size="md"
                  online={isOnline}
                  isGroup={thread.kind === 'group'}
                />

                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold truncate flex items-center gap-1.5">
                      {thread.kind === 'group' && (
                        <Users
                          className={`w-3.5 h-3.5 shrink-0 ${
                            isActive ? 'text-emerald-700' : 'text-emerald-400'
                          }`}
                        />
                      )}
                      <span className="truncate">{thread.title}</span>
                    </span>
                    <span
                      className={`text-[11px] font-mono tabular-nums shrink-0 ${
                        isActive ? 'text-emerald-800/70' : 'text-emerald-200/50'
                      }`}
                    >
                      {formatCompactTime(thread.lastTs)}
                    </span>
                  </div>

                  <div className="mt-0.5 flex items-center justify-between gap-2">
                    <span
                      className={`text-xs truncate ${
                        isActive ? 'text-emerald-950/75' : 'text-emerald-100/65'
                      }`}
                    >
                      {thread.lastPreview || thread.subtitle}
                    </span>
                    {thread.unread > 0 && !isActive && (
                      <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-emerald-500 text-[#07130D] text-[10px] font-bold font-mono tabular-nums flex items-center justify-center shrink-0">
                        {thread.unread}
                      </span>
                    )}
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>

      {/* Compact Footer */}
      <div className="px-4 py-2.5 border-t border-emerald-900/50 bg-[#09140E] flex items-center justify-between text-[11px] text-emerald-200/55">
        <span className="font-semibold text-white/80">EZ Chat</span>
        <span className="font-mono">E2EE · Compact</span>
      </div>
    </aside>
  );
}
