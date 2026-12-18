'use client';
import { useMemo, useState } from 'react';
import { Heart, MessageCircle, SkipForward } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { SteadyText } from '@/components/ui/steady-text';
import { api } from '@/lib/api';
import { ago } from '@/lib/format';
import type { Guest } from '@/lib/types';
import { cameOnTheDay, saidYesNotCheckedIn, THANK_YOU, thankMessage, waNumber } from './model';

const SAVED = 'oluwabioye.thankYou';
const savedText = () => {
  try {
    return localStorage.getItem(SAVED) || THANK_YOU;
  } catch {
    return THANK_YOU;
  }
};

/**
 * Thanks the guests who came, one at a time from the couple's own WhatsApp (free, and from a number they know):
 * each guest's chat opens with the thank-you ready, and they're marked as thanked so no one gets it twice.
 */
export function ThankDialog({ guests, onClose, onChanged }: { guests: Guest[]; onClose: () => void; onChanged: () => void }) {
  // The guest list as it was when the dialog opened, so thanking someone doesn't reshuffle it.
  const [initial] = useState(() => [...guests].sort((a, b) => a.name.localeCompare(b.name)));
  const came = useMemo(() => initial.filter(cameOnTheDay), [initial]);
  const yesOnly = useMemo(() => initial.filter(saidYesNotCheckedIn), [initial]);
  const [withYes, setWithYes] = useState(false);
  const [skipThanked, setSkipThanked] = useState(true);
  const pool = useMemo(() => (withYes ? [...came, ...yesOnly] : came), [came, yesOnly, withYes]);
  const queue = useMemo(() => pool.filter((g) => !skipThanked || !g.thankedAt), [pool, skipThanked]);
  const [done, setDone] = useState<Set<string>>(new Set());
  const left = queue.filter((g) => !done.has(g.id));
  const g = left[0];
  const [text, setText] = useState(savedText);

  function edit(value: string) {
    setText(value);
    try {
      localStorage.setItem(SAVED, value);
    } catch {
      // Not saved for next time in this browser; the message still works now.
    }
  }

  async function send() {
    if (!g) return;
    window.open(`https://wa.me/${waNumber(g.phone)}?text=${encodeURIComponent(thankMessage(g, text))}`, '_blank', 'noopener');
    setDone((d) => new Set(d).add(g.id));
    try {
      await api(`/api/admin/guests/${g.id}/thanked`, { body: {} });
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Couldn’t mark them as thanked');
    }
  }

  const total = queue.length;
  const position = total - left.length + 1;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Thank guests for coming</DialogTitle>
          <DialogDescription>
            Each guest’s chat opens on your WhatsApp with the thank-you ready; press send there, then come back for the next. It’s free, and it comes from a
            number they know.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-1.5">
          <Label htmlFor="thank-text">Message for everyone ({'{name}'} becomes their name)</Label>
          <Textarea id="thank-text" rows={7} value={text} onChange={(e) => edit(e.target.value)} />
          {text !== THANK_YOU && (
            <button type="button" className="justify-self-start text-[0.8rem] text-gold underline-offset-2 hover:underline" onClick={() => edit(THANK_YOU)}>
              Use the original wording
            </button>
          )}
        </div>

        <div className="grid gap-2 text-[0.85rem]">
          <label className="flex cursor-pointer items-center justify-between gap-3">
            <span>
              Also guests who said yes but weren’t checked in at the gate <span className="text-ivory-dim">({yesOnly.length})</span>
            </span>
            <Switch checked={withYes} onCheckedChange={setWithYes} aria-label="Also guests who said yes but weren’t checked in" />
          </label>
          <label className="flex cursor-pointer items-center justify-between gap-3">
            <span>
              Skip guests already thanked <span className="text-ivory-dim">({pool.filter((x) => x.thankedAt).length})</span>
            </span>
            <Switch checked={skipThanked} onCheckedChange={setSkipThanked} aria-label="Skip guests already thanked" />
          </label>
        </div>

        {g ? (
          <div className="grid gap-1 rounded-md border border-hairline-soft p-3" aria-live="polite">
            <p className="m-0 text-[0.75rem] tracking-[0.12em] text-ivory-dim uppercase">
              {position} of {total}
            </p>
            <p className="m-0">
              <b className="font-medium text-ivory">{g.name}</b>
              <small className="block text-ivory-dim">
                <SteadyText text={g.phone} />
                {g.checkedInAt ? ' · checked in at the gate' : ' · said yes, not checked in'}
                {g.thankedAt ? ` · thanked ${ago(g.thankedAt)}` : ''}
              </small>
            </p>
          </div>
        ) : (
          <p className="m-0 rounded-md border border-hairline-soft p-4 text-center text-ivory-dim">
            {total ? `All ${total} thanked.` : pool.length ? 'Everyone here has been thanked already.' : 'No one with a WhatsApp number to thank yet.'}
          </p>
        )}

        <DialogFooter className="gap-2">
          {g ? (
            <>
              <Button variant="outline" onClick={() => setDone((d) => new Set(d).add(g.id))}>
                <SkipForward /> Skip
              </Button>
              <Button onClick={send} disabled={!text.trim()} className="bg-[#1f7a4d] text-white hover:bg-[#25915b]">
                <MessageCircle /> Open WhatsApp
              </Button>
            </>
          ) : (
            <Button onClick={onClose}>
              <Heart /> Done
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
