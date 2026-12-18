// Sends invitations through the WhatsApp Business Cloud API (Meta), from the couple's own WhatsApp number,
// and tracks delivery via Meta's webhook. There are two templates: the private traditional-wedding invitation
// (with the guest's access card) and the church-wedding invitation (with the church card). A guest is sent the
// one for each event they are invited to, and each send is tracked on its own.
//
// Each approved template is read from Meta (language, header, variables, button), so the wording can change
// in WhatsApp Manager without a code change: each variable is filled from its name or its example value.
// If the approved template can't be read, API sending is blocked and the desk falls back to a manual WhatsApp link.
// When the template starts with an image, the guest's personalised card (drawn by the invitation desk) is uploaded.
const crypto = require('crypto');
const cfg = require('./config');
const store = require('./store');

const env = (k) => {
  const v = (process.env[k] || '').trim();
  return v && v.toLowerCase() !== 'none' ? v : '';
};
const API = () => (env('WHATSAPP_API_BASE') || `https://graph.facebook.com/${env('WHATSAPP_API_VERSION') || 'v23.0'}`).replace(/\/$/, '');

function settings() {
  return {
    token: env('WHATSAPP_TOKEN'),
    phoneId: env('WHATSAPP_PHONE_ID') || cfg.whatsapp.phoneNumberId,
    template: env('WHATSAPP_TEMPLATE') || cfg.whatsapp.template,
    churchTemplate: env('WHATSAPP_CHURCH_TEMPLATE') || cfg.whatsapp.churchTemplate,
    reminderTemplate: env('WHATSAPP_REMINDER_TEMPLATE') || cfg.whatsapp.reminderTemplate,
    thanksTemplate: env('WHATSAPP_THANKS_TEMPLATE') || cfg.whatsapp.thanksTemplate,
    lang: env('WHATSAPP_LANG') || 'en',
    headerImage: env('WHATSAPP_HEADER_IMAGE'), // a fixed image for an image header when no card is sent
  };
}
const configured = () => { const s = settings(); return !!(s.token && s.phoneId); };

// The two invitations, and where each one's send is recorded on the guest.
const KINDS = {
  trad: { template: () => settings().template, id: 'waMessageId', status: 'waStatus', error: 'waError', at: 'waSentAt', label: 'WhatsApp API' },
  church: { template: () => settings().churchTemplate, id: 'waChurchMessageId', status: 'waChurchStatus', error: 'waChurchError', at: 'waChurchSentAt', label: 'WhatsApp API · church' },
  // The countdown reminder: not an invitation, so it doesn't mark the guest as sent.
  reminder: { template: () => settings().reminderTemplate, id: 'waReminderMessageId', status: 'waReminderStatus', error: 'waReminderError', at: 'waReminderSentAt', reminder: true },
  // The thank-you after the wedding, to everyone on both lists: not an invitation either.
  thanks: { template: () => settings().thanksTemplate, id: 'waThanksMessageId', status: 'waThanksStatus', error: 'waThanksError', at: 'waThanksSentAt', thanks: true },
};
const kindOf = (k) => (KINDS[k] ? k : 'trad');

// 0803 123 4567 -> 2348031234567 ; +44 7700 900123 -> 447700900123
function toWaNumber(phone) {
  let d = String(phone || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('0') && d.length === 11) d = '234' + d.slice(1);
  return d.length >= 10 && d.length <= 15 ? d : '';
}

class WhatsAppError extends Error {}
let fetchImpl = (...a) => fetch(...a); // swapped out in tests

async function graph(path, { method = 'GET', body, form } = {}) {
  const headers = { Authorization: `Bearer ${settings().token}` };
  if (body) headers['Content-Type'] = 'application/json';
  let res, j;
  try {
    res = await fetchImpl(API() + path, { method, headers, body: form || (body && JSON.stringify(body)), signal: AbortSignal.timeout(20_000) });
    j = await res.json().catch(() => ({}));
  } catch (e) {
    throw new WhatsAppError(e.message);
  }
  if (!res.ok || j.error) {
    const e = j.error || {};
    const detail = e.error_data?.details;
    throw new WhatsAppError([e.error_user_msg || e.message || `HTTP ${res.status}`, detail && detail !== e.message ? detail : ''].filter(Boolean).join(': '));
  }
  return j;
}

