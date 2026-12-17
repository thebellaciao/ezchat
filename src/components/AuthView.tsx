import { Lock, ShieldCheck, Upload, UserPlus, LogIn } from 'lucide-react';
import { useState, type ChangeEvent, type FormEvent } from 'react';
import { compressImageFile, generateAvatarSvgDataUrl } from '../utils/image';
import { isValidHandle, normalizeHandle } from '../utils/validation';

interface AuthViewProps {
  onLogin: (handle: string, password: string) => Promise<void>;
  onRegister: (payload: {
    handle: string;
    password: string;
    name: string;
    bio: string;
    dp: string;
  }) => Promise<void>;
}

export function AuthView({ onLogin, onRegister }: AuthViewProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [handle, setHandle] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [bio, setBio] = useState('');
  const [dp, setDp] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleDpFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFile(file, 256, 0.72);
      setDp(compressed);
    } catch {
      setError('Could not process that image file');
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (!isValidHandle(handle)) {
      setError('Handle must be 2–24 letters, numbers, or underscores (e.g. @alex)');
      return;
    }
    if (password.length < 4) {
      setError('Password must be at least 4 characters');
      return;
    }

    setBusy(true);
    try {
      const cleanHandle = normalizeHandle(handle);
      if (mode === 'login') {
        await onLogin(cleanHandle, password);
      } else {
        const displayName = name.trim() || cleanHandle.slice(1);
        await onRegister({
          handle: cleanHandle,
          password,
          name: displayName,
          bio: bio.trim(),
          dp: dp || generateAvatarSvgDataUrl(displayName),
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setBusy(false);
    }
  };

  const runDemoLogin = async (demoHandle: string) => {
    setError('');
    setBusy(true);
    try {
      await onLogin(demoHandle, 'ezchat-demo');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Demo login failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-[#08100C] text-white flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 rounded-2xl overflow-hidden border border-emerald-900/60 bg-[#0D1A13] shadow-2xl">
        {/* Left brand & value panel (Dark forest green) */}
        <div className="lg:col-span-5 p-7 sm:p-9 flex flex-col justify-between bg-gradient-to-br from-[#0E2419] via-[#0A1811] to-[#08120D] border-b lg:border-b-0 lg:border-r border-emerald-900/50">
          <div>
            <div className="flex items-center gap-3 mb-7">
              <div className="w-10 h-10 rounded-xl bg-emerald-500 flex items-center justify-center shadow-sm">
                <Lock className="w-5 h-5 text-white" />
              </div>
              <span className="text-xl font-bold tracking-tight text-white">EZ Chat</span>
            </div>

            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white leading-tight text-balance">
              Private messaging, compact by design.
            </h1>
            <p className="mt-3 text-sm text-emerald-100/75 leading-relaxed">
              Create your unique <span className="font-mono text-white">@handle</span> with one
              password. Connect with anyone simply by entering their handle, share compressed photos,
              link previews, and encrypted group threads.
            </p>
          </div>

          <div className="mt-8 space-y-3 pt-6 border-t border-emerald-900/50 text-xs text-emerald-100/80">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>End-to-end encrypted with P-256 ECDH &amp; AES-256-GCM</span>
            </div>
            <div className="flex items-center gap-2.5">
              <UserPlus className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Add contacts or build groups instantly via @handle</span>
            </div>
            <div className="flex items-center gap-2.5">
              <Lock className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>Export compact deflated EZC1 vaults for GitHub backup</span>
            </div>
          </div>
        </div>

        {/* Right crisp white form card */}
        <div className="lg:col-span-7 bg-white text-[#0B1912] p-7 sm:p-9 flex flex-col justify-center">
          <div className="flex items-center gap-1 p-1 bg-emerald-50 rounded-xl border border-emerald-100 mb-6">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError('');
              }}
              className={`flex-1 py-2 px-3 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap ${
                mode === 'login'
                  ? 'bg-[#0D1A13] text-white shadow-sm'
                  : 'text-emerald-900/70 hover:text-[#0B1912]'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setError('');
              }}
              className={`flex-1 py-2 px-3 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap ${
                mode === 'register'
                  ? 'bg-[#0D1A13] text-white shadow-sm'
                  : 'text-emerald-900/70 hover:text-[#0B1912]'
              }`}
            >
              Create Account
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="auth-handle" className="block text-xs font-semibold text-emerald-950 mb-1.5">
                Unique @handle
              </label>
              <input
                id="auth-handle"
                type="text"
                autoComplete="username"
                placeholder="@yourhandle"
                value={handle}
                onChange={(e) => setHandle(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-emerald-900/20 bg-emerald-50/30 text-sm font-mono text-[#0B1912] placeholder:text-emerald-900/40 focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-transparent"
                required
              />
            </div>

            <div>
              <label htmlFor="auth-password" className="block text-xs font-semibold text-emerald-950 mb-1.5">
                Password
              </label>
              <input
                id="auth-password"
                type="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                placeholder="Enter your password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-emerald-900/20 bg-emerald-50/30 text-sm text-[#0B1912] placeholder:text-emerald-900/40 focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-transparent"
                required
              />
            </div>

            {mode === 'register' && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="auth-name" className="block text-xs font-semibold text-emerald-950 mb-1.5">
                      Display Name
                    </label>
                    <input
                      id="auth-name"
                      type="text"
                      placeholder="Your name"
                      maxLength={48}
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-emerald-900/20 bg-emerald-50/30 text-sm text-[#0B1912] placeholder:text-emerald-900/40 focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-transparent"
                    />
                  </div>
                  <div>
                    <span className="block text-xs font-semibold text-emerald-950 mb-1.5">
                      Display Picture (DP)
                    </span>
                    <label className="flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl border border-dashed border-emerald-700/35 bg-emerald-50/40 hover:bg-emerald-50 text-xs font-medium text-emerald-900 cursor-pointer transition-colors">
                      <Upload className="w-4 h-4 text-emerald-700" />
                      <span>{dp ? 'Photo ready' : 'Upload photo'}</span>
                      <input type="file" accept="image/*" onChange={handleDpFile} className="hidden" />
                    </label>
                  </div>
                </div>

                <div>
                  <label htmlFor="auth-bio" className="block text-xs font-semibold text-emerald-950 mb-1.5">
                    Description
                  </label>
                  <input
                    id="auth-bio"
                    type="text"
                    placeholder="Short bio visible to people who add your @handle"
                    maxLength={160}
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-emerald-900/20 bg-emerald-50/30 text-sm text-[#0B1912] placeholder:text-emerald-900/40 focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-transparent"
                  />
                </div>
              </>
            )}

            {error && (
              <div role="alert" className="px-3.5 py-2.5 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {mode === 'login' ? (
                <>
                  <LogIn className="w-4 h-4" />
                  <span>{busy ? 'Unlocking keys...' : 'Sign In & Unlock'}</span>
                </>
              ) : (
                <>
                  <UserPlus className="w-4 h-4" />
                  <span>{busy ? 'Generating keys...' : 'Create Encrypted Account'}</span>
                </>
              )}
            </button>
          </form>

          <div className="mt-6 pt-5 border-t border-emerald-950/10 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-emerald-950/60">Quick demo accounts:</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => runDemoLogin('@alex')}
                className="px-3 py-1.5 rounded-lg bg-emerald-950/5 hover:bg-emerald-950/10 text-xs font-mono font-medium text-emerald-950 transition-colors cursor-pointer"
              >
                Try @alex
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => runDemoLogin('@maya')}
                className="px-3 py-1.5 rounded-lg bg-emerald-950/5 hover:bg-emerald-950/10 text-xs font-mono font-medium text-emerald-950 transition-colors cursor-pointer"
              >
                Try @maya
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
