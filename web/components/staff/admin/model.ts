import { cfg } from '@/lib/config';
import { longDate, weekday } from '@/lib/format';
import type { Activity, ChurchCard, Guest } from '@/lib/types';

export type Stage = 'all' | 'new' | 'sent' | 'opened' | 'yes' | 'no' | 'in';

export const STAGES: { key: Stage; label: string }[] = [
  { key: 'all', label: 'All guests' },
  { key: 'new', label: 'Not sent' },
  { key: 'sent', label: 'Sent, not opened' },
  { key: 'opened', label: 'Opened, no reply' },
  { key: 'yes', label: 'Attending' },
  { key: 'no', label: 'Declined' },
  { key: 'in', label: 'Checked in' },
];

export const PILL: Record<Exclude<Stage, 'all'>, { label: string; className: string }> = {
  new: { label: 'Not sent', className: 'border-ivory-dim/40 text-ivory-dim' },
  sent: { label: 'Sent', className: 'border-gold/50 text-gold' },
  opened: { label: 'Opened', className: 'border-warn/60 text-warn' },
  yes: { label: 'Attending', className: 'border-ok/60 bg-ok/10 text-ok' },
  no: { label: 'Declined', className: 'border-bad/60 bg-bad/10 text-bad' },
  in: { label: 'Checked in', className: 'border-ok bg-ok text-navy' },
};

export function stageOf(g: Guest): Exclude<Stage, 'all'> {
  if (g.checkedInAt) return 'in';
  if (g.rsvp === 'yes') return 'yes';
  if (g.rsvp === 'no') return 'no';
  if (g.openedAt) return 'opened';
  if (g.sentAt) return 'sent';
  return 'new';
}

/** Nigerian local numbers (0803…) become international for WhatsApp links. */
export function waNumber(phone: string) {
  let d = String(phone || '').replace(/\D/g, '');
  if (d.startsWith('0') && d.length === 11) d = '234' + d.slice(1);
  return d;
}

/** The link that opens WhatsApp / SMS / email with the invitation message ready to send. */
export function sendHref(g: Guest) {
  const text = encodeURIComponent(g.message);
  if (g.channel === 'email' && g.email) return `mailto:${g.email}?subject=${encodeURIComponent('Invitation · Sarah & Damilare')}&body=${text}`;
  if (g.channel === 'sms' && g.phone) return `sms:${g.phone}?&body=${text}`;
  if (!g.phone) return '';
  return `https://wa.me/${waNumber(g.phone)}?text=${text}`;
}

/** The guest's WhatsApp chat with the invitation message ready, whatever their usual channel. */
export function whatsAppHref(g: Guest) {
  return g.phone ? `https://wa.me/${waNumber(g.phone)}?text=${encodeURIComponent(g.message)}` : '';
}

export const CHANNEL_LABEL = { whatsapp: 'WhatsApp', sms: 'SMS', email: 'Email', physical: 'Printed card' } as const;

export function activityText(a: Activity) {
  const t: Record<string, string> = {
    added: `${a.name} added`,
    removed: `${a.name} removed`,
    sent: `Invite sent to ${a.name}${a.extra ? ` (${a.extra})` : ''}`,
    opened: `${a.name} opened their invitation`,
    rsvp: `${a.name} ${a.extra === 'yes' ? 'is attending' : a.extra === 'no' ? 'can’t attend' : 'reset to awaiting reply'}`,
    checkin: `${a.name} arrived`,
    waread: `${a.name} read the WhatsApp invitation`,
    reminder: `Countdown reminder sent to ${a.name}${a.extra ? ` (${a.extra} to go)` : ''}`,
    emailfailed: `Email to ${a.name} failed${a.extra ? `: ${a.extra}` : ''}`,
    wareply: `${a.name} replied on WhatsApp: “${a.extra}”`,
    wafailed: `WhatsApp invite to ${a.name} failed${a.extra ? `: ${a.extra}` : ''}`,
    church: `${a.name} replied to the church RSVP (${a.extra})`,
    nudged: `Reminded ${a.name} to RSVP`,
    thanked: `Thanked ${a.name}${a.extra ? ` (${a.extra})` : ''}`,
    planner: `Planner sign-in for ${a.name} ${a.extra}`,
    wish: `${a.name} left a wish`,
    memory: `${a.name} shared a photo or video from the day`,
  };
  return t[a.type] || a.type;
}

