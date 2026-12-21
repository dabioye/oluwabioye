import type { EventKey, GalleryPhoto, StoryMoment } from './config';

export type Rsvp = 'pending' | 'yes' | 'no';
export type Channel = 'whatsapp' | 'sms' | 'email' | 'physical';
export type Side = 'bride' | 'groom' | 'both';

/** Editable content the public site reads from /api/content. */
export type PublicContent = {
  hero: { photo: string; note: string };
  story: StoryMoment[];
  gallery: GalleryPhoto[];
  registryUrl: string;
  giftsMessage: string;
  publicNotes: string[];
  rsvpBy: string;
  invitationArt: { church: string };
  intro: { home: boolean };
  /** The public church RSVP at /rsvp. */
  churchRsvp: { open: boolean; maxParty: number };
};

/** A guest as their own invitation sees them. */
export type InviteGuest = {
  name: string;
  code: string;
  events: EventKey[];
  rsvp: Rsvp;
  rsvpNote: string;
  driverCard: boolean;
  /** Their role on the day ("Chairman of the Day"), if any. */
  honour: string;
  /** A personal message from the couple on their invitation, if any. */
  greeting: string;
};
export type InviteData = {
  guest: InviteGuest;
  qrSvg: string;
  invite: {
    art: string;
    nameSlot: { top: number; maxSize: number };
    codeSlot: { top: number; left: number; size: number };
    notes: string[];
    rsvpBy: string;
    intro: boolean;
    /** The couple's gift registry (external), if set. */
    registryUrl: string;
    /** Script font for the guest's name on the card. */
    nameFont: string;
  };
  /** The public wedding website, for the link back to it. */
  publicUrl: string;
};

/** What an automatic WhatsApp send did, when adding or importing guests. */
export type WhatsAppResult = { ok: boolean; id?: string; error?: string };
export type WhatsAppBatch = { sent: number; failed: string[] };
/** GET /api/admin/email: whether invitations can go out by email, and from which address. */
export type EmailStatus = { configured: boolean; from: string };

/** A guest as the invitation desk sees them. */
export type Guest = {
  id: string;
  code: string;
  name: string;
  phone: string;
  email: string;
  side: Side;
  group: string;
  events: EventKey[];
  driverCard: boolean;
  channel: Channel;
  table: string;
  notes: string;
  /** Role on the day and personal message (guests added before these existed have neither). */
  honour?: string;
  greeting?: string;
  cardDelivered: boolean;
  sentAt: string | null;
  openedAt: string | null;
  openCount: number;
  rsvp: Rsvp;
  rsvpAt: string | null;
  rsvpNote: string;
  checkedInAt: string | null;
  createdAt: string;
  link: string;
  message: string;
  /** WhatsApp Business: the message id of the invitation, how far it got, and why it failed. */
  waMessageId?: string;
  waStatus?: 'accepted' | 'sent' | 'delivered' | 'read' | 'failed';
  waError?: string;
  /** The church invitation sent through WhatsApp Business, tracked apart from the traditional one. */
  waChurchMessageId?: string;
  waChurchStatus?: 'accepted' | 'sent' | 'delivered' | 'read' | 'failed';
  waChurchError?: string;
  /** The countdown reminder (not an invitation), tracked the same way. */
  waReminderMessageId?: string;
  waReminderStatus?: 'accepted' | 'sent' | 'delivered' | 'read' | 'failed';
  waReminderError?: string;
  waReminderSentAt?: string;
  waSentAt?: string;
  waReadAt?: string;
  /** Email invitation: when it was sent, or why the mail server refused it. */
  emailSentAt?: string;
  emailError?: string;
  /** Reminders to RSVP sent from the couple's own WhatsApp: the last one, and how many. */
  nudgedAt?: string;
  nudges?: number;
  /** When the couple thanked them after the wedding (their own WhatsApp or the Business number), and the Business send. */
  thankedAt?: string | null;
  waThanksStatus?: 'accepted' | 'sent' | 'delivered' | 'read' | 'failed';
  waThanksError?: string;
};

