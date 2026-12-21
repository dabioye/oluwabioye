// JSON API behind the two static sites. Firebase Hosting serves the pages and forwards
// /api/**, /media/** and /calendar/** here:
//  - public site (BASE_URL):  church wedding pages, /admin
//  - invite site (INVITE_URL): code entry, private invitations /i/CODE, access-card QR /c/CODE, gate /checkin
const express = require('express');
const crypto = require('crypto');
const QRCode = require('qrcode');

const cfg = require('./src/config');
const store = require('./src/store');
const content = require('./src/content');
const { weekday, longDate } = require('./src/dates');
const { parseCsv, toCsv } = require('./src/csv');
const whatsapp = require('./src/whatsapp');
const budget = require('./src/budget');
const backup = require('./src/backup');
const offlineGate = require('./src/offline-gate');
const email = require('./src/email');
const leads = require('./src/leads');
const wishes = require('./src/wishes');
const memories = require('./src/memories');
const churchCards = require('./src/church-cards');
const planners = require('./src/planners');
const actor = require('./src/actor');

const PORT = process.env.PORT || 3000;
const env = (k) => process.env[k] || '';
const BASE_URL = () => (env('BASE_URL') || `http://localhost:${PORT}`).replace(/\/$/, '');
const INVITE_URL = () => (env('INVITE_URL') || BASE_URL()).replace(/\/$/, '');
const hostOf = (u) => { try { return new URL(u).hostname; } catch { return ''; } };
// Read secrets lazily: on Firebase they are injected at request time.
let devSecret;
const SECRET = () => env('SESSION_SECRET') || (devSecret ||= crypto.randomBytes(32).toString('hex'));

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);
app.use(express.json({ limit: '2mb', verify: (req, res, buf) => { req.rawBody = buf; } }));
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'same-origin');
  // API answers are personal unless a route says otherwise, so the Firebase CDN must not cache them.
  res.set('Cache-Control', 'private, no-store');
  next();
});

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---------- sessions ----------
// Firebase Hosting strips every cookie except one named "__session", so that's the name we use.
const COOKIE = '__session';
const sign = (v) => crypto.createHmac('sha256', SECRET()).update(v).digest('base64url');
// A planner's sessions carry their id after the role ("admin~3f9a…"), so the feed can name them and the couple
// can end their access by removing them. Sessions from the main password and gate PIN carry no id.
function issue(req, res, role, days, who = req.session?.who || '') {
  const exp = Date.now() + days * 864e5;
  const val = `${who ? `${role}~${who}` : role}.${exp}`;
  const secure = req.secure || BASE_URL().startsWith('https');
  res.cookie(COOKIE, `${val}.${sign(val)}`, { httpOnly: true, sameSite: 'lax', secure, maxAge: days * 864e5, path: '/' });
}
function readCookie(req) {
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`).exec(req.headers.cookie || '');
  if (!m) return null;
  const [val, exp, sig] = decodeURIComponent(m[1]).split('.');
  if (!val || !exp || !sig) return null;
  const expect = sign(`${val}.${exp}`);
  if (sig.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return null;
  if (Date.now() > Number(exp)) return null;
  const [role, who = ''] = val.split('~');
  return { role, who };
}
const roleOf = (req) => req.session?.role || null;
// Planner sessions only: true when signed in with a planner's own password.
const isPlanner = (req) => !!req.session?.who;
// 'couple' is an admin session with the private budget unlocked (it has its own passcode).
const isAdmin = (req) => ['admin', 'couple'].includes(roleOf(req));
const isCouple = (req) => roleOf(req) === 'couple';
const isStaff = (req) => ['admin', 'couple', 'checkin'].includes(roleOf(req));
const needAdmin = (req, res, next) => (isAdmin(req) ? next() : res.status(401).json({ error: 'Sign in again' }));
const needCouple = (req, res, next) => (isCouple(req) ? next() : res.status(isAdmin(req) ? 403 : 401).json({ error: isAdmin(req) ? 'Enter the budget passcode' : 'Sign in again' }));
const needStaff = (req, res, next) => (isStaff(req) ? next() : res.status(401).json({ error: 'Sign in again' }));
// Every request: who is signed in (a removed planner's session stops working), and who to name in the activity feed.
app.use(wrap(async (req, res, next) => {
  const s = readCookie(req);
  const p = s?.who ? await planners.byId(s.who) : null;
  req.session = s && (!s.who || p) ? { ...s, name: p?.name || '' } : null;
  const by = !req.session ? '' : req.session.name || (req.session.role === 'checkin' ? 'Gate' : 'Main login');
  actor.run(by, next);
}));
const safeEq = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(String(a)).digest(), crypto.createHash('sha256').update(String(b)).digest());

// Small per-instance limiter for password and PIN attempts.
const hits = new Map();
function limit(max, windowMs) {
  return (req, res, next) => {
    const key = req.ip + req.path;
    const t = Date.now();
    const h = (hits.get(key) || []).filter((x) => t - x < windowMs);
    h.push(t);
    hits.set(key, h);
    if (hits.size > 5000) hits.clear();
    if (h.length > max) return res.status(429).json({ error: 'Too many attempts. Please wait a minute and try again.' });
    next();
  };
}

// Invitation codes can be typed in by hand, so wrong codes are counted per visitor in the store
// (shared by every function instance). Right codes never count, so guests are not slowed down.
const CODE_MISSES = { max: 10, windowMs: 15 * 60e3 };
const missKey = (req) => 'code-' + crypto.createHash('sha256').update(`${SECRET()}|${req.ip}`).digest('hex').slice(0, 32);
const TOO_MANY = 'Too many codes tried. Please wait 15 minutes, or message Busayo or Hope for your link.';
async function lookupCode(req, raw) {
  const key = missKey(req);
  if ((await store.attempts(key)) >= CODE_MISSES.max) return { limited: true };
  const g = await store.byCode(raw);
  if (!g) await store.addAttempt(key, CODE_MISSES.windowMs);
  return { guest: g };
}

// ---------- helpers ----------
const inviteLink = (g) => `${INVITE_URL()}/i/${g.code}`;
const qrSvg = (text) => QRCode.toString(text, { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#0f1a2e', light: '#f5eee2' } });
const churchOnly = (g) => !g.events.includes('trad');
// The invitation follows the events ticked: church only gets the church message (the church wedding is open
// to all, so no private link), traditional only the private invitation, and both a message naming both.
const message = async (g) =>
  churchOnly(g)
    ? churchMessage(g.name)
    : (g.events.includes('church') ? cfg.bothMessage : cfg.inviteMessage)
        .replaceAll('{name}', g.name).replaceAll('{link}', inviteLink(g)).replaceAll('{weekday}', weekday()).replaceAll('{rsvpBy}', longDate(cfg.rsvpBy));
const publicGuest = async (g) => ({ ...g, link: inviteLink(g), message: await message(g) });
// What a guest sees about themselves on their invitation.
const inviteGuest = (g) => ({ name: g.name, code: g.code, events: g.events, rsvp: g.rsvp, rsvpNote: g.rsvpNote, driverCard: !!g.driverCard, honour: g.honour || '', greeting: g.greeting || '' });
// The church invitation points to the website (the church wedding is open to all), not the private link.
// The countdown reminder counts the days to the ceremony like the website's countdown, says what the guest's day
// holds, and links guests of the traditional wedding to their invitation (and access card) through the website.
whatsapp.setValues(async (g, kind) => {
  const v = {
    name: g.name, first: g.name.split(/\s+/)[0], code: g.code, link: kind === 'church' ? BASE_URL() : inviteLink(g),
    rsvpBy: longDate((await content.current()).rsvpBy),
  };
  if (kind !== 'reminder') return v;
  const trad = g.events.includes('trad');
  return {
    ...v,
    countdown: countdown(),
    details: cfg.reminderDetails[trad ? (g.events.includes('church') ? 'both' : 'trad') : 'church'],
    link: trad ? `${BASE_URL()}/i/${g.code}` : `${BASE_URL()}/?from=reminder`,
  };
});
/** Time left to the ceremony as the website's countdown shows it, in words ('' once it has started). */
function countdown(now = Date.now()) {
  const ms = new Date(cfg.events.church.startsAt).getTime() - now;
  if (ms <= 0) return '';
  const days = Math.floor(ms / 86400e3);
  return days > 1 ? `${days} days` : days === 1 ? '1 day' : 'less than a day';
}
whatsapp.setInboxLink((thread) => `${BASE_URL()}/admin/inbox?thread=${encodeURIComponent(thread)}`);
// Guests' personalised cards for sends that don't come from the desk, drawn on the server the same way.
// The card artwork is an upload (/media/…), a built-in file on a site (/img/…: the invite site's traditional
// card, the public site's church card) or a full URL.
const artwork = new Map(); // src -> { at, buf }
async function cardArtwork(src, site = INVITE_URL()) {
  const hit = artwork.get(src);
  if (hit && Date.now() - hit.at < 10 * 60e3) return hit.buf;
  let buf;
  if (src.startsWith('/media/')) buf = (await store.readMedia(src.slice('/media/'.length)))?.buf;
  else {
    const r = await fetch(src.startsWith('/') ? `${site}${src}` : src, { signal: AbortSignal.timeout(15_000) });
    if (r.ok) buf = Buffer.from(await r.arrayBuffer());
  }
  if (!buf?.length) throw new Error('the invitation card image couldn’t be loaded');
  artwork.set(src, { at: Date.now(), buf });
  return buf;
}
const guestCard = async (g, kind = 'trad') => {
  const c = await content.current();
  const { renderCard } = require('./src/card'); // loads the image library only when a card is needed
  if (kind === 'church') {
    const cc = cfg.churchCard;
    return renderCard({ image: await cardArtwork(cc.art, BASE_URL()), name: g.name, nameSlot: cc.nameSlot, ink: cc.ink, font: c.nameFont });
  }
  return renderCard({
    image: await cardArtwork(c.invitationArt?.trad || cfg.invitationArt.trad),
    name: g.name,
    code: g.code,
    nameSlot: cfg.invitationArt.nameSlot,
    codeSlot: cfg.invitationArt.codeSlot,
    font: c.nameFont,
  });
};
whatsapp.setCardMaker(guestCard);
// Email invitations: the traditional card goes with them for guests invited to the traditional wedding;
// church-only guests are pointed to the website instead of a private invitation.
const emailInvite = async (g) =>
  email.sendInvite(g, { text: await message(g), link: churchOnly(g) ? BASE_URL() : inviteLink(g), card: churchOnly(g) ? null : guestCard(g) });
const autoEmail = async () => email.configured() && !!(await content.current()).waAutoSend;
// Each guest is sent one WhatsApp template per event they are invited to (traditional, church), as { guest, kind },
// for the invitations not sent yet whose template is approved. Until the church template is approved, church
// invitations go from the desk by hand.
async function forTemplate(guests) {
  const ok = { trad: await whatsapp.ready('trad'), church: await whatsapp.ready('church') };
  return guests.flatMap((g) => whatsapp.pending(g).filter((k) => ok[k]).map((kind) => ({ guest: g, kind })));
}
// Auto-send the WhatsApp invitation when a guest is added or imported, if turned on in Edit website.
const autoSend = async () => whatsapp.configured() && !!(await content.current()).waAutoSend && !(await whatsapp.needsCard().catch(() => true));
const onPublicHost = (req) => !!env('INVITE_URL') && hostOf(INVITE_URL()) !== hostOf(BASE_URL()) && req.hostname === hostOf(BASE_URL());

// ---------- public ----------
// Uploaded photos. Ids are random and never reused, so the CDN can cache them for a year.
app.get('/media/:id', wrap(async (req, res) => {
  const id = String(req.params.id);
  if (!/^[a-f0-9]{20}\.(jpg|png|webp)$/.test(id)) return res.sendStatus(404);
  const m = await store.readMedia(id);
  if (!m) return res.sendStatus(404);
  res.set('Cache-Control', 'public, max-age=31536000, immutable').type(id.split('.').pop()).send(m.buf);
}));

// Editable content for the public pages (couple photo, story, gallery, registry…). Cached briefly at the CDN.
app.get('/api/content', wrap(async (req, res) => {
  res.set('Cache-Control', 'public, max-age=30, s-maxage=60');
  res.json(content.publicView(await content.current()));
}));

app.get('/calendar/:key.ics', (req, res) => {
  const ev = cfg.events[req.params.key];
  // The traditional wedding is private: its calendar file is only offered from the invite site.
  if (!ev || (ev.key === 'trad' && onPublicHost(req))) return res.sendStatus(404);
  const start = new Date(ev.startsAt);
  const end = new Date(start.getTime() + 3 * 3600e3);
  const f = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//SD Wedding//EN', 'BEGIN:VEVENT',
    `UID:${ev.key}-${cfg.date}@sarahanddamilare`, `DTSTAMP:${f(new Date())}`, `DTSTART:${f(start)}`, `DTEND:${f(end)}`,
    `SUMMARY:${cfg.couple.bride} & ${cfg.couple.groom} · ${ev.name}`,
    `LOCATION:${[ev.venue, ev.venueLine2, ev.address].join(', ').replace(/,/g, '\\,')}`,
    `URL:${ev.key === 'trad' ? INVITE_URL() : BASE_URL()}`, 'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n');
  res.type('text/calendar').set('Content-Disposition', `attachment; filename="${ev.key}.ics"`).send(ics);
});

// Church RSVP at /rsvp: who is expected in church (open or closed in Edit website).
app.post('/api/rsvp', limit(10, 60_000), wrap(async (req, res) => {
  if ((await content.current()).churchRsvpOpen === false) return res.status(410).json({ error: 'RSVP is closed.' });
  if (req.body.website) return res.json({ ok: true }); // bot trap
  try { res.json(await store.savePublicRsvp(req.body)); } catch (e) { res.status(400).json({ error: e.message }); }
}));

// Wishes for the couple: anyone can leave one; it shows on the site once an admin approves it.
app.get('/api/wishes', wrap(async (req, res) => {
  // Browsers always ask again (so an approved wish shows on the next visit); the CDN keeps it for a minute.
  res.set('Cache-Control', 'public, max-age=0, s-maxage=60');
  res.json({ wishes: await wishes.approved() });
}));
app.post('/api/wishes', limit(5, 10 * 60e3), wrap(async (req, res) => {
  if (req.body.website) return res.json({ ok: true }); // bot trap
  const { wish, error } = await wishes.add(req.body);
  if (error) return res.status(400).json({ error });
  await store.logActivity('wish', { id: null, name: wish.name });
  res.json({ ok: true });
}));

// Photos and videos from the day. Anyone with the link can share them; a guest's upload waits for the couple's approval.
// The browser sends the file straight to storage (the URL from POST), then says it's done with a small preview.
app.get('/api/memories', wrap(async (req, res) => {
  res.set('Cache-Control', 'public, max-age=0, s-maxage=60');
  res.json({ memories: await memories.approved() });
}));
app.post('/api/memories', limit(60, 10 * 60e3), wrap(async (req, res) => {
  if (req.body.website) return res.status(400).json({ error: 'Please try again.' }); // bot trap
  const r = await memories.start(req.body, { couple: isAdmin(req) && !isPlanner(req), trusted: isAdmin(req), origin: new URL(BASE_URL()).origin });
  if (r.error) return res.status(400).json({ error: r.error });
  res.json({ id: r.memory.id, key: r.memory.key, uploadUrl: r.uploadUrl });
}));
const ownUpload = async (req, res) => {
  const m = await memories.byId(req.params.id);
  const key = String(req.body?.key || req.query.k || '');
  if (!m || !key || !safeEq(key, m.key)) { res.status(404).json({ error: 'That upload has expired. Please try again.' }); return null; }
  return m;
};
// A small JPEG preview drawn by the browser, kept with the other uploaded images.
async function savePreview(dataUrl) {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) return '';
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length > 600 * 1024 || buf[0] !== 0xff || buf[1] !== 0xd8) return '';
  return '/media/' + (await store.saveMedia(buf, 'image/jpeg'));
}
app.post('/api/memories/:id/done', limit(60, 10 * 60e3), wrap(async (req, res) => {
  const m = await ownUpload(req, res); if (!m) return;
  const r = await memories.finish(m, m.status === 'uploading' ? await savePreview(req.body.thumb) : '');
  if (r.error) return res.status(400).json({ error: r.error });
  if (r.memory.status === 'pending') await store.logActivity('memory', { id: null, name: r.memory.name });
  res.json({ ok: true, status: r.memory.status });
}));
// Local stand-in for the storage bucket (STORE=json): the upload itself, and reading a file back with its token.
if (memories.files.kind === 'local') {
  app.put('/api/memories/:id/upload', wrap(async (req, res) => {
    const m = await ownUpload(req, res); if (!m) return;
    if (m.status !== 'uploading') return res.status(409).json({ error: 'Already uploaded' });
    await memories.files.write(m.path, req);
    res.json({ ok: true });
  }));
  app.get('/api/memories/:id/file', wrap(async (req, res) => {
    const m = await memories.byId(req.params.id);
    if (!m?.token || !safeEq(String(req.query.t || ''), m.token)) return res.sendStatus(404);
    res.set('Cache-Control', 'private, max-age=3600').type(m.type).sendFile(memories.files.localPath(m.path));
  }));
}

// ---------- private invitations ----------
// Code entry on the invite site's front page.
app.post('/api/invite/lookup', wrap(async (req, res) => {
  const r = await lookupCode(req, req.body.code);
  if (r.limited) return res.status(429).json({ error: TOO_MANY });
  if (!r.guest) return res.status(404).json({ error: 'We couldn’t find that code. Check the message you received, or contact Busayo or Hope.' });
  res.json({ code: r.guest.code });
}));

app.get('/api/invite/:code', wrap(async (req, res) => {
  const r = await lookupCode(req, req.params.code);
  if (r.limited) return res.status(429).json({ error: TOO_MANY });
  let g = r.guest;
  if (!g) return res.status(404).json({ error: 'This link doesn’t match an invitation. Please check the link you received, or contact Busayo or Hope.' });
  if (!isStaff(req)) g = (await store.markOpened(g)) || g;
  res.json({
    guest: inviteGuest(g),
    qrSvg: await qrSvg(`${INVITE_URL()}/c/${g.code}`),
    invite: content.inviteView(await content.current()),
    publicUrl: BASE_URL(),
  });
}));

app.post('/api/invite/:code/rsvp', limit(20, 60_000), wrap(async (req, res) => {
  const g = await store.byCode(req.params.code);
  if (!g) return res.status(404).json({ error: 'This link doesn’t match an invitation.' });
  const response = req.body.response === 'no' ? 'no' : 'yes';
  const note = String(req.body.note || '').trim().slice(0, 500);
  const updated = await store.setRsvp(g, response, note);
  // The note (and every decline) also comes to the couple's inbox, with an alert on their phone.
  if (note || response === 'no') await whatsapp.rsvpToInbox(g, response, note);
  res.json({ guest: inviteGuest(updated) });
}));

// ---------- "Let us create your own event site" enquiries ----------
// Saved first (so none are lost if email fails), then emailed to the team.
app.post('/api/leads', limit(5, 10 * 60e3), wrap(async (req, res) => {
  if (req.body.website) return res.json({ ok: true }); // bot trap
  const { lead, error } = leads.clean(req.body);
  if (error) return res.status(400).json({ error });
  const saved = await store.addLead(lead);
  const mail = await email.sendLead(saved, leads.eventName(saved));
  if (!mail.ok) console.error('Enquiry email failed:', mail.error);
  await store.logActivity('lead', { id: null, name: saved.name }, leads.eventName(saved));
  res.json({ ok: true });
}));

// ---------- staff sign-in ----------
app.get('/api/session', (req, res) => res.json({ role: roleOf(req), name: req.session?.name || null, planner: isPlanner(req) }));
// Sign-in attempts per minute per visitor (raised only by the browser tests, which sign in often).
// The main password, or a planner's own password, opens the desk; the gate also takes the PIN.
app.post('/api/login', limit(Number(env('LOGIN_LIMIT')) || 8, 60_000), wrap(async (req, res) => {
  const kind = req.body.kind === 'checkin' ? 'checkin' : 'admin';
  const given = String(req.body.password || '');
  const pw = env('ADMIN_PASSWORD');
  const pin = env('CHECKIN_PIN');
  const role = kind === 'admin' ? 'admin' : 'checkin';
  const days = kind === 'admin' ? 30 : 3;
  if ((pw && safeEq(given, pw)) || (kind === 'checkin' && pin && safeEq(given, pin))) {
    issue(req, res, role, days, '');
    return res.json({ role, name: null });
  }
  const p = given ? await planners.check(given) : null;
  if (p) {
    issue(req, res, role, days, p.id);
    return res.json({ role, name: p.name });
  }
  if (kind === 'admin' && !pw) return res.status(503).json({ error: 'ADMIN_PASSWORD isn’t set on the server yet.' });
  res.status(401).json({ error: kind === 'admin' ? 'That password didn’t work.' : 'That PIN didn’t work.' });
}));
app.post('/api/logout', (req, res) => {
  res.clearCookie(COOKIE, { path: '/' });
  res.json({ ok: true });
});

// ---------- WhatsApp Cloud API webhook (delivery / read receipts). Works on either domain. ----------
app.get('/api/whatsapp/webhook', (req, res) => {
  const challenge = whatsapp.verifyChallenge(req.query);
  challenge !== null ? res.type('text/plain').send(challenge) : res.sendStatus(403);
});
app.post('/api/whatsapp/webhook', wrap(async (req, res) => {
  if (!whatsapp.signatureOk(req.rawBody || Buffer.alloc(0), req.get('x-hub-signature-256'))) return res.sendStatus(401);
  await whatsapp.handleWebhook(req.body || {});
  res.sendStatus(200);
}));

// ---------- admin ----------
const api = express.Router();
api.use(needAdmin);
// The day's backup is made on the first admin request of the day (awaited: a Cloud Function may stop work
// left running after its response). It never blocks the request if it fails.
api.use(wrap(async (req, res, next) => { await backup.daily(); next(); }));
const guestOr404 = async (req, res) => {
  const g = await store.byId(req.params.id);
  if (!g) res.status(404).json({ error: 'Guest not found' });
  return g;
};
api.get('/guests', wrap(async (req, res) => {
  const [guests, activity] = await Promise.all([store.all(), store.activity(80)]);
  // The desk is the private invitations: public church RSVPs and wishes have their own pages.
  const own = activity.filter((x) => !['church', 'wish'].includes(x.type)).slice(0, 60);
  res.json({ guests: await Promise.all(guests.map(publicGuest)), activity: own, baseUrl: BASE_URL(), inviteUrl: INVITE_URL() });
}));
api.post('/guests', wrap(async (req, res) => {
  let g;
  try { g = await store.create(req.body); } catch (e) { return res.status(400).json({ error: e.message }); }
  let whatsappResult = null;
  const items = whatsapp.eligible(g) && (await autoSend()) ? await forTemplate([g]) : [];
  if (items.length) {
    const results = [];
    for (const it of items) results.push(await whatsapp.sendInvite(it.guest, null, it.kind));
    const bad = results.filter((r) => !r.ok);
    whatsappResult = { ok: !bad.length, id: results[0].id, sent: results.length - bad.length, error: bad.map((r) => r.error).join('; ') };
  }
  // An email address, when given, gets the invitation by email too.
  const emailResult = email.eligible(g) && (await autoEmail()) ? await emailInvite(g) : null;
  res.json({ ...(await publicGuest((await store.byId(g.id)) || g)), whatsapp: whatsappResult, email: emailResult });
}));
api.patch('/guests/:id', wrap(async (req, res) => {
  const g = await store.update(req.params.id, req.body);
  g ? res.json(await publicGuest(g)) : res.status(404).json({ error: 'Guest not found' });
}));
api.delete('/guests/:id', wrap(async (req, res) => res.json({ ok: await store.remove(req.params.id) })));
// Change several guests at once (from the desk's selection). Only the events they are invited to, for now.
api.post('/guests/bulk', wrap(async (req, res) => {
  const ids = Array.isArray(req.body.ids) ? [...new Set(req.body.ids.map(String))].slice(0, 1000) : [];
  const events = Array.isArray(req.body.events) ? req.body.events.filter((e) => ['church', 'trad'].includes(e)) : [];
  if (!ids.length || !events.length) return res.status(400).json({ error: 'Choose guests and at least one event.' });
  const updated = [];
  for (const id of ids) {
    const g = await store.update(id, { events });
    if (g) updated.push(await publicGuest(g));
  }
  res.json({ guests: updated });
}));
api.post('/guests/:id/sent', wrap(async (req, res) => {
  const g = await guestOr404(req, res); if (!g) return;
  res.json(await publicGuest(req.body.sent === false ? await store.unmarkSent(g) : await store.markSent(g, req.body.via)));
}));
// A reminder to RSVP, sent from the couple's own WhatsApp; recorded so the desk knows who was reminded and when.
api.post('/guests/:id/nudged', wrap(async (req, res) => {
  const g = await guestOr404(req, res); if (!g) return;
  res.json(await publicGuest(await store.setWa(g.id, { nudgedAt: new Date().toISOString(), nudges: (g.nudges || 0) + 1 }, 'nudged', '')));
}));
// A thank-you after the wedding, sent from the couple's own WhatsApp; recorded so it isn't sent twice.
// `thanked: false` clears it.
api.post('/guests/:id/thanked', wrap(async (req, res) => {
  const g = await guestOr404(req, res); if (!g) return;
  const undo = req.body.thanked === false;
  res.json(await publicGuest(await store.setWa(g.id, { thankedAt: undo ? null : new Date().toISOString() }, undo ? null : 'thanked', '')));
}));
// The thank-you from the WhatsApp Business number (once its template is approved): one person, sent once to their
// number, recorded on every record they have on either list. Body: { guests: [ids], cards: [ids] }.
api.post('/thanks/whatsapp', wrap(async (req, res) => {
  const ids = (k) => (Array.isArray(req.body[k]) ? req.body[k].slice(0, 5).map(String) : []);
  const gs = (await Promise.all(ids('guests').map((id) => store.byId(id)))).filter(Boolean);
  const cs = (await Promise.all(ids('cards').map((id) => churchCards.byId(id)))).filter(Boolean);
  const who = gs[0] || cs[0];
  if (!who) return res.status(404).json({ error: 'They’re no longer on either list' });
  const r = await whatsapp.sendThanks(who);
  const at = new Date().toISOString();
  for (const g of gs)
    await (r.ok
      ? store.setWa(g.id, { waThanksMessageId: r.id, waThanksStatus: 'accepted', waThanksError: '', waThanksSentAt: at, thankedAt: g.thankedAt || at }, 'thanked', 'WhatsApp Business')
      : store.setWa(g.id, { waThanksStatus: 'failed', waThanksError: String(r.error).slice(0, 300) }, null, ''));
  for (const c of cs) await churchCards.recordThanks(c, r);
  res.status(r.ok ? 200 : 502).json(r);
}));
// What the approved thank-you template will say, for the preview before sending.
api.get('/thanks/whatsapp', wrap(async (req, res) => res.json({ preview: await whatsapp.previewThanks(String(req.query.name || 'Tope Omidiji').slice(0, 80)) })));
// Backups: the daily copies kept, and a download of one (or of everything as it is now). The budget is
// left out unless the budget is unlocked.
// Planner sign-ins: only the couple (main password) can see, add or remove them, never a planner.
const notPlanner = (req, res, next) => (isPlanner(req) ? res.status(403).json({ error: 'Only Sarah and Damilare can manage planner sign-ins.' }) : next());
api.get('/planners', notPlanner, wrap(async (req, res) => res.json({ planners: await planners.list() })));
api.post('/planners', notPlanner, limit(20, 60_000), wrap(async (req, res) => {
  try {
    const p = await planners.add(req.body.name, req.body.password);
    await store.logActivity('planner', { name: p.name }, 'added');
    res.json(p);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
}));
api.delete('/planners/:id', notPlanner, wrap(async (req, res) => {
  const p = await planners.byId(req.params.id);
  if (!p || !(await planners.remove(p.id))) return res.status(404).json({ error: 'Not found' });
  await store.logActivity('planner', { name: p.name }, 'removed');
  res.json({ ok: true });
}));
api.get('/backups', wrap(async (req, res) => res.json({ days: await backup.list(), keep: backup.KEEP })));
api.get('/backup.json', wrap(async (req, res) => {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(req.query.day || '') ? req.query.day : '';
  const snap = day ? await backup.read(day) : await backup.snapshot({ withBudget: isCouple(req) });
  if (!snap) return res.status(404).json({ error: 'There’s no copy for that day' });
  if (!isCouple(req)) delete snap.budget;
  res.set('Content-Disposition', `attachment; filename="wedding-backup-${day || snap.at.slice(0, 10)}.json"`).json(snap);
}));
api.post('/guests/:id/rsvp', wrap(async (req, res) => {
  const g = await guestOr404(req, res); if (!g) return;
  const r = ['yes', 'no', 'pending'].includes(req.body.rsvp) ? req.body.rsvp : 'pending';
  res.json(await publicGuest(await store.setRsvp(g, r, req.body.note ?? g.rsvpNote)));
}));
api.post('/guests/:id/checkin', wrap(async (req, res) => {
  const g = await guestOr404(req, res); if (!g) return;
  req.body.undo ? await store.undoCheckIn(g) : await store.checkIn(g);
  res.json(await publicGuest(await store.byId(g.id)));
}));
api.post('/import', wrap(async (req, res) => {
  const rows = parseCsv(String(req.body.csv || ''));
  const existing = await store.all();
  const seen = new Set(existing.map((g) => `${g.name.toLowerCase()}|${g.phone || ''}`));
  let added = 0;
  const skipped = [];
  const created = [];
  for (const r of rows) {
    if (!r.name) continue;
    const key = `${r.name.toLowerCase()}|${r.phone || ''}`;
    if (seen.has(key)) { skipped.push(r.name); continue; }
    seen.add(key);
    created.push(await store.create(r));
    added++;
  }
  const auto = created.some(whatsapp.eligible) && (await autoSend());
  const sendable = auto ? await forTemplate(created.filter(whatsapp.eligible)) : [];
  const whatsappResult = sendable.length ? await whatsapp.sendMany(sendable) : null;
  let emailResult = null;
  const toEmail = created.filter(email.eligible);
  if (toEmail.length && (await autoEmail())) {
    const rs = [];
    for (const g of toEmail) rs.push(await emailInvite(g)); // one at a time: mail servers dislike bursts
    emailResult = { sent: rs.filter((r) => r.ok).length, failed: rs.filter((r) => !r.ok).map((r) => r.error) };
  }
  res.json({ added, skipped, whatsapp: whatsappResult, email: emailResult });
}));
// ?invited=trad|church|both keeps only guests with that invitation (reception only, church only, or both).
const invitedTo = (g) => (g.events.includes('trad') ? (g.events.includes('church') ? 'both' : 'trad') : g.events.includes('church') ? 'church' : 'none');
const INVITED_FILE = { trad: 'reception-only', church: 'church-only', both: 'church-and-reception', none: 'no-invitation' };
api.get('/export.csv', wrap(async (req, res) => {
  const want = Object.hasOwn(INVITED_FILE, String(req.query.invited)) ? String(req.query.invited) : '';
  const all = (await store.all()).filter((g) => !want || invitedTo(g) === want);
  const file = want ? `guests-${INVITED_FILE[want]}.csv` : 'traditional-guests.csv';
  res.type('text/csv').set('Content-Disposition', `attachment; filename="${file}"`).send(toCsv(all.map((g) => ({ ...g, link: inviteLink(g), events: g.events.join(' ') }))));
}));
// Public church RSVPs (/rsvp), kept apart from the private invitations on the desk.
api.get('/church', wrap(async (req, res) => res.json({ church: await store.publicRsvps() })));
api.get('/church.csv', wrap(async (req, res) => {
  const rows = await store.publicRsvps();
  res.type('text/csv').set('Content-Disposition', 'attachment; filename="church-rsvps.csv"')
    .send(toCsv(rows, ['name', 'phone', 'email', 'attending', 'party', 'note', 'createdAt', 'updatedAt']));
}));
api.delete('/church/:id', wrap(async (req, res) => res.json({ ok: await store.removePublicRsvp(req.params.id) })));
// Church invitation cards for people and groups (no code: the church wedding is open to all).
const churchMessage = async (name) =>
  cfg.churchMessage.replaceAll('{name}', name).replaceAll('{weekday}', weekday()).replaceAll('{link}', BASE_URL())
    .replaceAll('{rsvp}', (await content.current()).churchRsvpOpen === false ? '' : `\nLet us know you’re coming: ${BASE_URL()}/rsvp`);
const withMessage = async (c) => ({ ...c, message: await churchMessage(c.name) });
api.get('/church-cards', wrap(async (req, res) => {
  const cards = await Promise.all((await churchCards.all()).map(withMessage));
  res.json({ cards, card: cfg.churchCard });
}));
api.post('/church-cards', wrap(async (req, res) => {
  const list = Array.isArray(req.body.cards) ? req.body.cards.slice(0, 300) : [req.body];
  const { cards, error } = await churchCards.add(list);
  if (error) return res.status(400).json({ error });
  res.json({ cards: await Promise.all(cards.map(withMessage)) });
}));
api.patch('/church-cards/:id', wrap(async (req, res) => {
  const c = await churchCards.update(req.params.id, req.body);
  c ? res.json(await withMessage(c)) : res.status(404).json({ error: 'That invitation is gone' });
}));
api.delete('/church-cards/:id', wrap(async (req, res) => res.json({ ok: await churchCards.remove(req.params.id) })));
// What the church template will say to one of them, for the preview before sending.
api.get('/church-cards/:id/whatsapp', wrap(async (req, res) => {
  const c = await churchCards.byId(req.params.id);
  if (!c) return res.status(404).json({ error: 'That invitation is gone' });
  res.json({ preview: await whatsapp.previewChurchCard(c).catch(() => '') });
}));
// Send one from the couple's WhatsApp Business number with the church template; the body may be their card (JPEG).
api.post('/church-cards/:id/whatsapp', express.raw({ type: 'image/jpeg', limit: '4mb' }), wrap(async (req, res) => {
  const c = await churchCards.byId(req.params.id);
  if (!c) return res.status(404).json({ error: 'That invitation is gone' });
  const r = await whatsapp.sendChurchCard(c, Buffer.isBuffer(req.body) && req.body.length ? req.body : null);
  const saved = await churchCards.recordSend(c, r);
  res.status(r.ok ? 200 : 400).json({ ...r, card: await withMessage(saved) });
}));
whatsapp.setOtherStatus((st) => churchCards.applyStatus(st, whatsapp.RANK));
api.get('/qr/:id.svg', wrap(async (req, res) => {
  const g = await store.byId(req.params.id);
  if (!g) return res.sendStatus(404);
  res.type('image/svg+xml').send(await qrSvg(`${INVITE_URL()}/c/${g.code}`));
}));
api.get('/site', wrap(async (req, res) => res.json({ ...(await content.current()), inviteUrl: INVITE_URL() })));
api.put('/site', wrap(async (req, res) => res.json(await content.save(req.body))));
api.post('/media', express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '1mb' }), wrap(async (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Send a JPEG, PNG or WebP image under 1 MB.' });
  const id = await store.saveMedia(req.body, req.get('content-type'));
  res.json({ url: '/media/' + id });
}));
api.get('/whatsapp', wrap(async (req, res) => {
  const [s, c] = await Promise.all([whatsapp.status(), content.current()]);
  const g = s.configured && req.query.guest ? await store.byId(String(req.query.guest)) : null;
  if (g) s.preview = await whatsapp.preview(g, req.query.kind).catch(() => '');
  res.json({ ...s, autoSend: !!c.waAutoSend });
}));
// One guest's invitation (?kind=church for the church one); the body may be their card (JPEG) for templates
// that start with an image. Sending again resends it.
api.post('/guests/:id/whatsapp', express.raw({ type: 'image/jpeg', limit: '4mb' }), wrap(async (req, res) => {
  const g = await guestOr404(req, res); if (!g) return;
  const r = await whatsapp.sendInvite(g, Buffer.isBuffer(req.body) && req.body.length ? req.body : null, req.query.kind);
  res.status(r.ok ? 200 : 400).json({ ...r, guest: await publicGuest(await store.byId(g.id)) });
}));
// Send to every WhatsApp guest who hasn't had an API invite yet (150 per call; the page repeats until done).
// With a card template, the server draws each guest's card.
api.post('/whatsapp/send-pending', wrap(async (req, res) => {
  const wa = await whatsapp.status();
  if (!wa.configured) return res.status(400).json({ error: 'WhatsApp API is not set up yet.' });
  if (!wa.ready) return res.status(409).json({ error: (wa.problems || []).join(' ') || 'WhatsApp is not ready to send invitations.' });
  if (await whatsapp.needsCard()) return res.status(409).json({ error: 'This template needs each guest’s card. Send from the invitation desk.' });
  const failed = ({ guest, kind }) => guest[kind === 'church' ? 'waChurchStatus' : 'waStatus'] === 'failed';
  const pending = (await forTemplate(await store.all())).filter((it) => !failed(it) || req.body.retryFailed);
  const batch = pending.slice(0, 150);
  const r = await whatsapp.sendMany(batch);
  res.json({ ...r, remaining: pending.length - batch.length });
}));
// Email: whether it is set up, and sending one guest their invitation by email.
api.get('/email', (req, res) => res.json({ configured: email.configured(), from: email.configured() ? email.from() : '' }));
api.get('/leads', wrap(async (req, res) => res.json({ leads: await store.leads(), sentTo: email.configured() ? email.leadTo() : '' })));
api.post('/guests/:id/email', wrap(async (req, res) => {
  const g = await guestOr404(req, res); if (!g) return;
  const r = await emailInvite(g);
  res.status(r.ok ? 200 : 400).json({ ...r, guest: await publicGuest(await store.byId(g.id)) });
}));
// Inbox: guests' WhatsApp replies, and free-text answers while their 24-hour window is open.
api.get('/inbox', wrap(async (req, res) => {
  const threads = new Map();
  for (const m of await store.messages({ limit: 2000 })) {
    const t = threads.get(m.thread) || { thread: m.thread, guestId: m.guestId, name: m.name, phone: m.phone, unread: 0, last: null, windowUntil: null };
    if (m.dir === 'in') {
      t.name = m.name;
      t.windowUntil = whatsapp.windowUntil([m]);
      if (!m.read) t.unread++;
    }
    t.last = { dir: m.dir, text: m.text, at: m.at };
    threads.set(m.thread, t);
  }
  res.json({ threads: [...threads.values()].sort((a, b) => b.last.at.localeCompare(a.last.at)), configured: whatsapp.configured() });
}));
api.get('/inbox/:thread', wrap(async (req, res) => {
  const thread = req.params.thread;
  const messages = await store.messages({ thread });
  const g = thread.startsWith('p:') ? null : await store.byId(thread);
  if (!messages.length && !g) return res.status(404).json({ error: 'Conversation not found' });
  await store.markThreadRead(thread);
  res.json({
    thread, guest: g ? await publicGuest(g) : null,
    name: g?.name || messages.find((m) => m.dir === 'in')?.name || thread.slice(2),
    phone: g ? whatsapp.toWaNumber(g.phone) : thread.slice(2),
    messages, windowUntil: whatsapp.windowUntil(messages),
  });
}));
api.post('/inbox/:thread/reply', wrap(async (req, res) => {
  try { res.json(await whatsapp.reply(req.params.thread, req.body.text)); } catch (e) {
    if (!(e instanceof whatsapp.WhatsAppError)) throw e;
    res.status(400).json({ error: e.message });
  }
}));
// Wishes waiting for approval, and the ones already shown or hidden.
api.get('/wishes', wrap(async (req, res) => res.json({ wishes: await wishes.all() })));
api.patch('/wishes/:id', wrap(async (req, res) => {
  if (!wishes.STATUSES.includes(req.body.status)) return res.status(400).json({ error: 'Choose approve or hide' });
  const w = await wishes.setStatus(req.params.id, req.body.status);
  w ? res.json(w) : res.status(404).json({ error: 'That message is gone' });
}));
api.delete('/wishes/:id', wrap(async (req, res) => res.json({ ok: await wishes.remove(req.params.id) })));
// Photos and videos shared from the website: waiting, on the website, hidden. Unfinished uploads over a day old are cleared.
api.get('/memories', wrap(async (req, res) => {
  await memories.sweep();
  res.json({ memories: (await memories.all()).filter((m) => m.status !== 'uploading').map(memories.forDesk) });
}));
api.patch('/memories/:id', wrap(async (req, res) => {
  if (!memories.STATUSES.includes(req.body.status)) return res.status(400).json({ error: 'Choose approve or hide' });
  const m = await memories.setStatus(req.params.id, req.body.status);
  m ? res.json(memories.forDesk(m)) : res.status(404).json({ error: 'That photo or video is gone' });
}));
api.delete('/memories/:id', wrap(async (req, res) => res.json({ ok: await memories.remove(req.params.id) })));
app.use('/api/admin', api);

// ---------- private budget (admin password, then the couple's own passcode) ----------
const BUDGET_DAYS = 1;
const priv = express.Router();
priv.use(needAdmin);
priv.get('/status', wrap(async (req, res) => res.json({ passcodeSet: await budget.hasPasscode(), unlocked: isCouple(req) })));
// First time: choose the passcode. Later: change it, only while unlocked.
priv.post('/passcode', limit(8, 60_000), wrap(async (req, res) => {
  if (isPlanner(req)) return res.status(403).json({ error: 'Only Sarah and Damilare can set the budget passcode.' });
  if ((await budget.hasPasscode()) && !isCouple(req)) return res.status(403).json({ error: 'Unlock the budget first' });
  try { await budget.setPasscode(req.body.passcode); } catch (e) { return res.status(400).json({ error: e.message }); }
  issue(req, res, 'couple', BUDGET_DAYS);
  res.json({ unlocked: true });
}));
priv.post('/unlock', limit(8, 60_000), wrap(async (req, res) => {
  if (!(await budget.checkPasscode(req.body.passcode))) return res.status(401).json({ error: 'That passcode didn’t work.' });
  issue(req, res, 'couple', BUDGET_DAYS);
  res.json({ unlocked: true });
}));
priv.post('/lock', (req, res) => {
  issue(req, res, 'admin', 30);
  res.json({ unlocked: false });
});
priv.get('/', needCouple, wrap(async (req, res) => {
  const [settings, items, funds] = await Promise.all([budget.settings(), budget.items(), budget.funds()]);
  res.json({ settings, items, funds, categories: budget.CATEGORIES, sources: budget.SOURCES });
}));
priv.put('/settings', needCouple, wrap(async (req, res) => res.json(await budget.saveSettings(req.body))));
priv.post('/items', needCouple, wrap(async (req, res) => {
  try { res.json(await budget.addItem(req.body)); } catch (e) { res.status(400).json({ error: e.message }); }
}));
priv.patch('/items/:id', needCouple, wrap(async (req, res) => {
  try {
    const item = await budget.updateItem(req.params.id, req.body);
    item ? res.json(item) : res.status(404).json({ error: 'That line is gone' });
  } catch (e) { res.status(400).json({ error: e.message }); }
}));
priv.delete('/items/:id', needCouple, wrap(async (req, res) => res.json({ ok: await budget.removeItem(req.params.id) })));
priv.post('/funds', needCouple, wrap(async (req, res) => {
  try { res.json(await budget.addFund(req.body)); } catch (e) { res.status(400).json({ error: e.message }); }
}));
priv.patch('/funds/:id', needCouple, wrap(async (req, res) => {
  try {
    const fund = await budget.updateFund(req.params.id, req.body);
    fund ? res.json(fund) : res.status(404).json({ error: 'That entry is gone' });
  } catch (e) { res.status(400).json({ error: e.message }); }
}));
priv.delete('/funds/:id', needCouple, wrap(async (req, res) => res.json({ ok: await budget.removeFund(req.params.id) })));
priv.get('/funds.csv', needCouple, wrap(async (req, res) => {
  res.type('text/csv').set('Content-Disposition', 'attachment; filename="wedding-funds.csv"')
    .send(toCsv(await budget.funds(), ['source', 'from', 'phone', 'pledged', 'received', 'date', 'thankedAt', 'notes']));
}));
priv.get('/export.csv', needCouple, wrap(async (req, res) => {
  res.type('text/csv').set('Content-Disposition', 'attachment; filename="wedding-budget.csv"')
    .send(toCsv(await budget.items(), ['category', 'item', 'vendor', 'estimate', 'actual', 'paid', 'due', 'notes']));
}));
app.use('/api/budget', priv);

// ---------- gate check-in ----------
app.post('/api/checkin', needStaff, wrap(async (req, res) => {
  const raw = String(req.body.code || '').trim();
  const code = (raw.match(/\/c\/([A-Za-z0-9]+)/) || [, raw])[1];
  const g = await store.byCode(code);
  if (!g) return res.json({ status: 'missing', code });
  if (req.body.undo) { await store.undoCheckIn(g); return res.json({ status: 'undone', guest: g }); }
  if (g.rsvp === 'no') return res.json({ status: 'declined', guest: g });
  // A check-in made offline at the gate and sent later carries the time it really happened.
  const already = await store.checkIn(g, offlineGate.checkInTime(req.body.at));
  res.json({ status: already ? 'repeat' : 'ok', guest: g, already });
}));
// The gate's offline list: every entry locked with that guest's own code (see src/offline-gate.js).
app.get('/api/checkin/offline', needStaff, wrap(async (req, res) => {
  res.set('Cache-Control', 'no-store').json(await offlineGate.roster(await store.all(), SECRET()));
}));
app.get('/api/checkin/stats', needStaff, wrap(async (req, res) => {
  const all = await store.all();
  res.json({
    checkedIn: all.filter((g) => g.checkedInAt).length,
    expected: all.filter((g) => g.rsvp === 'yes').length,
    recent: all.filter((g) => g.checkedInAt).sort((a, b) => b.checkedInAt.localeCompare(a.checkedInAt)).slice(0, 8).map((g) => ({ name: g.name, at: g.checkedInAt, table: g.table })),
  });
}));
app.get('/api/checkin/search', needStaff, wrap(async (req, res) => {
  const q = String(req.query.q || '').toLowerCase().trim();
  if (q.length < 2) return res.json([]);
  const all = await store.all();
  res.json(all.filter((g) => g.name.toLowerCase().includes(q)).slice(0, 8).map((g) => ({ name: g.name, code: g.code, rsvp: g.rsvp, checkedInAt: g.checkedInAt, table: g.table })));
}));

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use((req, res) => res.sendStatus(404));
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Something went wrong. Please try again in a moment.' });
});

module.exports = app;