// ---------- the approved template ----------
// A token can describe itself: its expiry, and which WhatsApp accounts it may manage (where the template lives).
async function tokenInfo() {
  const d = (await graph(`/debug_token?input_token=${encodeURIComponent(settings().token)}`)).data || {};
  const accounts = new Set();
  for (const s of d.granular_scopes || []) if (/^whatsapp_business_(management|messaging)$/.test(s.scope)) (s.target_ids || []).forEach((id) => accounts.add(String(id)));
  return { valid: d.is_valid !== false, expiresAt: d.expires_at ? new Date(d.expires_at * 1000).toISOString() : null, accounts: [...accounts] };
}

let cached = {}; // name -> { at, value }
async function template({ fresh = false, name = settings().template } = {}) {
  const hit = cached[name];
  if (!fresh && hit && Date.now() - hit.at < 10 * 60e3) return hit.value;
  const waba = env('WHATSAPP_WABA_ID') || cfg.whatsapp.businessAccountId;
  const accounts = waba ? [waba] : (await tokenInfo()).accounts;
  if (!accounts.length) throw new WhatsAppError('The access token can’t see any WhatsApp Business account');
  const found = [];
  for (const id of accounts) {
    const r = await graph(`/${id}/message_templates?name=${encodeURIComponent(name)}&fields=name,language,status,category,components,parameter_format&limit=50`);
    found.push(...(r.data || []).filter((t) => t.name === name));
  }
  const t = found.find((x) => x.status === 'APPROVED') || found[0];
  if (!t) throw new WhatsAppError(`No template called “${name}” in WhatsApp Manager`);
  cached[name] = { at: Date.now(), value: t };
  return t;
}
// The README's layout, for when the template can't be read (e.g. a token without template access).
function fallbackTemplate(kind = 'trad') {
  const s = settings();
  if (kind === 'thanks')
    return {
      name: s.thanksTemplate, language: s.lang, status: 'UNKNOWN', category: '', fallback: true, parameter_format: 'NAMED',
      components: [{ type: 'BODY', text: 'Dear {{guest_name}}, thank you for being part of our wedding celebrations …' }],
    };
  if (kind === 'reminder')
    return {
      name: s.reminderTemplate, language: s.lang, status: 'UNKNOWN', category: '', fallback: true, parameter_format: 'NAMED',
      components: [{ type: 'BODY', text: 'Dear {{guest_name}}, just {{countdown}} to go … {{event_details}} …' }],
    };
  if (kind === 'church')
    return {
      name: s.churchTemplate, language: s.lang, status: 'UNKNOWN', category: '', fallback: true,
      components: [{ type: 'HEADER', format: 'IMAGE' }, { type: 'BODY', text: 'Dear {{1}}, … We look forward to celebrating with you.', example: { body_text: [['Tope Omidiji']] } }],
    };
  return {
    name: s.template, language: s.lang, status: 'UNKNOWN', category: '', fallback: true,
    components: [
      ...(s.headerImage ? [{ type: 'HEADER', format: 'IMAGE' }] : []),
      { type: 'BODY', text: 'Dear {{1}}, … Kindly RSVP by {{2}}.', example: { body_text: [['Tope Omidiji', '30 November 2026']] } },
      { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'View invitation', url: 'https://oluwabioye.dabioye.com/i/{{1}}' }] },
    ],
  };
}
const templateFor = (kind, opts = {}) => template({ ...opts, name: KINDS[kind].template() });
const templateOrFallback = (kind) => templateFor(kind).catch(() => fallbackTemplate(kind));

