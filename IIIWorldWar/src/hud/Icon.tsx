import type { CSSProperties } from 'react';
import { useGame } from '../store/gameStore';
import { GAME_ICONS, type GameIconName } from './gameIcons';

/** game-icons.net ikonu (CC BY 3.0). `currentColor` ile boyanır. */
export function Icon({ name, className = 'h-5 w-5', title }: { name: GameIconName; className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 512 512" className={`inline-block shrink-0 ${className}`} role={title ? 'img' : 'presentation'}>
      {title && <title>{title}</title>}
      <g dangerouslySetInnerHTML={{ __html: GAME_ICONS[name] }} />
    </svg>
  );
}

/** Ülke bayrağı — birlik sayaçlarıyla aynı atlastan (public/textures/flags.png) CSS sprite. */
export function Flag({ iso2, className = 'h-6', style }: { iso2: string | undefined; className?: string; style?: CSSProperties }) {
  const atlas = useGame((s) => s.flagAtlas);
  const idx = atlas && iso2 ? atlas.flags[iso2.toLowerCase()] : undefined;
  const base = `inline-block aspect-[4/3] shrink-0 border border-black/80 shadow-[0_1px_3px_rgba(0,0,0,0.7),inset_0_0_0_1px_rgba(255,255,255,0.15)] ${className}`;
  if (!atlas || idx === undefined) return <span className={`${base} bg-ink-700`} style={style} />;
  const col = idx % atlas.cols;
  const row = Math.floor(idx / atlas.cols);
  return (
    <span
      className={base}
      style={{
        backgroundImage: 'url(/textures/flags.png)',
        backgroundSize: `${atlas.cols * 100}% ${atlas.rows * 100}%`,
        backgroundPosition: `${(col / (atlas.cols - 1)) * 100}% ${(row / (atlas.rows - 1)) * 100}%`,
        ...style,
      }}
    />
  );
}
