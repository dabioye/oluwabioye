'use client';
import { useEffect, useRef, useState } from 'react';
import { CircleCheck, ImagePlus, Loader2, Play, RotateCcw, Upload, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useLightbox } from '@/components/wedding/lightbox';
import { api } from '@/lib/api';
import { cfg } from '@/lib/config';
import { ACCEPT, fileSize, isVideo, share } from '@/lib/memories';
import type { PublicMemory } from '@/lib/types';
import { cn } from '@/lib/utils';

const c = cfg.couple;
const label = 'ui-caps mb-1.5 text-[0.7rem] text-ivory-dim';
const NAME_KEY = 'oluwabioye.sharedBy';

/** The approved photos and videos, loaded once. */
export function useMemories() {
  const [list, setList] = useState<PublicMemory[] | null>(null);
  useEffect(() => {
    api<{ memories: PublicMemory[] }>('/api/memories').then(
      (r) => setList(r.memories),
      () => setList([]),
    );
  }, []);
  return list;
}

/** One photo or video, full size: photos in the zoomable viewer, videos playing with their controls. */
function MemoryFull({ m }: { m: PublicMemory }) {
  if (m.kind === 'photo') {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={m.url} alt={m.caption || `Photo shared by ${m.name}`} />;
  }
  return (
    // The viewer zooms on a tap, so taps on the video stay with the video.
    <div onClick={(e) => e.stopPropagation()} className="grid gap-2">
      <video src={m.url} poster={m.thumb || undefined} controls autoPlay playsInline className="max-h-[78dvh] w-full bg-black" />
      <p className="m-0 text-center font-ui text-[0.8rem] text-ivory-dim">
        {m.caption ? `${m.caption} · ` : ''}
        {m.fromCouple ? `From ${c.bride} & ${c.groom}` : `Shared by ${m.name}`}
      </p>
    </div>
  );
}