/** WhatsApp Business delivery, as a tag on each guest. */
export const WA_TAG = {
  accepted: { label: 'WhatsApp queued', className: 'border-[#9db7e6]/40 text-[#9db7e6]' },
  sent: { label: 'WhatsApp sent', className: 'border-[#9db7e6]/40 text-[#9db7e6]' },
  delivered: { label: 'WhatsApp delivered', className: 'border-ok/40 text-ok' },
  read: { label: 'WhatsApp read', className: 'border-ok bg-ok text-navy' },
  failed: { label: 'WhatsApp failed', className: 'border-bad/50 text-bad' },
} as const;

/** Invited to the reception, sent their invitation, no reply yet, and reachable on WhatsApp. */
export const needsNudge = (g: Guest) =>
  g.events.includes('trad') && g.rsvp === 'pending' && !g.checkedInAt && !!(g.sentAt || g.cardDelivered) && !!waNumber(g.phone);

/**
 * One person to thank after the wedding, from the guest list, the church invitations or both: the same WhatsApp
 * number on both lists is one person, thanked once, and marked as thanked on each.
 */
export type ThankPerson = {
  key: string;
  name: string;
  phone: string;
  lists: ('guests' | 'church')[];
  rsvp?: Guest['rsvp'];
  thankedAt: string;
  /** Why the last Business-number thank-you to them failed, if it did. */
  failed: string;
  records: { kind: 'guest' | 'church'; id: string }[];
};

/** Everyone on both lists with a WhatsApp number, A to Z, one entry per number. */
export function thankList(guests: Guest[], cards: ChurchCard[]): ThankPerson[] {
  const byNumber = new Map<string, ThankPerson>();
  type Rec = { id: string; name: string; phone: string; thankedAt?: string | null; waThanksStatus?: string; waThanksError?: string };
  const add = (kind: 'guest' | 'church', x: Rec, rsvp?: Guest['rsvp']) => {
    const key = waNumber(x.phone);
    if (key.length < 10) return;
    const list = kind === 'guest' ? 'guests' : 'church';
    const failed = x.waThanksStatus === 'failed' ? x.waThanksError || 'Not delivered' : '';
    const p = byNumber.get(key);
    if (!p)
      return void byNumber.set(key, {
        key,
        name: x.name,
        phone: x.phone,
        lists: [list],
        rsvp,
        thankedAt: x.thankedAt || '',
        failed,
        records: [{ kind, id: x.id }],
      });
    if (!p.lists.includes(list)) p.lists.push(list);
    p.rsvp ??= rsvp;
    p.thankedAt ||= x.thankedAt || '';
    p.failed ||= failed;
    p.records.push({ kind, id: x.id });
  };
  for (const g of guests) add('guest', g, g.rsvp);
  for (const c of cards) add('church', c);
  return [...byNumber.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Who to thank: both lists, either one, or the guests who said yes. */
export const THANK_GROUPS = {
  both: { label: 'Everyone on both lists', test: () => true },
  guests: { label: 'Guest list only', test: (p: ThankPerson) => p.lists.includes('guests') },
  church: { label: 'Church invitations only', test: (p: ThankPerson) => p.lists.includes('church') },
  yes: { label: 'Guests who said yes', test: (p: ThankPerson) => p.rsvp === 'yes' },
} as const;
export type ThankGroup = keyof typeof THANK_GROUPS;

/**
 * The thank-you everyone gets, as written on the desk; {name} becomes each person's name. It doesn't assume they
 * came, so it suits everyone on both lists.
 */
export const THANK_YOU = [
  'Dear {name},',
  'Thank you for being part of our wedding celebrations. Your love, prayers, kind wishes and support mean so much to us, and we are truly grateful.',
  'With love,\nSarah & Damilare\n#OluwAbioye',
].join('\n\n');
export const thankMessage = (p: { name: string }, text = THANK_YOU) => text.replaceAll('{name}', p.name);

/** The RSVP reminder, sent from the couple's own WhatsApp. After the RSVP date it asks for a reply as soon as they can. */
export function nudgeMessage(g: Guest, today = new Date().toISOString().slice(0, 10)) {
  const by = cfg.rsvpBy >= today ? `by ${weekday(cfg.rsvpBy)}, ${longDate(cfg.rsvpBy)}` : 'as soon as you can';
  return [
    `Dear ${g.name},`,
    `A gentle reminder to let us know if you’ll be joining us at The Making of Oluwabioye, our traditional wedding and reception, on ${weekday()}, ${longDate(cfg.date)}.`,
    `Kindly RSVP ${by}, so we can plan for you.`,
    `Your invitation and RSVP: ${g.link}`,
    'With love,\nSarah & Damilare',
  ].join('\n\n');
}