// ---------- filling it in ----------
const VARS = /{{\s*([\w.]+)\s*}}/g;
const varsIn = (text) => [...new Set([...String(text || '').matchAll(VARS)].map((m) => m[1]))];
const MONTH = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/i;

/** What a variable stands for, from its name ({{guest_name}}) or, for {{1}}-style ones, its example value. */
function meaning(key, example, index) {
  const k = String(key).toLowerCase();
  if (!/^\d+$/.test(k)) {
    if (/count|days|left/.test(k)) return 'countdown';
    if (/detail|event|plan/.test(k)) return 'details';
    if (/link|url/.test(k)) return 'link';
    if (/code/.test(k)) return 'code';
    if (/first/.test(k)) return 'first';
    if (/rsvp|deadline|reply|date|by/.test(k)) return 'rsvpBy';
    if (/name|guest/.test(k)) return 'name';
  }
  const ex = String(example ?? '').trim();
  if (/^https?:\/\//i.test(ex)) return 'link';
  if (/^[A-Z0-9]{6}$/.test(ex)) return 'code';
  if (MONTH.test(ex) || /^\d{1,4}[/-]\d{1,2}[/-]\d{1,4}$/.test(ex)) return 'rsvpBy';
  return ['name', 'rsvpBy', 'link'][index] || 'name';
}

function examplesFor(c, named) {
  const ex = c.example || {};
  if (named) return Object.fromEntries((ex[c.type === 'HEADER' ? 'header_text_named_params' : 'body_text_named_params'] || []).map((p) => [p.param_name, p.example]));
  const list = c.type === 'HEADER' ? ex.header_text || [] : (ex.body_text || [])[0] || [];
  return Object.fromEntries(list.map((v, i) => [String(i + 1), v]));
}

/** The part of the guest's link that goes into a button like https://oluwabioye.dabioye.com/i/{{1}}. */
function urlSuffix(url, values) {
  const prefix = String(url).split('{{')[0];
  return prefix && values.link.startsWith(prefix) ? values.link.slice(prefix.length) : values.code;
}

/** Template components for one guest, and the message as the guest will read it. */
function fill(t, values, header, pick = meaning) {
  const named = t.parameter_format === 'NAMED';
  const components = [];
  const read = {};
  for (const c of t.components || []) {
    if (c.type === 'HEADER' && c.format === 'IMAGE') {
      if (header) components.push({ type: 'header', parameters: [{ type: 'image', image: header }] });
    } else if ((c.type === 'HEADER' || c.type === 'BODY') && varsIn(c.text).length) {
      const examples = examplesFor(c, named);
      const keys = varsIn(c.text);
      const parameters = keys.map((key, i) => {
        const text = String(values[pick(key, examples[key], i)] ?? '');
        return named ? { type: 'text', parameter_name: key, text } : { type: 'text', text };
      });
      components.push({ type: c.type.toLowerCase(), parameters });
      read[c.type] = c.text.replace(VARS, (_, k) => parameters[keys.indexOf(k)].text);
    } else if (c.type === 'BUTTONS') {
      c.buttons.forEach((b, i) => {
        if (b.type === 'URL' && varsIn(b.url).length) components.push({ type: 'button', sub_type: 'url', index: String(i), parameters: [{ type: 'text', text: urlSuffix(b.url, values) }] });
      });
    }
    if (c.text && !read[c.type]) read[c.type] = c.text;
  }
  return { components, text: [read.HEADER, read.BODY, read.FOOTER].filter(Boolean).join('\n\n') };
}

/** The template in plain words, for the desk. */
function describe(t) {
  const part = (type) => (t.components || []).find((c) => c.type === type);
  const header = part('HEADER');
  return {
    name: t.name, language: t.language, status: t.status, category: t.category, fallback: !!t.fallback,
    header: header ? header.format : 'NONE',
    needsImage: header?.format === 'IMAGE',
    body: part('BODY')?.text || '',
    footer: part('FOOTER')?.text || '',
    buttons: (part('BUTTONS')?.buttons || []).map((b) => ({ type: b.type, text: b.text, url: b.url || '' })),
  };
}

// ---------- sending ----------
// (guest, kind) -> the values a template is filled with; set by the server.
let valuesFor = (g) => ({ name: g.name, first: g.name.split(/\s+/)[0], code: g.code, link: g.code, rsvpBy: '' });
const setValues = (fn) => (valuesFor = fn);

// (guest, kind) -> the guest's card drawn on the server, for sends that don't come from the desk (set by the server).
let makeCard = null;
const setCardMaker = (fn) => (makeCard = fn);

/** Does the approved template start with an image (the guest's card)? */
async function needsImage(kind = 'trad') {
  const t = await templateFor(kind);
  if (t.status !== 'APPROVED') throw new WhatsAppError(`The WhatsApp template is ${String(t.status).toLowerCase()}, not approved`);
  return describe(t).needsImage;
}

/** Does this template need a card that only the desk can supply (so auto-send and send-pending can't go)? */
async function needsCard(kind = 'trad') {
  return (await needsImage(kind)) && !makeCard && !settings().headerImage;
}

/** Is this invitation's template approved, so it can be sent? (Read from Meta at most every 10 minutes.) */
const ready = (kind) => templateFor(kind).then((t) => t.status === 'APPROVED', () => false);

/**
 * Send one template message (`kind`) to `to` for `who` (a guest, or a church invitation's name): uploads the
 * card first when the template starts with an image. Returns the message id, or throws a WhatsAppError.
 */
async function deliver(kind, to, who, card) {
  const K = KINDS[kind];
  const s = settings();
  const t = await templateFor(kind);
  if (t.status !== 'APPROVED') throw new WhatsAppError(`The WhatsApp template is ${String(t.status).toLowerCase()}, not approved`);
  let header = null;
  if (describe(t).needsImage) {
    if (!card?.length && makeCard) {
      try {
        card = await makeCard(who, kind);
      } catch (e) {
        throw new WhatsAppError(`Couldn’t draw ${who.name}’s card: ${e.message}`);
      }
    }
    if (card?.length) {
      const form = new FormData();
      form.append('messaging_product', 'whatsapp');
      form.append('type', 'image/jpeg');
      form.append('file', new Blob([card], { type: 'image/jpeg' }), 'invitation.jpg');
      header = { id: (await graph(`/${s.phoneId}/media`, { method: 'POST', form })).id };
    } else if (s.headerImage) header = { link: s.headerImage };
    else throw new WhatsAppError('This template starts with an image, so the guest’s card is needed');
  }
  const values = await valuesFor(who, kind);
  if (K.reminder && !values.countdown) throw new WhatsAppError('The wedding day has passed, so there is nothing to count down to');
  const { components } = fill(t, values, header);
  const body = await graph(`/${s.phoneId}/messages`, {
    method: 'POST',
    body: { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'template', template: { name: t.name, language: { code: t.language }, components } },
  });
  const id = body.messages?.[0]?.id;
  if (!id) throw new WhatsAppError('WhatsApp didn’t return a message id');
  return { id, values };
}

/** The church invitation's values and card for a person or group from the Church invitations page. */
const churchWho = (c) => ({ id: c.id, name: c.name, code: '', events: ['church'] });

/**
 * Send a church invitation (Church invitations page) with the church template. `card` is their card as JPEG
 * from the page; without it, the server draws it. A group chat has no number, so it can't go this way.
 */
async function sendChurchCard(c, card) {
  if (!configured()) return { ok: false, error: 'WhatsApp API is not set up yet (WHATSAPP_TOKEN / WHATSAPP_PHONE_ID).' };
  const to = toWaNumber(c.phone);
  if (!to) return { ok: false, error: `${c.name}: no WhatsApp number. Send it from your phone and choose the chat.` };
  try {
    return { ok: true, id: (await deliver('church', to, churchWho(c), card)).id };
  } catch (e) {
    if (!(e instanceof WhatsAppError)) throw e;
    return { ok: false, error: `${c.name}: ${e.message}` };
  }
}
/**
 * The thank-you to one person (a guest, or a church invitation), once per number: returns { ok, id } or
 * { ok: false, error }. Where it's recorded is up to the server, since one person can be on both lists.
 */
async function sendThanks(who) {
  if (!configured()) return { ok: false, error: 'WhatsApp API is not set up yet (WHATSAPP_TOKEN / WHATSAPP_PHONE_ID).' };
  const to = toWaNumber(who.phone);
  if (!to) return { ok: false, error: `${who.name}: no valid WhatsApp number` };
  try {
    return { ok: true, id: (await deliver('thanks', to, { id: who.id, name: who.name, code: '', events: [] })).id };
  } catch (e) {
    if (!(e instanceof WhatsAppError)) throw e;
    return { ok: false, error: `${who.name}: ${e.message}` };
  }
}
const previewThanks = async (name) => fill(await templateOrFallback('thanks'), await valuesFor({ id: 'preview', name, code: '', events: [] }, 'thanks'), { id: 'preview' }).text;

const previewChurchCard = async (c) => fill(await templateOrFallback('church'), await valuesFor(churchWho(c), 'church'), { id: 'preview' }).text;

/**
 * Send one guest one invitation (`kind` trad or church). `card` is their personalised card as JPEG (from the
 * desk) for templates that start with an image; without it, the server draws the card itself.
 */
async function sendInvite(guest, card, kind = 'trad') {
  kind = kindOf(kind);
  const K = KINDS[kind];
  if (!configured()) return { ok: false, error: 'WhatsApp API is not set up yet (WHATSAPP_TOKEN / WHATSAPP_PHONE_ID).' };
  const to = toWaNumber(guest.phone);
  if (!to) {
    await store.setWa(guest.id, { [K.status]: 'failed', [K.error]: 'No valid WhatsApp number' }, 'wafailed', 'No valid WhatsApp number');
    return { ok: false, error: `${guest.name}: no valid WhatsApp number` };
  }
  try {
    const { id, values } = await deliver(kind, to, guest, card);
    const at = new Date().toISOString();
    if (K.reminder) await store.setWa(guest.id, { [K.id]: id, [K.status]: 'accepted', [K.error]: '', [K.at]: at }, 'reminder', values.countdown);
    else await store.setWa(guest.id, { [K.id]: id, [K.status]: 'accepted', [K.error]: '', [K.at]: at, sentAt: guest.sentAt || at }, 'sent', K.label);
    return { ok: true, id, kind };
  } catch (e) {
    if (!(e instanceof WhatsAppError)) throw e;
    await store.setWa(guest.id, { [K.status]: 'failed', [K.error]: e.message.slice(0, 300) }, 'wafailed', e.message.slice(0, 120));
    return { ok: false, error: `${guest.name}${kind === 'trad' ? '' : ` (${kind})`}: ${e.message}` };
  }
}

// Send many invitations ({ guest, kind }) with limited concurrency (Cloud API allows far more; this keeps the
// function responsive). One guest's two invitations go one after the other, so they arrive in order.
async function sendMany(items, concurrency = 8) {
  const byGuest = new Map();
  for (const it of items) byGuest.set(it.guest.id, [...(byGuest.get(it.guest.id) || []), it]);
  const queue = [...byGuest.values()];
  const results = [];
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    while (i < queue.length) for (const it of queue[i++]) results.push(await sendInvite(it.guest, null, it.kind));
  }));
  return { sent: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).map((r) => r.error) };
}

