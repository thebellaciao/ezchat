import {
  Archive,
  Check,
  Download,
  Github,
  KeyRound,
  Search,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useState, type ChangeEvent, type FormEvent } from 'react';
import type { GroupChatInfo, UserProfile } from '../types';
import { compressImageFile, generateAvatarSvgDataUrl } from '../utils/image';
import { formatBytes, isValidHandle, normalizeHandle, sanitizeDisplayUrl } from '../utils/validation';
import { Avatar } from './Avatar';

interface PlusActionModalProps {
  contacts: UserProfile[];
  onClose: () => void;
  onLookupHandle: (handle: string) => Promise<UserProfile>;
  onAddContact: (handle: string) => Promise<void>;
  onCreateGroup: (payload: {
    name: string;
    dp: string;
    members: UserProfile[];
  }) => Promise<void>;
}

export function PlusActionModal({
  contacts,
  onClose,
  onLookupHandle,
  onAddContact,
  onCreateGroup,
}: PlusActionModalProps) {
  const [tab, setTab] = useState<'contact' | 'group'>('contact');
  const [handleInput, setHandleInput] = useState('');
  const [foundUser, setFoundUser] = useState<UserProfile | null>(null);
  const [lookupError, setLookupError] = useState('');
  const [busy, setBusy] = useState(false);

  // Group state
  const [groupName, setGroupName] = useState('');
  const [groupDp, setGroupDp] = useState('');
  const [selectedHandles, setSelectedHandles] = useState<Record<string, UserProfile>>({});
  const [extraHandle, setExtraHandle] = useState('');
  const [groupError, setGroupError] = useState('');

  const handleSearchUser = async (e: FormEvent) => {
    e.preventDefault();
    setLookupError('');
    setFoundUser(null);
    if (!isValidHandle(handleInput)) {
      setLookupError('Enter a valid @handle (e.g. @maya)');
      return;
    }
    setBusy(true);
    try {
      const profile = await onLookupHandle(normalizeHandle(handleInput));
      setFoundUser(profile);
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : 'Handle not found');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmAdd = async () => {
    if (!foundUser) return;
    setBusy(true);
    setLookupError('');
    try {
      await onAddContact(foundUser.handle);
      onClose();
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : 'Could not add contact');
    } finally {
      setBusy(false);
    }
  };

  const toggleContactForGroup = (c: UserProfile) => {
    setSelectedHandles((prev) => {
      const next = { ...prev };
      if (next[c.handle]) {
        delete next[c.handle];
      } else {
        next[c.handle] = c;
      }
      return next;
    });
  };

  const addExtraMemberByHandle = async () => {
    setGroupError('');
    if (!isValidHandle(extraHandle)) {
      setGroupError('Enter a valid @handle');
      return;
    }
    setBusy(true);
    try {
      const profile = await onLookupHandle(normalizeHandle(extraHandle));
      setSelectedHandles((prev) => ({ ...prev, [profile.handle]: profile }));
      setExtraHandle('');
    } catch (err) {
      setGroupError(err instanceof Error ? err.message : 'User not found');
    } finally {
      setBusy(false);
    }
  };

  const handleGroupDp = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const compressed = await compressImageFile(f, 256, 0.72);
      setGroupDp(compressed);
    } catch {
      setGroupError('Invalid image file');
    }
  };

  const submitGroup = async (e: FormEvent) => {
    e.preventDefault();
    setGroupError('');
    if (!groupName.trim()) {
      setGroupError('Group name is required');
      return;
    }
    const members = Object.values(selectedHandles);
    if (members.length === 0) {
      setGroupError('Add at least one member @handle to the group');
      return;
    }
    setBusy(true);
    try {
      await onCreateGroup({
        name: groupName.trim(),
        dp: groupDp || generateAvatarSvgDataUrl(groupName.trim(), '#16A34A'),
        members,
      });
      onClose();
    } catch (err) {
      setGroupError(err instanceof Error ? err.message : 'Failed to create group');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Add contact or create group"
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="w-full max-w-md rounded-2xl bg-white text-[#0B1912] shadow-2xl border border-emerald-900/20 overflow-hidden">
        <div className="px-5 py-4 bg-[#0B1711] text-white flex items-center justify-between">
          <div className="flex items-center gap-1 p-1 bg-[#12261C] rounded-xl">
            <button
              type="button"
              onClick={() => setTab('contact')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                tab === 'contact' ? 'bg-emerald-500 text-[#07130D]' : 'text-emerald-100/75 hover:text-white'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Add @handle</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('group')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer ${
                tab === 'group' ? 'bg-emerald-500 text-[#07130D]' : 'text-emerald-100/75 hover:text-white'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>New Group</span>
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5">
          {tab === 'contact' ? (
            <div className="space-y-4">
              <p className="text-xs text-emerald-950/70">
                Type anyone&apos;s unique <span className="font-mono font-semibold">@handle</span> to
                find their profile and start an encrypted chat.
              </p>

              <form onSubmit={handleSearchUser} className="flex gap-2">
                <input
                  type="text"
                  aria-label="Contact @handle"
                  placeholder="@handle"
                  value={handleInput}
                  onChange={(e) => setHandleInput(e.target.value)}
                  className="flex-1 px-3.5 py-2.5 rounded-xl border border-emerald-900/20 bg-emerald-50/40 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2.5 rounded-xl bg-[#0D1A13] hover:bg-[#13291E] text-white text-xs font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span>Find</span>
                </button>
              </form>

              {lookupError && (
                <div role="alert" className="px-3 py-2 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
                  {lookupError}
                </div>
              )}

              {foundUser && (
                <div className="p-3.5 rounded-xl border border-emerald-900/15 bg-emerald-50/50 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar src={foundUser.dp} name={foundUser.name} handle={foundUser.handle} size="md" />
                    <div className="min-w-0">
                      <div className="text-sm font-bold truncate">{foundUser.name}</div>
                      <div className="text-xs font-mono text-emerald-700 truncate">{foundUser.handle}</div>
                      {foundUser.bio && (
                        <div className="text-xs text-emerald-950/70 truncate mt-0.5">{foundUser.bio}</div>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleConfirmAdd}
                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shrink-0 cursor-pointer"
                  >
                    Add &amp; Chat
                  </button>
                </div>
              )}
            </div>
          ) : (
            <form onSubmit={submitGroup} className="space-y-4">
              <div className="flex items-center gap-3">
                <label className="w-12 h-12 rounded-xl border border-dashed border-emerald-700/40 bg-emerald-50/60 flex items-center justify-center cursor-pointer shrink-0 overflow-hidden">
                  {groupDp ? (
                    <img src={groupDp} alt="Group DP" className="w-full h-full object-cover" />
                  ) : (
                    <Upload className="w-4 h-4 text-emerald-700" />
                  )}
                  <input type="file" accept="image/*" onChange={handleGroupDp} className="hidden" />
                </label>
                <div className="flex-1">
                  <label htmlFor="new-group-name" className="block text-xs font-semibold mb-1">
                    Group Name
                  </label>
                  <input
                    id="new-group-name"
                    type="text"
                    placeholder="e.g. Weekend Builders"
                    maxLength={48}
                    value={groupName}
                    onChange={(e) => setGroupName(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-emerald-900/20 bg-emerald-50/30 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    required
                  />
                </div>
              </div>

              <div>
                <div className="text-xs font-semibold mb-1.5">Add members by @handle</div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    aria-label="Member @handle"
                    placeholder="@handle"
                    value={extraHandle}
                    onChange={(e) => setExtraHandle(e.target.value)}
                    className="flex-1 px-3 py-2 rounded-xl border border-emerald-900/20 bg-emerald-50/30 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={addExtraMemberByHandle}
                    className="px-3 py-2 rounded-xl bg-emerald-950/10 hover:bg-emerald-950/15 text-xs font-semibold cursor-pointer"
                  >
                    Include
                  </button>
                </div>
              </div>

              {contacts.length > 0 && (
                <div>
                  <div className="text-xs font-semibold mb-1.5">Or pick from contacts</div>
                  <div className="max-h-36 overflow-y-auto space-y-1 border border-emerald-950/10 rounded-xl p-1.5">
                    {contacts.map((c) => {
                      const picked = Boolean(selectedHandles[c.handle]);
                      return (
                        <button
                          key={c.handle}
                          type="button"
                          onClick={() => toggleContactForGroup(c)}
                          className={`w-full px-2.5 py-2 rounded-lg flex items-center justify-between text-left text-xs transition-colors cursor-pointer ${
                            picked ? 'bg-emerald-600 text-white' : 'hover:bg-emerald-50'
                          }`}
                        >
                          <span className="font-medium truncate">
                            {c.name}{' '}
                            <span className={`font-mono ${picked ? 'text-emerald-100' : 'text-emerald-700'}`}>
                              {c.handle}
                            </span>
                          </span>
                          {picked && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {Object.keys(selectedHandles).length > 0 && (
                <div className="text-xs text-emerald-800 font-mono">
                  Selected: {Object.keys(selectedHandles).join(', ')}
                </div>
              )}

              {groupError && (
                <div role="alert" className="px-3 py-2 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
                  {groupError}
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
              >
                {busy ? 'Creating encrypted group...' : 'Create Encrypted Group'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

interface ProfileModalProps {
  me: UserProfile;
  fingerprint: string;
  onClose: () => void;
  onSave: (payload: { name: string; bio: string; dp?: string }) => Promise<void>;
}

export function ProfileModal({ me, fingerprint, onClose, onSave }: ProfileModalProps) {
  const [name, setName] = useState(me.name);
  const [bio, setBio] = useState(me.bio);
  const [dp, setDp] = useState(me.dp);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const compressed = await compressImageFile(f, 256, 0.72);
      setDp(compressed);
    } catch {
      setError('Invalid image file');
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (!name.trim()) {
      setError('Display name is required');
      return;
    }
    setBusy(true);
    try {
      await onSave({ name: name.trim(), bio: bio.trim(), dp });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save profile');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Edit Profile"
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="w-full max-w-md rounded-2xl bg-white text-[#0B1912] shadow-2xl overflow-hidden">
        <div className="px-5 py-4 bg-[#0B1711] text-white flex items-center justify-between">
          <h3 className="text-sm font-bold">Your EZ Chat Profile</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close profile modal"
            className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="flex items-center gap-4">
            <Avatar src={dp} name={name} handle={me.handle} size="xl" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-mono font-bold text-emerald-700">{me.handle}</div>
              <p className="text-xs text-emerald-950/65 mt-0.5">
                Share this handle so others can add you via the + button.
              </p>
              <label className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-xs font-semibold text-emerald-900 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>Change DP</span>
                <input type="file" accept="image/*" onChange={handleFile} className="hidden" />
              </label>
            </div>
          </div>

          <div>
            <label htmlFor="profile-name" className="block text-xs font-semibold mb-1">
              Name
            </label>
            <input
              id="profile-name"
              type="text"
              maxLength={48}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl border border-emerald-900/20 bg-emerald-50/30 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
              required
            />
          </div>

          <div>
            <label htmlFor="profile-bio" className="block text-xs font-semibold mb-1">
              Description
            </label>
            <textarea
              id="profile-bio"
              rows={2}
              maxLength={160}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Write a short description..."
              className="w-full px-3.5 py-2 rounded-xl border border-emerald-900/20 bg-emerald-50/30 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>

          <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-900/10 flex items-center gap-2.5 text-xs">
            <KeyRound className="w-4 h-4 text-emerald-700 shrink-0" />
            <div className="min-w-0">
              <div className="font-semibold text-emerald-950">E2EE Key Fingerprint</div>
              <div className="font-mono text-emerald-800 truncate">{fingerprint}</div>
            </div>
          </div>

          {error && (
            <div role="alert" className="px-3 py-2 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl text-xs font-semibold text-emerald-950/70 hover:bg-emerald-950/5 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
            >
              {busy ? 'Saving...' : 'Save Profile'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface VaultModalProps {
  messageCount: number;
  chatCount: number;
  packedPreviewSize: number;
  onClose: () => void;
  onExportVaultFile: (passphrase: string) => Promise<{ filename: string; content: string }>;
  onImportVaultFile: (content: string, passphrase: string) => Promise<number>;
  onGithubSync: (payload: {
    passphrase: string;
    githubToken: string;
    gistId: string;
  }) => Promise<{ gistId: string; htmlUrl: string; bytes: number }>;
  onGithubPull: (payload: {
    passphrase: string;
    githubToken: string;
    gistId: string;
  }) => Promise<number>;
}

export function VaultModal({
  messageCount,
  chatCount,
  packedPreviewSize,
  onClose,
  onExportVaultFile,
  onImportVaultFile,
  onGithubSync,
  onGithubPull,
}: VaultModalProps) {
  const [passphrase, setPassphrase] = useState('');
  const [githubToken, setGithubToken] = useState('');
  const [gistId, setGistId] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleDownload = async () => {
    setError('');
    setStatus('');
    if (passphrase.length < 4) {
      setError('Enter your vault encryption passphrase (min 4 characters)');
      return;
    }
    setBusy(true);
    try {
      const { filename, content } = await onExportVaultFile(passphrase);
      const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setStatus(`Saved compact ${filename} (${formatBytes(content.length)})`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed');
    } finally {
      setBusy(false);
    }
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setStatus('');
    if (passphrase.length < 4) {
      setError('Enter the vault passphrase first before importing');
      return;
    }
    setBusy(true);
    try {
      const text = await file.text();
      const count = await onImportVaultFile(text, passphrase);
      setStatus(`Decrypted & loaded ${count} archived messages from ${file.name}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not decrypt vault file');
    } finally {
      setBusy(false);
    }
  };

  const handlePushGithub = async () => {
    setError('');
    setStatus('');
    if (passphrase.length < 4) {
      setError('Enter a vault passphrase (min 4 characters)');
      return;
    }
    if (!githubToken.trim()) {
      setError('Enter a GitHub Personal Access Token (gist scope)');
      return;
    }
    setBusy(true);
    try {
      const res = await onGithubSync({
        passphrase,
        githubToken: githubToken.trim(),
        gistId: gistId.trim(),
      });
      setGistId(res.gistId);
      setStatus(`Synced ${formatBytes(res.bytes)} encrypted vault to GitHub Gist (${res.gistId})`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'GitHub sync failed');
    } finally {
      setBusy(false);
    }
  };

  const handlePullGithub = async () => {
    setError('');
    setStatus('');
    if (passphrase.length < 4) {
      setError('Enter the vault passphrase');
      return;
    }
    if (!githubToken.trim() || !gistId.trim()) {
      setError('Enter both GitHub token and Gist ID to restore');
      return;
    }
    setBusy(true);
    try {
      const count = await onGithubPull({
        passphrase,
        githubToken: githubToken.trim(),
        gistId: gistId.trim(),
      });
      setStatus(`Restored ${count} encrypted messages from GitHub Gist`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'GitHub restore failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Encrypted GitHub Vault"
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="w-full max-w-lg rounded-2xl bg-white text-[#0B1912] shadow-2xl overflow-hidden">
        <div className="px-5 py-4 bg-[#0B1711] text-white flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Archive className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-bold">Compact Encrypted GitHub Vault (.ezc)</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close vault modal"
            className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="grid grid-cols-3 gap-2.5 p-3 rounded-xl bg-emerald-50/70 border border-emerald-900/10 text-center">
            <div>
              <div className="text-base font-bold font-mono tabular-nums">{chatCount}</div>
              <div className="text-[11px] text-emerald-950/65">Chats</div>
            </div>
            <div>
              <div className="text-base font-bold font-mono tabular-nums">{messageCount}</div>
              <div className="text-[11px] text-emerald-950/65">Messages</div>
            </div>
            <div>
              <div className="text-base font-bold font-mono tabular-nums">
                {formatBytes(packedPreviewSize)}
              </div>
              <div className="text-[11px] text-emerald-950/65">Est. EZC1 size</div>
            </div>
          </div>

          <p className="text-xs text-emerald-950/75 leading-relaxed">
            Chats are deflate-compressed and encrypted with AES-256-GCM into a single compact{' '}
            <span className="font-mono font-semibold">EZC1</span> GitHub-ready file.
          </p>

          <div>
            <label htmlFor="vault-pass" className="block text-xs font-semibold mb-1">
              Vault Encryption Passphrase
            </label>
            <input
              id="vault-pass"
              type="password"
              placeholder="Your password or dedicated backup passphrase"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              className="w-full px-3.5 py-2 rounded-xl border border-emerald-900/20 bg-emerald-50/30 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={handleDownload}
              className="py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Download .ezc File</span>
            </button>

            <label className="py-2.5 px-3 rounded-xl bg-[#0D1A13] hover:bg-[#14291E] text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer">
              <Upload className="w-4 h-4" />
              <span>Import .ezc File</span>
              <input type="file" accept=".ezc,.txt" onChange={handleImportFile} className="hidden" />
            </label>
          </div>

          <div className="pt-3 border-t border-emerald-950/10 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold">
              <Github className="w-4 h-4" />
              <span>Direct GitHub Gist Encrypted Sync (Optional)</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="password"
                aria-label="GitHub Token"
                placeholder="GitHub PAT (gist scope)"
                value={githubToken}
                onChange={(e) => setGithubToken(e.target.value)}
                className="px-3 py-2 rounded-xl border border-emerald-900/20 bg-emerald-50/30 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
              <input
                type="text"
                aria-label="GitHub Gist ID"
                placeholder="Gist ID (blank creates new)"
                value={gistId}
                onChange={(e) => setGistId(e.target.value)}
                className="px-3 py-2 rounded-xl border border-emerald-900/20 bg-emerald-50/30 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={handlePushGithub}
                className="flex-1 py-2 rounded-xl border border-emerald-700/30 hover:bg-emerald-50 text-xs font-semibold cursor-pointer"
              >
                Push Encrypted Gist
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handlePullGithub}
                className="flex-1 py-2 rounded-xl border border-emerald-700/30 hover:bg-emerald-50 text-xs font-semibold cursor-pointer"
              >
                Pull &amp; Decrypt Gist
              </button>
            </div>
          </div>

          {status && (
            <div className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-medium">
              {status}
            </div>
          )}
          {error && (
            <div role="alert" className="px-3 py-2 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
              {error}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

interface AddGroupMemberModalProps {
  group: GroupChatInfo;
  onClose: () => void;
  onAddMember: (handle: string) => Promise<void>;
}

export function AddGroupMemberModal({ group, onClose, onAddMember }: AddGroupMemberModalProps) {
  const [handleInput, setHandleInput] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (!isValidHandle(handleInput)) {
      setError('Enter a valid @handle');
      return;
    }
    setBusy(true);
    try {
      await onAddMember(normalizeHandle(handleInput));
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add member');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Add Group Member"
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="w-full max-w-sm rounded-2xl bg-white text-[#0B1912] shadow-2xl overflow-hidden">
        <div className="px-5 py-4 bg-[#0B1711] text-white flex items-center justify-between">
          <h3 className="text-sm font-bold truncate">Add member to {group.name}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <p className="text-xs text-emerald-950/70">
            The group encryption key will be wrapped directly for this member&apos;s public key.
          </p>
          <input
            type="text"
            aria-label="New member @handle"
            placeholder="@handle"
            value={handleInput}
            onChange={(e) => setHandleInput(e.target.value)}
            className="w-full px-3.5 py-2.5 rounded-xl border border-emerald-900/20 bg-emerald-50/30 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-600"
            required
          />
          {error && (
            <div role="alert" className="px-3 py-2 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
              {error}
            </div>
          )}
          <button
            type="submit"
            disabled={busy}
            className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
          >
            {busy ? 'Wrapping key & adding...' : 'Add to Group'}
          </button>
        </form>
      </div>
    </div>
  );
}

export function ImageLightbox({ src, onClose }: { src: string; onClose: () => void }) {
  const safe = sanitizeDisplayUrl(src);
  if (!safe) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Image preview"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Close image preview"
        className="absolute top-4 right-4 w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
      >
        <X className="w-5 h-5" />
      </button>
      <img
        src={safe}
        alt="Full attachment"
        referrerPolicy="no-referrer"
        onClick={(e) => e.stopPropagation()}
        className="max-w-full max-h-[88vh] rounded-2xl object-contain shadow-2xl"
      />
    </div>
  );
}
