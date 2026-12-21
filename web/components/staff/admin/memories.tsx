'use client';
import { useCallback, useEffect, useState } from 'react';
import { Check, EyeOff, ImagePlus, Loader2, Play, SquareArrowOutUpRight, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { ShareMemories } from '@/components/public/memories';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { api, ApiError } from '@/lib/api';
import { ago } from '@/lib/format';
import { fileSize } from '@/lib/memories';
import type { Memory } from '@/lib/types';
import { cn } from '@/lib/utils';
import { StaffHeader, StaffPage } from '../staff-shell';

type Tab = Memory['status'];
const TABS: { key: Tab; label: string }[] = [
  { key: 'pending', label: 'Waiting' },
  { key: 'approved', label: 'On the website' },
  { key: 'hidden', label: 'Hidden' },
];
const PILL: Record<Tab, string> = {
  pending: 'border-warn/60 text-warn',
  approved: 'border-ok/60 bg-ok/10 text-ok',
  hidden: 'border-ivory-dim/40 text-ivory-dim',
};

/** Photos and videos shared on the website: approve them to show them there, hide them, or delete them. */
export function MemoriesDesk() {
  const [items, setItems] = useState<Memory[] | null>(null);
  const [tab, setTab] = useState<Tab>('pending');
  const [busy, setBusy] = useState<string | null>(null);
  const [armed, setArmed] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const load = useCallback(
    () =>
      api<{ memories: Memory[] }>('/api/admin/memories').then(
        (d) => setItems(d.memories),
        (e) => (e instanceof ApiError && e.status === 401 ? location.reload() : toast.error('Couldn’t load the photos and videos')),
      ),
    [],
  );
  useEffect(() => {
    load();
    const i = setInterval(() => !document.hidden && load(), 30_000);
    return () => clearInterval(i);
  }, [load]);

  async function act(m: Memory, action: Tab | 'delete') {
    setBusy(m.id + action);
    try {
      if (action === 'delete') await api(`/api/admin/memories/${encodeURIComponent(m.id)}`, { method: 'DELETE' });
      else await api(`/api/admin/memories/${encodeURIComponent(m.id)}`, { method: 'PATCH', body: { status: action } });
      toast.success(
        action === 'approved' ? 'On the website' : action === 'hidden' ? 'Hidden from the website' : action === 'delete' ? 'Deleted' : 'Moved back to waiting',
      );
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Couldn’t save that');
    } finally {
      setBusy(null);
      setArmed(null);
    }
  }

  const count = (t: Tab) => items?.filter((m) => m.status === t).length ?? 0;
  const list = items?.filter((m) => m.status === tab) ?? [];
  const pending = count('pending');
  const what = (m: Memory) => (m.kind === 'video' ? 'video' : 'photo');

  return (
    <StaffPage>
      <StaffHeader
        title="Photos & videos"
        subtitle={pending ? `${pending} waiting for approval` : 'Shared from the website'}
        links={[
          { href: '/admin', label: 'Invitation desk' },
          { href: '/admin/wishes', label: 'Wishes' },
          { href: '/admin/site', label: 'Edit website' },
          { href: '/memories', label: 'View on website', external: true },
        ]}
        signOutTo="/admin"
      />
      <p className="mt-4 mb-0 max-w-[60em] text-[0.88rem] text-ivory-dim">
        Guests share these on the website’s Photos &amp; videos page. Theirs only show after you approve them. Yours go up straight away, marked “From Sarah
        &amp; Damilare”. Changes appear on the website within about a minute.
      </p>

      <div className="mt-4">
        {adding ? (
          <Card className="border-gold/40 bg-navy-2/60 py-4">
            <CardContent className="px-4">
              <ShareMemories onShared={load} asCouple />
              <div className="mt-2 flex justify-center">
                <Button variant="ghost" size="sm" className="text-ivory-dim" onClick={() => setAdding(false)}>
                  Close
                </Button>
              </div>
            </CardContent>
          </Card>
        ) : (
          <Button onClick={() => setAdding(true)}>
            <ImagePlus /> Add your own
          </Button>
        )}
      </div>

      <div role="tablist" aria-label="Photos and videos" className="mt-5 flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={cn(
              'cursor-pointer rounded-full border px-4 py-2 font-ui text-[0.84rem] transition-colors',
              tab === t.key ? 'border-gold bg-gold text-navy' : 'border-gold/40 bg-transparent text-ivory hover:border-gold',
            )}
          >
            {t.label} <b className="tabular-nums">{count(t.key)}</b>
          </button>
        ))}
      </div>

      {!items ? (
        <Loader2 className="mx-auto mt-16 animate-spin text-gold" aria-label="Loading" />
      ) : list.length === 0 ? (
        <p className="mt-10 text-center text-ivory-dim">
          {tab === 'pending' ? 'Nothing waiting. New ones will appear here.' : tab === 'approved' ? 'Nothing on the website yet.' : 'Nothing hidden.'}
        </p>
      ) : (
        <ul className="mt-4 grid list-none gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((m) => (
            <li key={m.id}>
              <Card className="h-full gap-3 overflow-hidden border-hairline-soft bg-navy-2/60 pt-0 pb-4">
                <a
                  href={m.status === 'hidden' ? undefined : m.url}
                  target="_blank"
                  rel="noreferrer"
                  className="relative block aspect-[4/3] overflow-hidden bg-navy"
                  aria-label={`Open the ${what(m)} from ${m.name} full size`}
                >
                  {m.thumb || m.kind === 'photo' ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={m.thumb || m.url} alt="" className="block size-full object-cover" />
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
                </a>
                <CardContent className="grid gap-2 px-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <b className="text-ivory">{m.fromCouple ? 'From you' : m.name}</b>
                    <span className="flex items-center gap-2 text-[0.8rem] text-ivory-dim">
                      <Badge variant="outline" className={PILL[m.status]}>
                        {TABS.find((t) => t.key === m.status)?.label}
                      </Badge>
                      {ago(m.createdAt)}
                    </span>
                  </div>
                  {m.caption && <p className="m-0 text-[0.92rem] text-ivory">{m.caption}</p>}
                  <p className="m-0 font-ui text-[0.75rem] text-ivory-dim">
                    {m.kind === 'video' ? 'Video' : 'Photo'} · {fileSize(m.size)}
                    {m.width && m.height ? ` · ${m.width}×${m.height}` : ''}
                    {m.status !== 'hidden' && (
                      <>
                        {' · '}
                        <a href={m.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-gold">
                          Original <SquareArrowOutUpRight className="size-3" aria-hidden />
                        </a>
                      </>
                    )}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {m.status !== 'approved' && (
                      <Button size="sm" disabled={!!busy} onClick={() => act(m, 'approved')} aria-label={`Approve the ${what(m)} from ${m.name}`}>
                        {busy === m.id + 'approved' ? <Loader2 className="animate-spin" /> : <Check />} Approve
                      </Button>
                    )}
                    {m.status !== 'hidden' && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!!busy}
                        className="border-gold/40 bg-transparent text-gold"
                        onClick={() => act(m, 'hidden')}
                        aria-label={`Hide the ${what(m)} from ${m.name}`}
                      >
                        <EyeOff /> Hide
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={!!busy}
                      className="text-bad hover:bg-bad/10 hover:text-bad"
                      aria-label={armed === m.id ? `Confirm deleting the ${what(m)} from ${m.name}` : `Delete the ${what(m)} from ${m.name}`}
                      onClick={() => {
                        if (armed !== m.id) {
                          setArmed(m.id);
                          setTimeout(() => setArmed((a) => (a === m.id ? null : a)), 3000);
                          return;
                        }
                        act(m, 'delete');
                      }}
                    >
                      <Trash2 /> {armed === m.id ? 'Confirm' : 'Delete'}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </StaffPage>
  );
}