/** Can this guest be sent invitations on WhatsApp at all? */
const reachable = (g) => g.channel === 'whatsapp' && !!g.phone && g.rsvp !== 'no';
/** The invitations this guest should get: one per event they are invited to. */
const wants = (g) => ['trad', 'church'].filter((k) => (g.events || []).includes(k));
/** The ones not yet sent through WhatsApp Business. */
const pending = (g) => (reachable(g) ? wants(g).filter((k) => !g[KINDS[k].id]) : []);
const eligible = (g) => pending(g).length > 0;

// ---------- what the desk shows ----------
async function status() {
  if (!configured()) return { configured: false, ready: false };
  const out = { configured: true, ready: false, problems: [] };
  const [info, phone, t, c, rm, th] = await Promise.all([
    tokenInfo().catch((e) => ({ error: e.message })),
    graph(`/${settings().phoneId}?fields=display_phone_number,verified_name,quality_rating`).catch((e) => ({ error: e.message })),
    templateFor('trad', { fresh: true }).catch((e) => ({ error: e.message })),
    templateFor('church', { fresh: true }).catch((e) => ({ error: e.message })),
    templateFor('reminder', { fresh: true }).catch((e) => ({ error: e.message })),
    templateFor('thanks', { fresh: true }).catch((e) => ({ error: e.message })),
  ]);
  out.token = info;
  out.phone = phone;
  if (phone.error) out.problems.push(`Phone number: ${phone.error}`);
  if (info.expiresAt) out.problems.push(`The access token expires on ${info.expiresAt.slice(0, 10)}. Make one that never expires.`);
  if (t.error)
    out.problems.push(
      `Couldn’t read the approved template (${t.error}), so WhatsApp API sending is paused. Give the system user access to this WhatsApp account and its templates, then refresh this panel.`,
    );
  else if (t.status !== 'APPROVED') out.problems.push(`The template is ${String(t.status).toLowerCase()} in WhatsApp Manager, not approved.`);
  out.template = describe(t.error ? fallbackTemplate() : t);
  // Not ready until the approved template is read: a guessed layout is accepted by Meta, then silently dropped.
  out.ready = !phone.error && !t.error && t.status === 'APPROVED';
  // The church invitation is separate: until its template is approved, church invitations go from the desk by hand.
  out.churchTemplate = c.error ? { ...describe(fallbackTemplate('church')), error: c.error } : describe(c);
  out.churchReady = !phone.error && !c.error && c.status === 'APPROVED';
  out.reminderTemplate = rm.error ? { ...describe(fallbackTemplate('reminder')), error: rm.error } : describe(rm);
  out.reminderReady = !phone.error && !rm.error && rm.status === 'APPROVED';
  out.thanksTemplate = th.error ? { ...describe(fallbackTemplate('thanks')), error: th.error } : describe(th);
  out.thanksReady = !phone.error && !th.error && th.status === 'APPROVED';
  return out;
}

