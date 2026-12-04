'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, CameraOff, CloudUpload, RotateCw, Search, WifiOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { api, ApiError } from '@/lib/api';
import { clock } from '@/lib/format';
import { codeOf, loadQueue, loadRoster, lookup, pendingFor, refreshRoster, saveQueue, sync, type Roster } from '@/lib/offline-gate';
import { Checking, StaffHeader, StaffLogin, StaffPage } from './staff-shell';
import { GateResultPanel, type GateResult } from './gate-result';
import { useSession } from './session';

type Stats = { checkedIn: number; expected: number; recent: { name: string; at: string; table?: string }[] };
type Match = { name: string; code: string; rsvp: string; checkedInAt: string | null; table?: string };
/** A check-in that didn't reach the server: the guest is NOT checked in until it's tried again. */
type Problem = { code: string; undo: boolean; message: string };
type Scanner = { start: (...a: unknown[]) => Promise<unknown>; stop: () => Promise<void>; clear: () => void };

export function GateView() {
  const { role, setRole } = useSession();
  if (role === undefined) return <Checking />;
  if (!role) return <StaffLogin kind="checkin" onSignedIn={setRole} />;
  return <Gate />;
}

function Gate() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [result, setResult] = useState<GateResult | null>(null);
  const [q, setQ] = useState('');
  const [matches, setMatches] = useState<Match[]>([]);
  const [cam, setCam] = useState<'off' | 'starting' | 'on'>('off');
  const camOn = cam !== 'off';
  const scanner = useRef<Scanner | null>(null);
  const busy = useRef(false);
  const clearResult = useRef<ReturnType<typeof setTimeout>>(undefined);
  const last = useRef({ code: '', at: 0 });
  const [problem, setProblem] = useState<Problem | null>(null);
  const [searchFailed, setSearchFailed] = useState(false);
  const [online, setOnline] = useState(true);
  // The offline list (each entry opens only with that guest's code) and the check-ins saved while offline.
  const [roster, setRoster] = useState<Roster | null>(() => loadRoster());
  const [waiting, setWaiting] = useState(() => loadQueue().length);
  const [synced, setSynced] = useState<{ sent: number; conflicts: { name: string; already: string }[] } | null>(null);
  const syncing = useRef(false);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  const loadStats = useCallback(
    () =>
      api<Stats>('/api/checkin/stats').then(setStats, (e) => {
        if (e instanceof ApiError && e.status === 401) location.reload();
      }),
    [],
  );

  useEffect(() => {
    void loadStats();
    const i = setInterval(() => !document.hidden && loadStats(), 30_000);
    return () => clearInterval(i);
  }, [loadStats]);

  // Keep the offline list fresh while there's a connection.
  useEffect(() => {
    const get = () => navigator.onLine && refreshRoster().then(setRoster, () => {});
    void get();
    const i = setInterval(() => !document.hidden && get(), 5 * 60e3);
    return () => clearInterval(i);
  }, []);

  /** Sends check-ins saved offline, oldest first; anything still unsendable stays saved. */
  const flush = useCallback(async () => {
    if (syncing.current || !loadQueue().length) return;
    syncing.current = true;
    try {
      const r = await sync();
      if (r.sent) setSynced((cur) => ({ sent: (cur?.sent ?? 0) + r.sent, conflicts: [...(cur?.conflicts ?? []), ...r.conflicts] }));
      void loadStats();
    } catch {
      /* still offline: try again later */
    } finally {
      syncing.current = false;
      setWaiting(loadQueue().length);
    }
  }, [loadStats]);
  useEffect(() => {
    const first = setTimeout(flush, 1000); // anything saved before this page was last closed
    window.addEventListener('online', flush);
    const i = setInterval(flush, 20_000);
    return () => {
      clearTimeout(first);
      window.removeEventListener('online', flush);
      clearInterval(i);
    };
  }, [flush]);

  /** The answer from this phone's offline list; check-ins are saved to send later. */
  const checkOffline = useCallback(
    async (raw: string, undo: boolean): Promise<GateResult | null> => {
      if (!roster) return null;
      const code = codeOf(raw);
      const g = await lookup(roster, code);
      if (!g)
        return {
          status: 'missing',
          code,
          offline: true,
          note: `Checked against this phone’s offline list from ${clock(roster.at)}. Anyone added since isn’t on it: check the printed gate list.`,
        };
      const guest = { name: g.name, code: g.code, table: g.table, driverCard: g.driverCard, honour: g.honour };
      const queue = loadQueue();
      if (undo) {
        const i = queue.findLastIndex((x) => x.code === code && !x.undo);
        if (i >= 0) queue.splice(i, 1);
        else queue.push({ code, at: new Date().toISOString(), undo: true });
        saveQueue(queue);
        setWaiting(queue.length);
        return { status: 'undone', guest, offline: true };
      }
      if (g.rsvp === 'no') return { status: 'declined', guest, offline: true };
      const already = pendingFor(code) || g.checkedInAt;
      if (already) return { status: 'repeat', guest, already, offline: true };
      queue.push({ code, at: new Date().toISOString() });
      saveQueue(queue);
      setWaiting(queue.length);
      return { status: 'ok', guest, offline: true, note: 'Saved on this phone. It’s sent automatically when the connection is back.' };
    },
    [roster],
  );

  const check = useCallback(
    async (code: string, undo = false) => {
      if (busy.current) return;
      busy.current = true;
      try {
        let r: GateResult;
        try {
          r = await api<GateResult>('/api/checkin', { body: { code, undo } });
          void flush();
        } catch (e) {
          if (e instanceof ApiError && e.status === 401) {
            location.reload();
            return;
          }
          const offline = await checkOffline(code, undo).catch(() => null);
          if (!offline) throw e;
          r = offline;
        }
        setProblem(null);
        setResult(r);
        navigator.vibrate?.(r.status === 'ok' ? 80 : [60, 60, 60]);
        // While scanning, a welcome clears itself so the next guest can be scanned; warnings stay until dealt with.
        if (scanner.current && r.status === 'ok') {
          clearTimeout(clearResult.current);
          clearResult.current = setTimeout(() => setResult((cur) => (cur === r ? null : cur)), 6000);
        }
        if (!r.offline) void loadStats();
      } catch (e) {
        // Never fail quietly at the gate: an usher must know the guest isn't checked in yet.
        setResult(null);
        setProblem({
          code,
          undo,
          message: e instanceof ApiError ? e.message : navigator.onLine ? 'Couldn’t reach the server. The connection may be slow.' : 'This phone is offline.',
        });
        navigator.vibrate?.([200, 100, 200]);
      } finally {
        busy.current = false;
      }
    },
    [loadStats, flush, checkOffline],
  );

  // Name search as you type; a 6-character code or a scanned link checks in directly.
  const term = q.trim();
  const searching = term.length >= 2 && !/^[A-Za-z0-9]{6}$/.test(term);
  useEffect(() => {
    if (!searching) return;
    const t = setTimeout(
      () =>
        api<Match[]>(`/api/checkin/search?q=${encodeURIComponent(term)}`).then(
          (m) => {
            setMatches(m);
            setSearchFailed(false);
          },
          () => setSearchFailed(true),
        ),
      250,
    );
    return () => clearTimeout(t);
  }, [term, searching]);
  const shown = searching ? matches : [];

  async function toggleCamera() {
    if (scanner.current) {
      await scanner.current.stop().catch(() => {});
      scanner.current.clear();
      scanner.current = null;
      setCam('off');
      return;
    }
    // Show the viewfinder before starting: the scanner sizes the video to it, so it must already be on screen.
    setCam('starting');
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const { Html5Qrcode } = await import('html5-qrcode');
    const s = new Html5Qrcode('reader') as unknown as Scanner;
    try {
      await s.start(
        { facingMode: 'environment' },
        {
          fps: 12,
          aspectRatio: 1,
          // The square to hold the code in: most of the view, so a card a hand's length away fits.
          qrbox: (w: number, h: number) => {
            const side = Math.floor(Math.min(w, h) * 0.72);
            return { width: side, height: side };
          },
        },
        (text: string) => {
          const now = Date.now();
          // Ignore the same card held in front of the lens.
          if (text === last.current.code && now - last.current.at < 4000) return;
          last.current = { code: text, at: now };
          check(text); // checks the guest in straight away
        },
      );
      scanner.current = s;
      setCam('on');
    } catch (err) {
      s.clear?.();
      setCam('off');
      alert(`Camera unavailable: ${err}. Allow camera access for this site, or type the code instead.`);
    }
  }

  useEffect(() => () => void scanner.current?.stop().catch(() => {}), []);

  return (
    <StaffPage className="max-w-[640px]">
      <StaffHeader title="Gate check-in" subtitle={stats ? `${stats.checkedIn} arrived of ${stats.expected} expected` : 'Loading…'} />
      {!online && (
        <p role="status" className="mt-4 mb-0 flex items-center gap-2 rounded-md border border-warn/60 bg-warn/10 px-3 py-2.5 font-ui text-[0.9rem] text-warn">
          <WifiOff className="size-4 shrink-0" />
          {roster
            ? 'No connection. Scan cards and type codes as usual: check-ins are saved on this phone and sent when it’s back. Name search needs a connection.'
            : 'No connection, and this phone has no offline list yet. Use the printed gate list until the connection is back.'}
        </p>
      )}
      <p className="mt-3 mb-0 flex flex-wrap items-center gap-x-3 gap-y-1 font-ui text-[0.78rem] text-ivory-dim" aria-label="Offline list">
        <span>
          {roster
            ? `Offline list ready: ${roster.count} guests, updated ${clock(roster.at)}`
            : 'Offline list not downloaded yet: open this page once with a connection'}
        </span>
        {waiting > 0 && (
          <span className="inline-flex items-center gap-1 text-warn">
            <CloudUpload className="size-3.5" /> {waiting} saved {waiting === 1 ? 'check-in' : 'check-ins'} waiting to send
          </span>
        )}
      </p>
      {synced && (
        <div role="status" className="mt-2 rounded-md border border-ok/40 bg-ok/10 px-3 py-2 font-ui text-[0.85rem]">
          <p className="m-0 text-ok">
            Sent {synced.sent} saved {synced.sent === 1 ? 'check-in' : 'check-ins'}.
            <button type="button" className="ml-2 cursor-pointer border-0 bg-transparent p-0 text-ivory-dim underline" onClick={() => setSynced(null)}>
              Dismiss
            </button>
          </p>
          {synced.conflicts.map((c) => (
            <p key={c.name + c.already} className="m-0 mt-1 text-warn">
              {c.name} had already been checked in at {clock(c.already)} on another phone. Their card may have been shared.
            </p>
          ))}
        </div>
      )}
      <Card className="mt-4 border-hairline-soft bg-navy-2/60">
        <CardContent className="grid gap-3">
          <div className={camOn ? 'grid gap-2' : 'hidden'}>
            <div
              id="reader"
              aria-label="Camera viewfinder"
              className="relative aspect-square w-full overflow-hidden rounded-md bg-black [&_video]:!h-full [&_video]:!w-full [&_video]:object-cover"
            />
            <p className="m-0 text-center font-ui text-[0.82rem] text-ivory-dim">
              {cam === 'starting' ? 'Starting the camera…' : 'Hold the QR code inside the square. Guests are checked in as soon as it reads.'}
            </p>
          </div>
          <Button size="lg" onClick={toggleCamera} className="h-12">
            {camOn ? <CameraOff /> : <Camera />} {camOn ? 'Stop camera' : 'Scan access card'}
          </Button>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const v = q.trim();
              if (/^[A-Za-z0-9]{6}$/.test(v) || v.includes('/c/')) {
                check(v);
                setQ('');
                setMatches([]);
              }
            }}
          >
            <Input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              maxLength={80}
              placeholder="Code or guest name"
              aria-label="Invitation code or guest name"
              autoComplete="off"
              className="h-12 bg-navy font-ui text-base"
            />
            <Button type="submit" size="lg" variant="outline" className="h-12 border-gold/50 bg-transparent text-gold" aria-label="Check in">
              <Search />
            </Button>
          </form>
          {searching && searchFailed && (
            <p role="alert" className="m-0 font-ui text-[0.85rem] text-bad">
              Couldn’t search: no connection. Keep typing to try again, or use the printed gate list.
            </p>
          )}
          {shown.length > 0 && (
            <div className="grid gap-1.5">
              {shown.map((g) => (
                <button
                  key={g.code}
                  type="button"
                  onClick={() => {
                    check(g.code);
                    setQ('');
                    setMatches([]);
                  }}
                  className="flex cursor-pointer items-center justify-between gap-3 rounded-md border border-hairline-soft bg-navy px-3 py-2.5 text-left text-ivory hover:border-gold/50"
                >
                  <span>{g.name}</span>
                  <small className="text-ivory-dim">
                    {g.checkedInAt ? `arrived ${clock(g.checkedInAt)}` : g.rsvp === 'yes' ? 'attending' : g.rsvp === 'no' ? 'declined' : 'no reply'}
                    {g.table ? ` · T${g.table}` : ''}
                  </small>
                </button>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {problem && (
        <div role="alert" className="mt-4 grid gap-3 rounded-lg border-2 border-bad bg-bad/10 p-4 font-ui">
          <p className="m-0 flex items-center gap-2 text-lg font-semibold text-bad">
            <WifiOff className="size-5 shrink-0" /> Not checked in
          </p>
          <p className="m-0 text-[0.92rem] text-ivory">
            {problem.message} {problem.undo ? 'The undo didn’t go through.' : `The guest (${problem.code.replace(/.*\/c\//, '')}) is not checked in yet.`}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="lg" className="h-11" onClick={() => check(problem.code, problem.undo)}>
              <RotateCw /> Try again
            </Button>
            <Button size="lg" variant="outline" className="h-11 border-hairline-soft bg-transparent" onClick={() => setProblem(null)}>
              Dismiss
            </Button>
          </div>
          <p className="m-0 text-[0.8rem] text-ivory-dim">If it keeps failing, check the guest against the printed gate list and let them in.</p>
        </div>
      )}

      {result && <GateResultPanel res={result} onUndo={result.guest ? () => check(result.guest!.code, true) : undefined} />}

      <Card className="mt-4 border-hairline-soft bg-navy-2/60">
        <CardHeader>
          <CardTitle className="ui-caps text-[0.72rem] text-ivory-dim">Just arrived</CardTitle>
        </CardHeader>
        <CardContent>
          <ol className="m-0 grid list-none gap-2 p-0">
            {stats?.recent.length ? (
              stats.recent.map((x) => (
                <li key={x.name + x.at} className="flex justify-between gap-3 border-b border-hairline-soft pb-2 last:border-0">
                  <span>
                    {x.name}
                    {x.table ? ` · T${x.table}` : ''}
                  </span>
                  <small className="text-ivory-dim tabular-nums">{clock(x.at)}</small>
                </li>
              ))
            ) : (
              <li className="text-ivory-dim">No arrivals yet.</li>
            )}
          </ol>
        </CardContent>
      </Card>
    </StaffPage>
  );
}
