// The gate's offline list, kept on each usher's phone so check-in carries on when the connection drops.
// Every entry is locked with that guest's invitation code (see functions/src/offline-gate.js): the phone can open
// one only when its card is scanned or its code typed, so ushers still can't read the guest list.
import { api } from './api';

export type Roster = { v: 1; salt: string; iterations: number; at: string; count: number; entries: Record<string, string> };
export type OfflineGuest = {
  name: string;
  code: string;
  table: string;
  driverCard: boolean;
  honour: string;
  rsvp: 'pending' | 'yes' | 'no';
  checkedInAt: string | null;
};
/** A check-in (or its undo) made offline, waiting to be sent. */
export type Queued = { code: string; at: string; undo?: boolean };

const ROSTER = 'gate-roster';
const QUEUE = 'gate-queue';

// Storage can be missing or refuse (private windows, full storage): the gate then works online only.
function read<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* offline mode just isn't available on this phone */
  }
}

export const loadRoster = () => read<Roster | null>(ROSTER, null);
export async function refreshRoster() {
  const r = await api<Roster>('/api/checkin/offline');
  write(ROSTER, r);
  return r;
}

/** The code inside a scanned link (…/c/CODE) or typed text, as stored. */
export const codeOf = (raw: string) => ((/\/[ci]\/([A-Za-z0-9]+)/.exec(raw) || [, raw])[1] || '').trim().toUpperCase();

const fromB64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const toB64 = (b: Uint8Array) =>
  btoa(String.fromCharCode(...b))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

/** Opens the guest a code belongs to, or null if this phone's list has no such guest. */
export async function lookup(roster: Roster, raw: string): Promise<OfflineGuest | null> {
  const code = codeOf(raw);
  if (!code) return null;
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const base = await subtle.importKey('raw', new TextEncoder().encode(code), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(
    await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromB64(roster.salt), iterations: roster.iterations }, base, 384),
  );
  const entry = roster.entries[toB64(bits.slice(0, 16))];
  if (!entry) return null;
  const [iv, ct] = entry.split('.').map(fromB64);
  const key = await subtle.importKey('raw', bits.slice(16), 'AES-GCM', false, ['decrypt']);
  try {
    return JSON.parse(new TextDecoder().decode(await subtle.decrypt({ name: 'AES-GCM', iv }, key, ct))) as OfflineGuest;
  } catch {
    return null;
  }
}

export const loadQueue = () => read<Queued[]>(QUEUE, []);
export const saveQueue = (q: Queued[]) => write(QUEUE, q);

/** Check-ins made on this phone that the server hasn't had yet, by code: what a second scan should know. */
export function pendingFor(code: string) {
  const c = codeOf(code);
  let at: string | null = null;
  for (const q of loadQueue()) if (q.code === c) at = q.undo ? null : q.at;
  return at;
}

export type SyncResult = { sent: number; conflicts: { name: string; already: string }[] };

/** Sends saved check-ins in order. Stops at the first that can't be sent (still offline) and keeps the rest. */
export async function sync(): Promise<SyncResult> {
  const queue = loadQueue();
  const out: SyncResult = { sent: 0, conflicts: [] };
  while (queue.length) {
    const q = queue[0];
    const r = await api<{ status: string; already?: string; guest?: { name: string } }>('/api/checkin', {
      body: q.undo ? { code: q.code, undo: true } : { code: q.code, at: q.at },
    });
    // Checked in at another gate first: the guest is in, but the second card should be looked into.
    if (r.status === 'repeat' && r.already && r.already !== q.at) out.conflicts.push({ name: r.guest?.name || q.code, already: r.already });
    queue.shift();
    saveQueue(queue);
    out.sent++;
  }
  return out;
}