async function preview(guest, kind = 'trad') {
  kind = kindOf(kind);
  return fill(await templateOrFallback(kind), await valuesFor(guest, kind), { id: 'preview' }).text;
}

// ---- Webhook: Meta calls this with delivery/read/failed statuses ----
function verifyChallenge(query) {
  const token = env('WHATSAPP_VERIFY_TOKEN');
  return token && query['hub.mode'] === 'subscribe' && query['hub.verify_token'] === token ? String(query['hub.challenge'] || '') : null;
}
function signatureOk(rawBody, header) {
  const secret = env('WHATSAPP_APP_SECRET');
  if (!secret) return false;
  const expect = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const got = String(header || '');
  return got.length === expect.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expect));
}
const RANK = { accepted: 0, sent: 1, delivered: 2, read: 3, failed: 4 };
// Statuses for messages that aren't a guest's (the Church invitations page's); set by the server.
let otherStatus = null;
const setOtherStatus = (fn) => (otherStatus = fn);

async function handleWebhook(body) {
  const values = (body.entry || []).flatMap((e) => (e.changes || []).map((c) => c.value || {}));
  const statuses = values.flatMap((v) => v.statuses || []);
  for (const st of statuses) {
    // A reply typed in the inbox
    const m = await store.updateMessage(st.id, st.status === 'failed' ? { status: 'failed', error: ((st.errors || [])[0] || {}).title || 'Delivery failed' } : { status: st.status });
    if (m) continue;
    const g = await store.byWaId(st.id);
    if (!g) {
      if (otherStatus) await otherStatus(st);
      continue;
    }
    const K = KINDS[g.waChurchMessageId === st.id ? 'church' : g.waReminderMessageId === st.id ? 'reminder' : g.waThanksMessageId === st.id ? 'thanks' : 'trad'];
    // Statuses can arrive out of order; never move backwards (except to failed).
    if (st.status !== 'failed' && (RANK[st.status] ?? -1) <= (RANK[g[K.status]] ?? -1)) continue;
    const p = { [K.status]: st.status };
    if (st.status === 'failed') p[K.error] = ((st.errors || [])[0] || {}).title || 'Delivery failed';
    if (st.status === 'read') p.waReadAt = new Date(Number(st.timestamp) * 1000 || Date.now()).toISOString();
    // Only the invitations' reads and failures go in the activity list, not the reminders' or thank-yous'.
    const log = K.reminder || K.thanks ? null : st.status === 'read' ? 'waread' : st.status === 'failed' ? 'wafailed' : null;
    await store.setWa(g.id, p, log, st.status === 'failed' ? p[K.error] : st.status);
  }
  let replies = 0;
  for (const v of values) {
    for (const msg of v.messages || []) {
      const contact = (v.contacts || []).find((c) => c.wa_id === msg.from) || {};
      if (await receive(msg, contact.profile?.name || '')) replies++;
    }
  }
  return statuses.length + replies;
}

