import type { ReactNode } from 'react';
import type { ProviderId } from './api';

/** Shared presentational pieces: icons, model badges, provider colours and formatters. */

export type IconName =
  | 'bolt'
  | 'chart'
  | 'chat'
  | 'check'
  | 'chevron'
  | 'code'
  | 'copy'
  | 'download'
  | 'folder'
  | 'grid'
  | 'more'
  | 'paperclip'
  | 'play'
  | 'plus'
  | 'route'
  | 'send'
  | 'settings'
  | 'sliders'
  | 'sparkles'
  | 'moon'
  | 'sun'
  | 'trash'
  | 'back';

/** The coloured square that marks a model. */
export type Badge = { mark: string; color: string; tint: string };

export const PROVIDER_STYLE: Record<ProviderId, { label: string; color: string; tint: string }> = {
  openrouter: { label: 'OpenRouter', color: '#5b5bd6', tint: '#eeeefc' },
  huggingface: { label: 'Hugging Face', color: '#a86400', tint: '#fff3d6' },
};

export function badgeForId(provider: ProviderId, id: string): Badge {
  const vendor = id.split('/')[0].replace(/^~/, '');
  const style = PROVIDER_STYLE[provider];
  return { mark: vendor.slice(0, 2).toUpperCase(), color: style.color, tint: style.tint };
}

export const formatMs = (ms?: number) => (ms === undefined ? undefined : ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`);

export const formatClock = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** "Now", "5m", "3h", "Yesterday", or a short date. */
export function formatRelative(ts: number, now = Date.now()): string {
  const minutes = Math.floor((now - ts) / 60_000);
  if (minutes < 1) return 'Now';
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  if (hours < 48) return 'Yesterday';
  return new Date(ts).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function formatCost(usd?: number): string | undefined {
  if (usd === undefined) return undefined;
  return usd === 0 ? 'Free' : `$${usd < 0.01 ? usd.toFixed(5) : usd.toFixed(2)}`;
}

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, ReactNode> = {
    bolt: <path d="m13 2-8 11h7l-1 9 8-12h-7l1-8Z" />,
    chart: <><path d="M4 19V9M10 19V5M16 19v-7M22 19H2" /><path d="m3 6 5-3 5 4 7-5" /></>,
    chat: <><path d="M20 15a3 3 0 0 1-3 3H9l-5 3v-6a3 3 0 0 1-1-2V7a3 3 0 0 1 3-3h11a3 3 0 0 1 3 3v8Z" /><path d="M8 9h8M8 13h5" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    chevron: <path d="m8 10 4 4 4-4" />,
    code: <><path d="m8 9-4 3 4 3M16 9l4 3-4 3M14 5l-4 14" /></>,
    copy: <><rect x="8" y="8" width="11" height="11" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></>,
    download: <><path d="M12 3v12m0 0 4-4m-4 4-4-4M5 20h14" /></>,
    folder: <path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />,
    grid: <><rect x="4" y="4" width="6" height="6" rx="1" /><rect x="14" y="4" width="6" height="6" rx="1" /><rect x="4" y="14" width="6" height="6" rx="1" /><rect x="14" y="14" width="6" height="6" rx="1" /></>,
    more: <><circle cx="5" cy="12" r="1" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" /><circle cx="19" cy="12" r="1" fill="currentColor" stroke="none" /></>,
    moon: <path d="M20 15.3A8.5 8.5 0 0 1 8.7 4 8.5 8.5 0 1 0 20 15.3Z" />,
    paperclip: <path d="m20 11.5-8.5 8.4a5 5 0 0 1-7-7L14 3.5a3.5 3.5 0 0 1 5 5L9.5 18a2 2 0 0 1-3-3l8-8" />,
    play: <path d="m9 7 8 5-8 5V7Z" />,
    plus: <path d="M12 5v14M5 12h14" />,
    route: <><circle cx="6" cy="18" r="2" /><circle cx="18" cy="6" r="2" /><path d="M8 18h3a3 3 0 0 0 3-3V9a3 3 0 0 1 3-3h-1M6 16V8" /><circle cx="6" cy="6" r="2" /></>,
    send: <path d="m4 4 17 8-17 8 3-8-3-8Zm3 8h14" />,
    settings: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1A1.7 1.7 0 0 0 9 4.6 1.7 1.7 0 0 0 10 3v-.2h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z" /></>,
    sliders: <><path d="M4 7h10M18 7h2M4 17h3M11 17h9" /><circle cx="16" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></>,
    sparkles: <><path d="m12 3 1.2 3.3L16.5 8l-3.3 1.2L12 12.5l-1.2-3.3L7.5 8l3.3-1.7L12 3ZM18 14l.8 2.2L21 17l-2.2.8L18 20l-.8-2.2L15 17l2.2-.8L18 14ZM5 12l.7 1.8 1.8.7-1.8.7L5 17l-.7-1.8-1.8-.7 1.8-.7L5 12Z" /></>,
    sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
    back: <path d="m15 6-6 6 6 6" />,
    trash: <><path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5" /></>,
  };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}

export function ModelBadge({ model, small = false }: { model: Badge; small?: boolean }) {
  return (
    <span
      className={`model-badge ${small ? 'model-badge--small' : ''}`}
      style={{ background: model.tint, color: model.color }}
    >
      {model.mark}
    </span>
  );
}
