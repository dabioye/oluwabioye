'use client';
import { useEffect, useMemo, useState } from 'react';
import { Heart, MessageCircle, Send, SkipForward } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { SteadyText } from '@/components/ui/steady-text';
import { api } from '@/lib/api';
import { ago } from '@/lib/format';
import type { ChurchCard, Guest, WhatsAppStatus } from '@/lib/types';
import { THANK_GROUPS, THANK_YOU, thankList, thankMessage, type ThankGroup, type ThankPerson, waNumber } from './model';

const SAVED = 'oluwabioye.thankYou';
const savedText = () => {
  try {
    return localStorage.getItem(SAVED) || THANK_YOU;
  } catch {
    return THANK_YOU;
  }
};

/**
 * Thanks everyone on both lists (the guest list and the church invitations) after the wedding, one at a time from
 * the couple's own WhatsApp (free, and from a number they know): each chat opens with the thank-you ready, and
 * they're marked as thanked on each list they're on, so no one gets it twice.
 */
export function ThankDialog({
  guests,
  wa,
  onClose,
  onChanged,
}: {
  guests: Guest[];
  /** The WhatsApp Business set-up: once the thank-you template is approved, everyone can be sent it from there. */
  wa?: WhatsAppStatus | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  // Both lists as they were when the dialog opened, so thanking someone doesn't reshuffle them.
  const [initialGuests] = useState(guests);
  const [cards, setCards] = useState<ChurchCard[] | null>(null);
  const [business, setBusiness] = useState<ThankPerson[] | null>(null);
  useEffect(() => {
    api<{ cards: ChurchCard[] }>('/api/admin/church-cards').then(
      (d) => setCards(d.cards),
      (e) => {
        toast.error(`Couldn’t load the church invitations: ${e instanceof Error ? e.message : e}`);
        setCards([]);
      },
    );
  }, []);
  const people = useMemo(() => (cards ? thankList(initialGuests, cards) : []), [initialGuests, cards]);
  // Church invitations to a group chat have no number, so they're thanked in the group instead.
  const noNumber = useMemo(() => (cards ?? []).filter((c) => waNumber(c.phone).length < 10).length, [cards]);
  const [group, setGroup] = useState<ThankGroup>('both');
  const [skipThanked, setSkipThanked] = useState(true);
  const pool = useMemo(() => people.filter((p) => THANK_GROUPS[group].test(p)), [people, group]);
  const queue = useMemo(() => pool.filter((p) => !skipThanked || !p.thankedAt), [pool, skipThanked]);
  const [done, setDone] = useState<Set<string>>(new Set());
  const left = queue.filter((p) => !done.has(p.key));
  const g: ThankPerson | undefined = left[0];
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
    window.open(`https://wa.me/${g.key}?text=${encodeURIComponent(thankMessage(g, text))}`, '_blank', 'noopener');
    setDone((d) => new Set(d).add(g.key));
    try {
      for (const r of g.records)
        await (r.kind === 'guest'
          ? api(`/api/admin/guests/${r.id}/thanked`, { body: {} })
          : api(`/api/admin/church-cards/${r.id}`, { method: 'PATCH', body: { thanked: true } }));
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
          <DialogTitle>Thank our guests</DialogTitle>
          <DialogDescription>
            Everyone on the guest list and the church invitations, once each. Each chat opens on your WhatsApp with the thank-you ready; press send there, then
            come back for the next. It’s free, and it comes from a number they know.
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
          <div className="flex items-center justify-between gap-3">
            <Label htmlFor="thank-group">Who to thank</Label>
            <Select value={group} onValueChange={(v) => setGroup(v as ThankGroup)}>
              <SelectTrigger id="thank-group" className="w-auto min-w-[16rem]" aria-label="Who to thank">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(THANK_GROUPS) as ThankGroup[]).map((k) => (
                  <SelectItem key={k} value={k}>
                    {THANK_GROUPS[k].label} ({people.filter((p) => THANK_GROUPS[k].test(p)).length})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <label className="flex cursor-pointer items-center justify-between gap-3">
            <span>
              Skip people already thanked <span className="text-ivory-dim">({pool.filter((x) => x.thankedAt).length})</span>
            </span>
            <Switch checked={skipThanked} onCheckedChange={setSkipThanked} aria-label="Skip people already thanked" />
          </label>
          {noNumber > 0 && group !== 'guests' && group !== 'yes' && (
            <p className="m-0 text-[0.8rem] text-ivory-dim">
              {noNumber} church {noNumber === 1 ? 'invitation has' : 'invitations have'} no number (group chats), so thank them in the group.
            </p>
          )}
        </div>

        {cards && !business && <BusinessStatus wa={wa} count={queue.length} onStart={() => setBusiness(queue)} />}
        {business && (
          <BusinessSend people={business} onSent={(p) => setDone((d) => new Set(d).add(p.key))} onFinished={onChanged} onBack={() => setBusiness(null)} />
        )}

        {business ? null : !cards ? (
          <p className="m-0 rounded-md border border-hairline-soft p-4 text-center text-ivory-dim">Loading both lists…</p>
        ) : g ? (
          <div className="grid gap-1 rounded-md border border-hairline-soft p-3" aria-live="polite">
            <p className="m-0 text-[0.75rem] tracking-[0.12em] text-ivory-dim uppercase">
              {position} of {total}
            </p>
            <p className="m-0">
              <b className="font-medium text-ivory">{g.name}</b>
              <small className="block text-ivory-dim">
                <SteadyText text={g.phone} />
                {g.lists.length > 1 ? ' · on both lists' : g.lists[0] === 'church' ? ' · church invitation' : ' · guest list'}
                {g.rsvp === 'yes' ? ', said yes' : g.rsvp === 'no' ? ', declined' : ''}
                {g.thankedAt ? ` · thanked ${ago(g.thankedAt)}` : ''}
                {g.failed ? <span className="text-bad"> · Business number: {g.failed}</span> : ''}
              </small>
            </p>
          </div>
        ) : (
          <p className="m-0 rounded-md border border-hairline-soft p-4 text-center text-ivory-dim">
            {total ? `All ${total} done.` : pool.length ? 'Everyone here has been thanked already.' : 'No one in this group has a WhatsApp number.'}
          </p>
        )}

        <DialogFooter className="gap-2">
          {business ? null : g ? (
            <>
              <Button variant="outline" onClick={() => setDone((d) => new Set(d).add(g.key))}>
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

/** Whether the thank-you can go from the WhatsApp Business number, and the button to start it. */
function BusinessStatus({ wa, count, onStart }: { wa?: WhatsAppStatus | null; count: number; onStart: () => void }) {
  if (!wa?.configured) return null;
  const t = wa.thanksTemplate;
  if (!wa.thanksReady)
    return (
      <p className="m-0 text-[0.8rem] text-ivory-dim">
        Business number:{' '}
        {t?.error && /No template called/.test(t.error)
          ? `the thank-you template (${t.name}) isn’t in WhatsApp Manager yet`
          : `the thank-you template (${t?.name ?? 'oluwabioye_thank_you'}) isn’t approved yet${t?.status && !t.error ? ` (${t.status.toLowerCase()})` : ''}`}
        , so for now it goes from your own WhatsApp.
      </p>
    );
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#1f7a4d]/50 px-3 py-2.5 text-[0.85rem]">
      <span>The thank-you template is approved, so these can go from the Business number.</span>
      <Button size="sm" className="bg-[#1f7a4d] text-white hover:bg-[#25915b]" onClick={onStart} disabled={!count}>
        <Send /> Send all {count} from the Business number
      </Button>
    </div>
  );
}

/** Sends everyone the approved thank-you from the Business number, after a confirmation (these are paid messages). */
function BusinessSend({
  people,
  onSent,
  onFinished,
  onBack,
}: {
  people: ThankPerson[];
  onSent: (p: ThankPerson) => void;
  onFinished: () => void;
  onBack: () => void;
}) {
  const [preview, setPreview] = useState('');
  const [state, setState] = useState<'confirm' | 'sending' | 'done'>('confirm');
  const [sent, setSent] = useState(0);
  const [failed, setFailed] = useState<string[]>([]);
  useEffect(() => {
    if (!people[0]) return;
    api<{ preview: string }>(`/api/admin/thanks/whatsapp?name=${encodeURIComponent(people[0].name)}`).then(
      (d) => setPreview(d.preview),
      () => setPreview(''),
    );
  }, [people]);

  async function go() {
    setState('sending');
    let i = 0;
    const one = async () => {
      while (i < people.length) {
        const p = people[i++];
        const body = {
          guests: p.records.filter((r) => r.kind === 'guest').map((r) => r.id),
          cards: p.records.filter((r) => r.kind === 'church').map((r) => r.id),
        };
        try {
          await api('/api/admin/thanks/whatsapp', { body });
          setSent((n) => n + 1);
          onSent(p);
        } catch (e) {
          setFailed((f) => [...f, e instanceof Error ? e.message : `${p.name}: failed`]);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, people.length) }, one));
    setState('done');
    onFinished();
  }

  return (
    <div className="grid gap-3 rounded-md border border-[#1f7a4d]/50 p-3 text-[0.85rem]" aria-live="polite">
      {state === 'confirm' ? (
        <>
          <p className="m-0">
            This sends <b className="text-ivory">{people.length}</b> WhatsApp {people.length === 1 ? 'message' : 'messages'} from the Business number. Meta
            charges for each one. The wording is the approved template, so edits above don’t apply.
          </p>
          {preview && <p className="m-0 rounded bg-black/20 p-2 whitespace-pre-line text-ivory-dim">{preview}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onBack}>
              Back
            </Button>
            <Button className="bg-[#1f7a4d] text-white hover:bg-[#25915b]" onClick={go}>
              <Send /> Send {people.length} now
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="m-0">
            {state === 'sending' ? 'Sending… ' : 'Done. '}
            {sent} sent of {people.length}
            {failed.length ? `, ${failed.length} failed` : ''}.
          </p>
          {failed.length > 0 && (
            <ul className="m-0 max-h-40 list-none overflow-y-auto p-0 text-[0.8rem] text-bad">
              {failed.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          )}
          {state === 'done' && (
            <div className="flex justify-end">
              <Button variant="outline" onClick={onBack}>
                {failed.length ? 'Back: send the rest from my WhatsApp' : 'Back'}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