// ---------- conversations ----------
const DAY = 24 * 3600e3;
/** A guest's thread is their id; someone not on the list gets one by number. */
const threadFor = (g, from) => (g ? g.id : `p:${from}`);

/** Readable text for any kind of WhatsApp message. */
function textOf(m) {
  switch (m.type) {
    case 'text': return m.text?.body || '';
    case 'button': return m.button?.text || '';
    case 'interactive': return m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || '';
    case 'reaction': return m.reaction?.emoji ? `Reacted ${m.reaction.emoji}` : 'Removed a reaction';
    case 'image': case 'video': case 'document':
      return [`[${m.type}]`, m[m.type]?.caption || m.document?.filename || ''].filter(Boolean).join(' ');
    case 'location': return `[location] ${[m.location?.name, m.location?.address].filter(Boolean).join(', ')}`.trim();
    default: return `[${m.type || 'message'}]`;
  }
}

async function receive(msg, profileName) {
  const from = String(msg.from || '');
  const g = (await store.all()).find((x) => toWaNumber(x.phone) === from) || null;
  const at = new Date(Number(msg.timestamp) * 1000 || Date.now()).toISOString();
  const text = textOf(msg).slice(0, 4000);
  const fresh = await store.addMessage({
    id: String(msg.id), thread: threadFor(g, from), guestId: g?.id || null, name: g?.name || profileName || `+${from}`,
    phone: from, dir: 'in', type: msg.type || 'text', text, at, read: false,
  });
  if (!fresh) return false; // already saved (Meta retries)
  if (g) await store.setWa(g.id, { waLastInAt: at }, 'wareply', text.slice(0, 120));
  else await store.logActivity('wareply', { id: null, name: profileName || `+${from}` }, text.slice(0, 120));
  await alert(g?.name || profileName || `+${from}`, text, threadFor(g, from)).catch((e) => console.error('WhatsApp alert failed:', e.message));
  return true;
}