/** GET /api/admin/whatsapp: whether invitations can go out through WhatsApp Business. */
export type WhatsAppStatus = {
  ready: boolean;
  configured: boolean;
  autoSend?: boolean;
  problems?: string[];
  token?: { valid?: boolean; expiresAt?: string | null; error?: string };
  phone?: { display_phone_number?: string; verified_name?: string; quality_rating?: string; error?: string };
  template?: WhatsAppTemplate;
  /** The church-wedding template; `error` when it can't be read (e.g. not created yet). */
  churchTemplate?: WhatsAppTemplate & { error?: string };
  churchReady?: boolean;
  /** The countdown reminder template. */
  reminderTemplate?: WhatsAppTemplate & { error?: string };
  reminderReady?: boolean;
  /** The thank-you template, sent after the wedding to everyone on both lists. */
  thanksTemplate?: WhatsAppTemplate & { error?: string };
  thanksReady?: boolean;
  /** The message as the guest asked about (?guest=id) will read it. */
  preview?: string;
};
export type WhatsAppTemplate = {
  name: string;
  language: string;
  status: string;
  /** True when the template couldn't be read from Meta and the README layout is assumed. */
  fallback?: boolean;
  category: string;
  header: string;
  needsImage: boolean;
  body: string;
  footer: string;
  buttons: { type: string; text: string; url: string }[];
};
/** `by`: who did it (a planner's name, "Main login" or "Gate"); empty for guests' own actions. */
export type Activity = { at: string; type: string; guestId: string | null; name: string; extra: string; by?: string };
/** A planner's own sign-in (the password is never sent back). */
export type Planner = { id: string; name: string; at: string; lastAt: string | null };
/** A church invitation card made for a person or a group (no code: the church wedding is open). */
export type ChurchCard = {
  id: string;
  name: string;
  phone: string;
  sentAt: string | null;
  createdAt: string;
  message: string;
  /** Sends from the couple's WhatsApp Business number, and how far the last one got. */
  waMessageId?: string;
  waStatus?: 'accepted' | 'sent' | 'delivered' | 'read' | 'failed';
  waError?: string;
  /** When the couple thanked them after the wedding, and the Business send. */
  thankedAt?: string | null;
  waThanksStatus?: 'accepted' | 'sent' | 'delivered' | 'read' | 'failed';
  waThanksError?: string;
};
export type ChurchCardArt = { art: string; nameSlot: { top: number; maxSize: number; wrapAt?: number; fit?: number }; ink: string };

export type ChurchRsvp = {
  id: string;
  name: string;
  phone: string;
  email: string;
  attending: 'yes' | 'no';
  party: number;
  note: string;
  createdAt: string;
  updatedAt: string;
};

/** Everything the website editor can change (GET/PUT /api/admin/site). */
export type SiteSettings = {
  hero: { photo: string; note: string };
  story: StoryMoment[];
  gallery: GalleryPhoto[];
  registryUrl: string;
  giftsMessage: string;
  publicNotes: string[];
  rsvpBy: string;
  invitationArt: { church: string; trad: string };
  intro: { home: boolean; invite: boolean };
  /** Send the WhatsApp invitation as soon as a guest is added or imported. */
  waAutoSend?: boolean;
  /** The public church RSVP at /rsvp is taking replies. */
  churchRsvpOpen?: boolean;
  /** Script font for guests' names on the traditional card. */
  nameFont?: string;
  /** Read-only: the invite site, where the traditional card is served from. */
  inviteUrl?: string;
};

/** 'couple' is an admin session with the private budget unlocked. */
export type Role = 'admin' | 'couple' | 'checkin' | null;

/** One line of the private wedding budget (whole naira). */
export type BudgetItem = {
  id: string;
  category: string;
  item: string;
  vendor: string;
  estimate: number;
  actual: number;
  paid: number;
  due: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
};
/** Money received towards the wedding: what was promised, and what has actually arrived. */
export type BudgetFund = {
  id: string;
  source: string;
  from: string;
  phone?: string;
  pledged: number;
  received: number;
  date: string;
  notes: string;
  /** When the thank-you message went out, or '' if it hasn't. */
  thankedAt?: string;
  createdAt: string;
  updatedAt: string;
};
export type BudgetData = { settings: { total: number }; items: BudgetItem[]; funds: BudgetFund[]; categories: string[]; sources: string[] };

/** WhatsApp conversations (GET /api/admin/inbox and /api/admin/inbox/:thread). */
export type InboxMessage = {
  id: string;
  thread: string;
  dir: 'in' | 'out';
  type: string;
  text: string;
  at: string;
  name: string;
  status?: 'accepted' | 'sent' | 'delivered' | 'read' | 'failed';
  error?: string;
};
export type InboxThread = {
  thread: string;
  guestId: string | null;
  name: string;
  phone: string;
  unread: number;
  last: { dir: 'in' | 'out'; text: string; at: string };
  windowUntil: string | null;
};
export type InboxConversation = {
  thread: string;
  guest: Guest | null;
  name: string;
  phone: string;
  messages: InboxMessage[];
  windowUntil: string | null;
};

/** A message left for the couple on the public site, as visitors see it once approved. */
/** A photo or video from the day on the website. */
export type PublicMemory = {
  id: string;
  name: string;
  caption: string;
  kind: 'photo' | 'video';
  url: string;
  thumb: string;
  width: number;
  height: number;
  fromCouple: boolean;
  at: string;
};
/** The same upload as the desk sees it: waiting for approval, on the website or hidden. */
export type Memory = Omit<PublicMemory, 'at'> & {
  type: string;
  size: number;
  status: 'pending' | 'approved' | 'hidden';
  createdAt: string;
  reviewedAt: string | null;
};
export type PublicWish = { id: string; name: string; message: string; at: string };
/** The same message as the admin sees it, waiting for approval, shown or hidden. */
export type Wish = { id: string; name: string; message: string; status: 'pending' | 'approved' | 'hidden'; createdAt: string; reviewedAt: string | null };
/** The two invitations: the private traditional one (with the access card) and the church one (with the church card). */
export type InviteKind = 'trad' | 'church';
/** What a WhatsApp Business send carries: one of the invitations, or the countdown reminder. */
export type SendKind = InviteKind | 'reminder';
/** One WhatsApp Business send: a guest (or a church invitation's person or group) and which message. */
export type WaSend<G extends { id: string; name: string } = Guest> = { guest: G; kind: SendKind };
