import { useState } from 'react';

/** "Srijan Labs" → "SL" (the store's letters when it has no logo). */
export function initials(name: string): string {
  const w = name.trim().split(/\s+/).filter(Boolean);
  return ((w[0]?.[0] ?? '') + (w[1]?.[0] ?? w[0]?.[1] ?? '')).toUpperCase() || 'AG';
}

/**
 * The store's badge: its logo, shown whole whatever its shape, or its letters.
 * A wide logo (a name beside a mark) gets a wider tile, so nothing is cut off; a square or tall one fits in the square.
 */
export default function StoreMark({ logo, name, className }: { logo?: string; name: string; className: string }) {
  const [wide, setWide] = useState(false);
  if (!logo) return <div className={className}>{initials(name)}</div>;
  return (
    <div className={`${className} store-logo${wide ? ' wide' : ''}`}>
      <img
        src={logo}
        alt={name}
        onLoad={(e) => {
          const i = e.currentTarget;
          setWide(i.naturalWidth > i.naturalHeight * 1.3);
        }}
      />
    </div>
  );
}