/** When the 24-hour window for free-text replies closes (null if the guest has never written). */
function windowUntil(messages) {
  // Only a WhatsApp message from the guest opens the window; an RSVP note from their invitation page doesn't.
  const lastIn = [...messages].reverse().find((m) => m.dir === 'in' && m.type !== 'rsvp');
  return lastIn ? new Date(new Date(lastIn.at).getTime() + DAY).toISOString() : null;
}

/** A free-text reply in a thread, only while the guest's 24-hour window is open. */
async function reply(thread, text) {
  if (!configured()) throw new WhatsAppError('WhatsApp API is not set up yet.');
  const body = String(text || '').trim().slice(0, 4096);
  if (!body) throw new WhatsAppError('Type a message first.');
  const history = await store.messages({ thread });
  const until = windowUntil(history);
  if (!until || Date.now() > new Date(until).getTime()) throw new WhatsAppError('The 24-hour window has closed. WhatsApp only lets you reply with a template until they write again.');
  const g = thread.startsWith('p:') ? null : await store.byId(thread);
  const to = g ? toWaNumber(g.phone) : thread.slice(2);
  if (!to) throw new WhatsAppError('No valid WhatsApp number for this conversation.');
  const r = await graph(`/${settings().phoneId}/messages`, { method: 'POST', body: { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'text', text: { body, preview_url: true } } });
  const m = { id: r.messages?.[0]?.id || `local-${crypto.randomUUID()}`, thread, guestId: g?.id || null, name: g?.name || history[0]?.name || `+${to}`, phone: to, dir: 'out', type: 'text', text: body, at: new Date().toISOString(), status: 'accepted', read: true };
  await store.addMessage(m);
  return m;
}

