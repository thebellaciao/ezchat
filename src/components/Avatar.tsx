import { useState } from 'react';
import { getInitials, sanitizeDisplayUrl } from '../utils/validation';

interface AvatarProps {
  src?: string;
  name: string;
  handle?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  online?: boolean;
  isGroup?: boolean;
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  sm: 'w-9 h-9 text-xs',
  md: 'w-10 h-10 text-xs',
  lg: 'w-12 h-12 text-sm',
  xl: 'w-16 h-16 text-lg',
};

export function Avatar({
  src,
  name,
  handle = '',
  size = 'md',
  online,
  isGroup = false,
}: AvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const safeSrc =
    src && (src.startsWith('data:image/svg+xml') || sanitizeDisplayUrl(src)) ? src : null;
  const initials = getInitials(name, handle);

  return (
    <div className={`relative shrink-0 ${SIZE_CLASSES[size]}`}>
      {safeSrc && !imgFailed ? (
        <img
          src={safeSrc}
          alt={name || handle || 'Avatar'}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover rounded-xl border border-emerald-500/25 bg-[#0D1F16]"
        />
      ) : (
        <div
          aria-label={name || handle}
          className={`w-full h-full rounded-xl border flex items-center justify-center font-semibold tracking-tight ${
            isGroup
              ? 'bg-emerald-950 text-emerald-300 border-emerald-500/35'
              : 'bg-[#10281C] text-white border-emerald-500/30'
          }`}
        >
          {initials}
        </div>
      )}

      {online && (
        <span
          title="Online now"
          className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-400 border-2 border-[#0B1711]"
        />
      )}
    </div>
  );
}