/** A grid of photos and videos from the day. Tap one to see it full size. */
export function MemoryGrid({ items }: { items: PublicMemory[] }) {
  const open = useLightbox();
  return (
    <ul className="mt-5 grid list-none grid-cols-2 gap-1.5 p-0 sm:grid-cols-3">
      {items.map((m) => {
        const who = m.fromCouple ? `${c.bride} & ${c.groom}` : m.name;
        const what = `${m.kind === 'video' ? 'Video' : 'Photo'} from ${who}${m.caption ? `: ${m.caption}` : ''}`;
        return (
          <li key={m.id}>
            <button
              type="button"
              className="group relative block aspect-square w-full cursor-zoom-in overflow-hidden bg-navy-2"
              aria-label={`View ${what}`}
              onClick={() => open({ node: <MemoryFull m={m} />, label: what, wide: true })}
            >
              {m.thumb || m.kind === 'photo' ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={m.thumb || m.url}
                  alt=""
                  loading="lazy"
                  className="block size-full object-cover transition-transform duration-500 group-hover:scale-105"
                />
              ) : (
                <span className="grid size-full place-items-center text-gold/60">
                  <Play className="size-10" />
                </span>
              )}
              {m.kind === 'video' && (
                <span className="absolute top-2 right-2 grid size-8 place-items-center rounded-full bg-navy/75 text-gold">
                  <Play className="size-4 fill-current" aria-hidden />
                </span>
              )}
              <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#080e1a]/85 to-transparent px-2 pt-6 pb-1.5 text-left font-ui text-[0.68rem] tracking-[0.06em] text-ivory">
                {m.caption ? <span className="line-clamp-1">{m.caption}</span> : null}
                <span className="text-gold">{m.fromCouple ? `From ${c.bride} & ${c.groom}` : m.name}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

type Pick = { file: File; state: 'ready' | 'sending' | 'done' | 'failed'; progress: number; error?: string };

/**
 * Share photos and videos from the day: name, an optional caption, then the files. Guests' uploads wait for the
 * couple to approve them; when the couple are signed in to the desk, theirs go straight onto the website.
 */
export function ShareMemories({ onShared, asCouple = false }: { onShared?: () => void; asCouple?: boolean }) {
  const [name, setName] = useState(asCouple ? `${c.bride} & ${c.groom}` : '');
  const [caption, setCaption] = useState('');
  const [website, setWebsite] = useState('');
  const [picks, setPicks] = useState<Pick[]>([]);
  const [busy, setBusy] = useState(false);
  const [posted, setPosted] = useState<'pending' | 'approved' | null>(null);
  const input = useRef<HTMLInputElement>(null);

  // The name used last time on this phone, filled in when they pick their files if the box is still empty
  // (the page itself is prerendered without it).
  const remembered = () => {
    if (name || asCouple) return;
    try {
      setName(localStorage.getItem(NAME_KEY) || '');
    } catch {}
  };

  const set = (i: number, p: Partial<Pick>) => setPicks((all) => all.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const waiting = picks.filter((p) => p.state === 'ready' || p.state === 'failed').length;
  const done = picks.filter((p) => p.state === 'done').length;

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !waiting) return;
    try {
      if (!asCouple) localStorage.setItem(NAME_KEY, name.trim());
    } catch {}
    setBusy(true);
    let status: 'pending' | 'approved' | null = null;
    // One at a time, so a slow phone connection gives each file its full speed.
    for (let i = 0; i < picks.length; i++) {
      if (picks[i].state === 'done') continue;
      set(i, { state: 'sending', progress: 0, error: undefined });
      try {
        status = await share(picks[i].file, { name, caption, website }, (p) => set(i, { progress: p }));
        set(i, { state: 'done', progress: 1 });
      } catch (err) {
        set(i, { state: 'failed', error: err instanceof Error ? err.message : 'That one didn’t go. Please try again.' });
      }
    }
    setBusy(false);
    if (status) {
      setPosted(status);
      onShared?.();
    }
  }

  const failed = picks.some((p) => p.state === 'failed');
  if (posted && !failed && !waiting) {
    return (
      <div aria-live="polite" className="mx-auto mt-8 max-w-[480px] rounded-lg border border-ok/50 bg-ok/10 p-5 text-center">
        <CircleCheck className="mx-auto size-8 text-ok" aria-hidden />
        <p className="mt-2 mb-0 font-display text-xl font-medium">Thank you, {name.trim().split(/\s+/)[0]}</p>
        <p className="lede mt-1.5 mb-0">
          {posted === 'approved'
            ? `${done === 1 ? 'It’s' : 'They’re'} on the website now.`
            : `We’ve got ${done === 1 ? 'it' : `all ${done}`}. ${done === 1 ? 'It' : 'They'} will appear here once ${c.bride} or ${c.groom} have seen ${done === 1 ? 'it' : 'them'}.`}
        </p>
        <Button
          type="button"
          variant="ghost"
          className="ui-caps mt-3 h-10 text-[0.72rem] text-gold hover:text-gold"
          onClick={() => {
            setPicks([]);
            setCaption('');
            setPosted(null);
          }}
        >
          <ImagePlus /> Share more
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={send} className="mx-auto mt-8 grid max-w-[480px] gap-4 text-left">
      <div>
        <Label htmlFor="share-name" className={label}>
          Your name
        </Label>
        <Input
          id="share-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={80}
          required
          autoComplete="name"
          disabled={busy}
          className="h-12 bg-navy-2 font-ui text-base"
        />
      </div>
      <div>
        <Label htmlFor="share-caption" className={label}>
          A caption <span className="normal-case">(optional)</span>
        </Label>
        <Input
          id="share-caption"
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          maxLength={200}
          disabled={busy}
          placeholder="The first dance, the cake, the aso ebi crew…"
          className="h-12 bg-navy-2 font-ui text-base"
        />
      </div>
      <input
        type="text"
        name="website"
        value={website}
        onChange={(e) => setWebsite(e.target.value)}
        tabIndex={-1}
        autoComplete="off"
        aria-hidden
        className="hidden"
      />
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        multiple
        aria-label="Choose photos and videos"
        className="sr-only"
        onChange={(e) => {
          const files = Array.from(e.target.files || []);
          remembered();
          setPicks((all) => [...all.filter((p) => p.state !== 'done'), ...files.map((file) => ({ file, state: 'ready' as const, progress: 0 }))]);
          e.target.value = '';
        }}
      />
      <button
        type="button"
        disabled={busy}
        onClick={() => input.current?.click()}
        className="grid cursor-pointer justify-items-center gap-1.5 rounded-lg border border-dashed border-gold/50 bg-navy-2/40 px-4 py-6 text-ivory transition-colors hover:border-gold disabled:opacity-60"
      >
        <ImagePlus className="size-7 text-gold" aria-hidden />
        <span className="font-ui text-[0.95rem]">{picks.length ? 'Add more photos or videos' : 'Choose photos and videos'}</span>
        <span className="font-ui text-[0.75rem] text-ivory-dim">Photos up to 40 MB, videos up to 1 GB</span>
      </button>

      {picks.length > 0 && (
        <ul className="m-0 grid list-none gap-2 p-0" aria-label="Chosen files">
          {picks.map((p, i) => (
            <li key={`${p.file.name}-${i}`} className="grid gap-1.5 rounded border border-hairline-soft bg-navy-2/50 px-3 py-2">
              <div className="flex items-center gap-2 font-ui text-[0.82rem]">
                <span className="min-w-0 flex-1 truncate text-ivory">
                  {isVideo(p.file) ? 'Video' : 'Photo'} · {p.file.name}
                </span>
                <span className="shrink-0 text-ivory-dim tabular-nums">
                  {p.state === 'sending' ? `${Math.round(p.progress * 100)}%` : p.state === 'done' ? 'Sent' : fileSize(p.file.size)}
                </span>
                {p.state === 'done' ? (
                  <CircleCheck className="size-4 shrink-0 text-ok" aria-label="Sent" />
                ) : p.state === 'sending' ? (
                  <Loader2 className="size-4 shrink-0 animate-spin text-gold" aria-hidden />
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setPicks((all) => all.filter((_, j) => j !== i))}
                    className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-full text-ivory-dim hover:text-ivory"
                    aria-label={`Remove ${p.file.name}`}
                  >
                    <X className="size-4" />
                  </button>
                )}
              </div>
              {(p.state === 'sending' || p.state === 'done') && (
                <div className="h-1 overflow-hidden rounded bg-navy" aria-hidden>
                  <div className={cn('h-full bg-gold transition-[width]', p.state === 'done' && 'bg-ok')} style={{ width: `${p.progress * 100}%` }} />
                </div>
              )}
              {p.error && (
                <p role="alert" className="m-0 font-ui text-[0.78rem] text-bad">
                  {p.error}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="flex justify-center">
        <Button type="submit" size="lg" disabled={busy || !waiting} className="ui-caps h-12 rounded-[2px] px-7 text-[0.76rem] tracking-[0.22em]">
          {busy ? <Loader2 className="animate-spin" /> : failed ? <RotateCcw /> : <Upload />}
          {busy ? 'Sending…' : failed ? 'Try again' : waiting > 1 ? `Share ${waiting}` : 'Share'}
        </Button>
      </div>
      {busy && <p className="m-0 text-center font-ui text-[0.78rem] text-ivory-dim">Please keep this page open until every file says Sent.</p>}
    </form>
  );
}