/** An RSVP sent from the invitation page, with its note, lands in the guest's inbox thread too. */
async function rsvpToInbox(g, response, note) {
  const text = [response === 'yes' ? 'RSVP: Joyfully accepts' : 'RSVP: Regretfully declines', String(note || '').trim()].filter(Boolean).join('\n\n');
  const at = new Date().toISOString();
  await store.addMessage({ id: `rsvp-${g.id}-${Date.now()}`, thread: g.id, guestId: g.id, name: g.name, phone: toWaNumber(g.phone), dir: 'in', type: 'rsvp', text, at, read: false });
  await alert(g.name, text, g.id).catch((e) => console.error('WhatsApp alert failed:', e.message));
}

// ---------- alerts to the couple's own phone ----------
// Template guest_reply_alert: body {{1}} guest, {{2}} what they wrote; a URL button to the inbox.
// Template text can't hold line breaks, tabs or long runs of spaces, so the reply is flattened.
const flat = (t, max) => String(t).replace(/\s+/g, ' ').trim().slice(0, max) || '…';
const alertMeaning = (key, example, index) => {
  const k = String(key).toLowerCase();
  if (/link|url/.test(k)) return 'link';
  if (/text|message|reply|body/.test(k)) return 'text';
  if (/name|guest/.test(k)) return 'name';
  return ['name', 'text'][index] || 'text';
};
let inboxLink = (thread) => `/admin/inbox?thread=${encodeURIComponent(thread)}`; // made absolute by the server
const setInboxLink = (fn) => (inboxLink = fn);

async function alert(name, text, thread) {
  const to = toWaNumber(env('WHATSAPP_ALERT_TO'));
  if (!configured() || !to) return null;
  const tplName = env('WHATSAPP_ALERT_TEMPLATE') || 'guest_reply_alert';
  const t = await template({ name: tplName }).catch(() => ({
    name: tplName, language: settings().lang,
    components: [{ type: 'BODY', text: '{{1}} replied to their invitation: {{2}}' }, { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Open inbox', url: '' }] }],
  }));
  const values = { name: flat(name, 60), text: flat(text, 500), link: inboxLink(thread), code: '' };
  const { components } = fill(t, values, null, alertMeaning);
  return graph(`/${settings().phoneId}/messages`, { method: 'POST', body: { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'template', template: { name: t.name, language: { code: t.language }, components } } });
}

module.exports = {
  configured, status, preview, needsCard, needsImage, ready, setCardMaker, sendInvite, sendMany, eligible, reachable, wants, pending, toWaNumber, setValues,
  sendChurchCard, previewChurchCard, sendThanks, previewThanks, setOtherStatus, RANK,
  verifyChallenge, signatureOk, handleWebhook, reply, windowUntil, rsvpToInbox, setInboxLink, WhatsAppError,
  _setFetch: (f) => (fetchImpl = f), _reset: () => (cached = {}),
};
