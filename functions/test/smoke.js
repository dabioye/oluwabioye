// End-to-end API test. Runs against a throwaway JSON store by default,
// or the Firestore emulator with `npm run test:firestore`.
const assert = require('assert');
const os = require('os');
const path = require('path');
const fs = require('fs');
if (process.env.STORE !== 'firestore') {
  process.env.STORE = 'json';
  process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wed-'));
}
process.env.ADMIN_PASSWORD = 'test-admin';
process.env.CHECKIN_PIN = '4321';
process.env.SESSION_SECRET = 'x'.repeat(32);
const app = require('../server');
const store = require('../src/store');

(async () => {
  const srv = app.listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  // Each "visitor" gets its own forwarded IP so the code-guess limiter can be tested in isolation.
  const req = (p, o = {}) => fetch(base + p, { redirect: 'manual', ...o });
  const json = (m, b, cookie, extra = {}) => ({ method: m, headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}), ...extra }, body: JSON.stringify(b) });
  const login = async (kind, password) => {
    const r = await req('/api/login', json('POST', { kind, password }));
    return { status: r.status, cookie: (r.headers.get('set-cookie') || '').split(';')[0], body: await r.json() };
  };

  // Public content: church only, nothing about the traditional wedding
  let r = await req('/api/content');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('cache-control'), /public/);
  const pub = await r.json();
  assert.equal(pub.invitationArt.church, '/img/invite-church.jpg');
  assert(!JSON.stringify(pub).includes('invite-trad'), 'trad card not exposed on the public site');
  assert.equal(pub.intro.home, true);

  // Church RSVP at /rsvp: open by default, one reply per phone number, party size capped
  assert.deepEqual(pub.churchRsvp, { open: true, maxParty: 6 });
  r = await req('/api/rsvp', json('POST', { name: 'Bisi Ade', phone: '0803 111 2222', attending: 'yes', party: '3' }));
  assert.deepEqual(await r.json(), { updated: false });
  r = await req('/api/rsvp', json('POST', { name: 'Bisi Ade', phone: '+234 803 111 2222', attending: 'yes', party: '40' }));
  assert.deepEqual(await r.json(), { updated: true }, 'the same number updates its reply');
  assert.equal((await req('/api/rsvp', json('POST', { name: '', phone: '0803' }))).status, 400);
  const church = await store.publicRsvps();
  assert.deepEqual([church.length, church[0].party], [1, 6]);

  // Sessions
  assert.deepEqual(await (await req('/api/session')).json(), { role: null, name: null, planner: false });
  assert.equal((await login('admin', 'bad')).status, 401);
  const a = await login('admin', 'test-admin');
  assert.equal(a.status, 200);
  const admin = a.cookie;
  assert(admin.startsWith('__session='), 'Firebase-compatible cookie name');
  assert.deepEqual(await (await req('/api/session', { headers: { cookie: admin } })).json(), { role: 'admin', name: null, planner: false });
  assert.equal((await req('/api/admin/guests')).status, 401);

  r = await req('/api/admin/guests', json('POST', { name: 'Tope Omidiji', phone: '08031234567', side: 'groom', driverCard: true }, admin));
  const g = await r.json();
  assert.match(g.code, /^[A-HJ-NP-Z2-9]{6}$/);
  assert(g.message.includes(g.link) && g.message.includes('traditional'));
  // The message follows the events ticked: both names both; traditional only is the private invitation;
  // church only is the church invitation, pointing to the website (no private link).
  assert(g.message.includes('10:00 AM') && g.message.includes('2:00 PM'), 'invited to both: both events');
  const add = async (body) => (await req('/api/admin/guests', json('POST', body, admin))).json();
  const onlyTrad = await add({ name: 'Ife Trad', events: ['trad'] });
  assert(onlyTrad.message.includes(onlyTrad.link) && onlyTrad.message.includes('2:00 PM') && !onlyTrad.message.includes('10:00 AM'));
  const onlyChurch = await add({ name: 'Ife Church', events: ['church'] });
  assert(onlyChurch.message.startsWith('Dear Ife Church,') && onlyChurch.message.includes('10:00 AM'));
  assert(!onlyChurch.message.includes('/i/') && !onlyChurch.message.includes('2:00 PM'), 'church only: no private link, no reception');
  assert(onlyChurch.message.includes('/rsvp'), 'church only: the RSVP link while the church RSVP is open');
  for (const x of [onlyTrad, onlyChurch]) await req(`/api/admin/guests/${x.id}`, { method: 'DELETE', headers: { cookie: admin } });
  r = await req('/api/admin/import', json('POST', { csv: 'Full Name,Phone,Side,Events\n"Ade, Jnr",0802,bride,church\nTope Omidiji,08031234567,groom,trad' }, admin));
  assert.deepEqual(await r.json(), { added: 1, skipped: ['Tope Omidiji'], whatsapp: null, email: null });

  // Code entry on the invite site: forgiving input, right code never counts against the guest
  const guestIp = { 'X-Forwarded-For': '10.0.0.1' };
  r = await req('/api/invite/lookup', json('POST', { code: ` ${g.code.toLowerCase()} ` }, null, guestIp));
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { code: g.code });

  // Private invitation
  r = await req('/api/invite/' + g.code, { headers: guestIp });
  assert.equal(r.status, 200);
  let inv = await r.json();
  assert.equal(inv.guest.name, 'Tope Omidiji');
  assert.equal(inv.guest.phone, undefined, 'contact details are not sent to the invitation page');
  assert.equal(inv.guest.honour, '', 'no role on the day unless the couple set one');
  assert(inv.qrSvg.startsWith('<svg'));
  assert.equal(inv.invite.art, '/img/invite-trad.jpg');
  assert.equal(typeof inv.invite.codeSlot.top, 'number', 'card says where to write the access code');
  assert(inv.invite.notes.length > 0);
  r = await req(`/api/invite/${g.code}/rsvp`, json('POST', { response: 'yes', note: 'Can’t wait' }));
  inv = await r.json();
  assert.equal(inv.guest.rsvp, 'yes');
  assert.equal(inv.guest.driverCard, true);
  r = await req('/api/invite/' + g.code, { headers: guestIp });
  assert.equal(r.status, 200);

  // A guest of honour: their role and the couple's personal message reach their invitation, trimmed and capped.
  r = await req(`/api/admin/guests/${g.id}`, json('PATCH', { honour: '  Chairman of the Day  ', greeting: 'x'.repeat(700) }, admin));
  assert.equal(r.status, 200);
  inv = await (await req('/api/invite/' + g.code, { headers: guestIp })).json();
  assert.equal(inv.guest.honour, 'Chairman of the Day');
  assert.equal(inv.guest.greeting.length, 600);
  assert.equal(inv.guest.notes, undefined, 'private notes stay private');
  await req(`/api/admin/guests/${g.id}`, json('PATCH', { honour: '', greeting: '' }, admin));

  // Wrong codes are limited per visitor (10 per 15 minutes); other visitors are unaffected
  const guesser = { 'X-Forwarded-For': '10.9.9.9' };
  for (let i = 0; i < 10; i++) {
    r = await req('/api/invite/lookup', json('POST', { code: `ZZZZZ${'23456789AB'[i]}` }, null, guesser));
    assert.equal(r.status, 404, `miss ${i + 1}`);
  }
  r = await req('/api/invite/lookup', json('POST', { code: g.code }, null, guesser));
  assert.equal(r.status, 429, 'locked out after 10 wrong codes, even with a right one');
  assert.equal((await req('/api/invite/' + g.code, { headers: guesser })).status, 429, 'same limit on the invitation link');
  assert.equal((await req('/api/invite/' + g.code, { headers: guestIp })).status, 200, 'other visitors unaffected');

  // Gate
  assert.equal((await login('checkin', '0000')).status, 401);
  const gate = (await login('checkin', '4321')).cookie;
  r = await req('/api/checkin', json('POST', { code: base + '/c/' + g.code }, gate));
  assert.equal((await r.json()).status, 'ok');
  r = await req('/api/checkin', json('POST', { code: g.code }, gate));
  assert.equal((await r.json()).status, 'repeat');
  r = await req('/api/checkin', json('POST', { code: 'NOPE22' }, gate));
  assert.equal((await r.json()).status, 'missing');
  assert.equal((await req('/api/admin/guests', { headers: { cookie: gate } })).status, 401, 'gate cannot read admin');
  r = await req('/api/checkin/stats', { headers: { cookie: gate } });
  assert.equal((await r.json()).checkedIn, 1);

  // The gate's offline list: each entry opens only with that guest's code, and none of it is readable without one.
  assert.equal((await req('/api/checkin/offline')).status, 401, 'offline list needs the gate PIN');
  r = await req('/api/admin/guests', json('POST', { name: 'Offline Olu', phone: '08012340000', table: '9', driverCard: true }, admin));
  const off = await r.json();
  r = await req('/api/checkin/offline', { headers: { cookie: gate } });
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const roster = await r.json();
  assert(roster.count >= 2 && Object.keys(roster.entries).length === roster.count);
  assert(!JSON.stringify(roster).includes('Offline Olu') && !JSON.stringify(roster).includes(off.code), 'no names or codes in the clear');
  const crypto = require('crypto');
  const open = (code) => {
    const dk = crypto.pbkdf2Sync(code, Buffer.from(roster.salt, 'base64url'), roster.iterations, 48, 'sha256');
    const entry = roster.entries[dk.subarray(0, 16).toString('base64url')];
    if (!entry) return null;
    const [iv, ct] = entry.split('.').map((x) => Buffer.from(x, 'base64url'));
    const d = crypto.createDecipheriv('aes-256-gcm', dk.subarray(16), iv);
    d.setAuthTag(ct.subarray(-16));
    return JSON.parse(Buffer.concat([d.update(ct.subarray(0, -16)), d.final()]).toString('utf8'));
  };
  assert.deepEqual(open(off.code), { name: 'Offline Olu', code: off.code, table: '9', driverCard: true, honour: '', rsvp: 'pending', checkedInAt: null });
  assert(open(g.code).checkedInAt, 'the list knows who is already in');
  assert.equal(open('ZZZZZ2'), null, 'a wrong code finds nothing');

  // A check-in saved offline and sent later keeps the time it happened (within the last day; else now).
  const then = new Date(Date.now() - 20 * 60e3).toISOString();
  r = await req('/api/checkin', json('POST', { code: off.code, at: then }, gate));
  assert.equal((await r.json()).status, 'ok');
  r = await req('/api/admin/guests', { headers: { cookie: admin } });
  assert.equal((await r.json()).guests.find((x) => x.id === off.id).checkedInAt, then);
  r = await req('/api/checkin', json('POST', { code: off.code, at: new Date().toISOString() }, gate));
  const again = await r.json();
  assert.equal(again.status, 'repeat');
  assert.equal(again.already, then);
  const { checkInTime } = require('../src/offline-gate');
  assert.notEqual(checkInTime('2001-01-01T00:00:00Z').slice(0, 4), '2001', 'too old: now instead');
  assert(Date.parse(checkInTime(new Date(Date.now() + 864e5).toISOString())) <= Date.now() + 1000, 'future: now instead');
  await req(`/api/admin/guests/${off.id}`, { method: 'DELETE', headers: { cookie: admin } });

  r = await req('/api/admin/guests', { headers: { cookie: admin } });
  const d = await r.json();
  const t = d.guests.find((x) => x.code === g.code);
  assert(t.openedAt && t.openCount === 4 && t.checkedInAt && t.rsvp === 'yes');
  assert.equal(d.church, undefined, 'church RSVPs are kept off the desk');
  assert.equal((await (await req('/api/admin/church', { headers: { cookie: admin } })).json()).church.length, 1);
  assert.equal((await req('/api/admin/church')).status, 401);
  r = await req('/api/admin/export.csv', { headers: { cookie: admin } });
  assert((await r.text()).includes('Ade, Jnr'));
  // The export can be just one kind of invitation: reception only, church only, or both.
  const kindOf = t.events.includes('trad') ? (t.events.includes('church') ? 'both' : 'trad') : 'church';
  for (const k of ['trad', 'church', 'both']) {
    r = await req(`/api/admin/export.csv?invited=${k}`, { headers: { cookie: admin } });
    assert.match(r.headers.get('content-disposition'), /guests-(reception-only|church-only|church-and-reception)\.csv/);
    assert.equal((await r.text()).includes(t.code), k === kindOf, `only in the ${kindOf} export`);
  }
  r = await req('/api/admin/export.csv?invited=constructor', { headers: { cookie: admin } });
  assert((await r.text()).includes(t.code), 'an unknown filter exports everyone');
  r = await req('/calendar/church.ics');
  assert((await r.text()).includes('DTSTART:20261217T090000Z'));

  // Website editor: content + photo upload
  const png = Buffer.from('ffd8ffe000104a464946', 'hex');
  r = await req('/api/admin/media', { method: 'POST', headers: { 'Content-Type': 'image/jpeg', cookie: admin }, body: png });
  const { url } = await r.json();
  assert.match(url, /^\/media\/[a-f0-9]{20}\.jpg$/);
  r = await req(url);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('cache-control'), /immutable/);
  r = await req('/api/admin/site', json('PUT', { hero: { note: 'Hello <b>guests</b>', photo: url }, registryUrl: 'https://withjoy.com/sd', gallery: [{ src: url, caption: 'Us' }, { src: 'javascript:x' }], story: [{ when: '2019', title: 'We met', text: 'At church' }], intro: { home: false, invite: true } }, admin));
  const site = await r.json();
  assert.equal(site.gallery.length, 1, 'unsafe URLs dropped');
  assert.equal((await req('/api/admin/site', json('PUT', {}, gate))).status, 401);
  r = await req('/api/content');
  const c2 = await r.json();
  assert.equal(c2.hero.note, 'Hello <b>guests</b>', 'stored as text; the page escapes it');
  assert.equal(c2.registryUrl, 'https://withjoy.com/sd');
  assert.equal(c2.story[0].title, 'We met');
  assert.equal(c2.intro.home, false);
  // The couple can close the church RSVP
  await req('/api/admin/site', json('PUT', { churchRsvpOpen: false }, admin));
  assert.equal((await (await req('/api/content')).json()).churchRsvp.open, false);
  assert.equal((await req('/api/rsvp', json('POST', { name: 'Late Reply', phone: '0809' }))).status, 410);
  await req('/api/admin/site', json('PUT', { churchRsvpOpen: true }, admin));

  // Wishes: anyone can leave one, it shows only once approved, and moderation is admin-only
  assert.equal((await req('/api/wishes', json('POST', { name: 'Aunty Bose', message: '' }))).status, 400);
  assert.deepEqual(await (await req('/api/wishes', json('POST', { name: 'Aunty Bose', message: 'God bless your home!' }))).json(), { ok: true });
  await req('/api/wishes', json('POST', { name: 'Spam', message: 'Buy now', website: 'x.test' }));
  r = await req('/api/wishes');
  assert.match(r.headers.get('cache-control'), /public/);
  assert.deepEqual((await r.json()).wishes, [], 'nothing shows before approval');
  assert.equal((await req('/api/admin/wishes')).status, 401);
  assert.equal((await req('/api/admin/wishes', { headers: { cookie: gate } })).status, 401, 'not for ushers');
  let ws = (await (await req('/api/admin/wishes', { headers: { cookie: admin } })).json()).wishes;
  assert.deepEqual(ws.map((w) => [w.name, w.status]), [['Aunty Bose', 'pending']], 'the bot trap saves nothing');
  assert.equal((await req(`/api/admin/wishes/${ws[0].id}`, json('PATCH', { status: 'published' }, admin))).status, 400);
  r = await req(`/api/admin/wishes/${ws[0].id}`, json('PATCH', { status: 'approved' }, admin));
  assert.equal((await r.json()).status, 'approved');
  const shown = (await (await req('/api/wishes')).json()).wishes;
  assert.deepEqual(shown.map((w) => [w.name, w.message]), [['Aunty Bose', 'God bless your home!']]);
  assert.equal('status' in shown[0], false, 'visitors don’t see moderation details');
  await req(`/api/admin/wishes/${ws[0].id}`, json('PATCH', { status: 'hidden' }, admin));
  assert.deepEqual((await (await req('/api/wishes')).json()).wishes, []);
  assert.equal((await req(`/api/admin/wishes/${ws[0].id}`, { method: 'DELETE', headers: { cookie: admin } })).status, 200);
  ws = (await (await req('/api/admin/wishes', { headers: { cookie: admin } })).json()).wishes;
  assert.equal(ws.length, 0);

  // Photos and videos from the day: a guest's upload waits for approval; the couple's go straight up, marked as theirs.
  {
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000, 7)]);
    const thumb = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xdb, 1, 2, 3]).toString('base64');
    const start = (body, cookie) => req('/api/memories', json('POST', body, cookie));
    assert.equal((await start({ name: '', type: 'image/jpeg', size: 10 })).status, 400, 'needs a name');
    assert.equal((await start({ name: 'Kemi', type: 'application/pdf', size: 10 })).status, 400, 'photos and videos only');
    assert.equal((await start({ name: 'Kemi', type: 'video/mp4', size: 2 * 1024 ** 3 })).status, 400, 'size limit');
    assert.equal((await start({ name: 'Bot', type: 'image/jpeg', size: 10, website: 'x.test' })).status, 400, 'bot trap');
    r = await start({ name: 'Kemi Bello', caption: 'The first dance', type: 'image/jpeg', size: jpeg.length, width: 4000, height: 3000 });
    assert.equal(r.status, 200);
    const up = await r.json();
    assert.ok(up.uploadUrl.startsWith(`/api/memories/${up.id}/upload?k=`), 'local stand-in upload');
    assert.equal((await req(`/api/memories/${up.id}/done`, json('POST', { key: up.key }))).status, 400, 'nothing uploaded yet');
    assert.equal((await req(`/api/memories/${up.id}/upload?k=wrong`, { method: 'PUT', body: jpeg })).status, 404, 'needs the upload key');
    assert.equal((await req(up.uploadUrl, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: jpeg })).status, 200);
    assert.equal((await req(`/api/memories/${up.id}/done`, json('POST', { key: 'wrong' }))).status, 404);
    r = await req(`/api/memories/${up.id}/done`, json('POST', { key: up.key, thumb }));
    assert.deepEqual(await r.json(), { ok: true, status: 'pending' });
    assert.deepEqual((await (await req('/api/memories')).json()).memories, [], 'waits for approval');
    assert.equal((await req('/api/admin/memories')).status, 401);
    let ms = (await (await req('/api/admin/memories', { headers: { cookie: admin } })).json()).memories;
    assert.equal(ms.length, 1);
    assert.equal(ms[0].status, 'pending');
    assert.ok(ms[0].thumb.startsWith('/media/'), 'keeps the preview');
    assert.ok(!('key' in ms[0]) && !('token' in ms[0]), 'no upload secrets on the desk');
    const pendingUrl = ms[0].url;
    assert.equal((await req(pendingUrl)).status, 200, 'the desk can open it');
    assert.equal((await req(pendingUrl.replace(/t=[^&]+/, 't=nope'))).status, 404);
    r = await req(`/api/admin/memories/${up.id}`, json('PATCH', { status: 'approved' }, admin));
    assert.equal(r.status, 200);
    let pub = (await (await req('/api/memories')).json()).memories;
    assert.equal(pub.length, 1);
    assert.equal(pub[0].name, 'Kemi Bello');
    assert.equal(pub[0].caption, 'The first dance');
    assert.equal(pub[0].fromCouple, false);
    const file = await req(pub[0].url);
    assert.equal(file.status, 200);
    assert.deepEqual(Buffer.from(await file.arrayBuffer()), jpeg, 'the original, byte for byte');
    // Hiding takes it off the website and its old link stops working; showing again gives a new one.
    await req(`/api/admin/memories/${up.id}`, json('PATCH', { status: 'hidden' }, admin));
    assert.deepEqual((await (await req('/api/memories')).json()).memories, []);
    assert.equal((await req(pub[0].url)).status, 404, 'old link revoked');
    await req(`/api/admin/memories/${up.id}`, json('PATCH', { status: 'approved' }, admin));
    pub = (await (await req('/api/memories')).json()).memories;
    assert.equal((await req(pub[0].url)).status, 200);
    // The couple's own: straight onto the website, first in line.
    r = await start({ type: 'video/mp4', size: 3000 }, admin);
    const own = await r.json();
    await req(own.uploadUrl, { method: 'PUT', headers: { 'Content-Type': 'video/mp4' }, body: Buffer.alloc(3000, 1) });
    assert.deepEqual(await (await req(`/api/memories/${own.id}/done`, json('POST', { key: own.key }))).json(), { ok: true, status: 'approved' });
    pub = (await (await req('/api/memories')).json()).memories;
    assert.deepEqual(pub.map((m) => [m.kind, m.fromCouple, m.name]), [['video', true, 'Sarah & Damilare'], ['photo', false, 'Kemi Bello']]);
    // A file that didn't arrive whole is turned away.
    r = await start({ name: 'Tunde', type: 'image/png', size: 50000 });
    const short = await r.json();
    await req(short.uploadUrl, { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: Buffer.alloc(100) });
    assert.equal((await req(`/api/memories/${short.id}/done`, json('POST', { key: short.key }))).status, 400);
    ms = (await (await req('/api/admin/memories', { headers: { cookie: admin } })).json()).memories;
    assert.equal(ms.length, 2, 'unfinished uploads stay off the desk');
    for (const m of ms) assert.equal((await req(`/api/admin/memories/${m.id}`, { method: 'DELETE', headers: { cookie: admin } })).status, 200);
    assert.equal((await req(pub[1].url)).status, 404, 'deleted with its file');
    assert.deepEqual((await (await req('/api/memories')).json()).memories, []);
  }

  // Two domains: links point at the invite site; the trad calendar is not offered on the public site
  process.env.BASE_URL = 'http://public.test';
  process.env.INVITE_URL = 'http://invite.test';
  r = await req('/api/admin/guests', { headers: { cookie: admin, 'X-Forwarded-Host': 'public.test' } });
  assert((await r.json()).guests[0].link.startsWith('http://invite.test/i/'));
  assert.equal((await req('/calendar/trad.ics', { headers: { 'X-Forwarded-Host': 'public.test' } })).status, 404);
  assert.equal((await req('/calendar/trad.ics', { headers: { 'X-Forwarded-Host': 'invite.test' } })).status, 200);

  // ---------- WhatsApp Cloud API (Meta mocked) ----------
  const wa = require('../src/whatsapp');
  const meta = { calls: [], template: {
    name: 'oluwabioye_invitation', language: 'en_GB', status: 'APPROVED', category: 'MARKETING',
    components: [
      { type: 'BODY', text: 'Dear {{1}}, … Kindly RSVP by {{2}}.', example: { body_text: [['Tope Omidiji', '30 November 2026']] } },
      { type: 'FOOTER', text: '#TheMakingOfOluwabioye' },
      { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'View invitation', url: 'http://invite.test/i/{{1}}', example: ['http://invite.test/i/B27CVE'] }] },
    ],
  } };
  meta.alert = {
    name: 'guest_reply_alert', language: 'en', status: 'APPROVED', category: 'UTILITY',
    components: [
      { type: 'BODY', text: 'Guest reply: {{1}} replied to their invitation: {{2}}', example: { body_text: [['Tope Omidiji', 'Thank you, we will be there!']] } },
      { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Open inbox', url: 'http://public.test/{{1}}', example: ['http://public.test/admin/inbox'] }] },
    ],
  };
  const reply = (status, o) => ({ ok: status < 400, status, json: async () => o });
  wa._setFetch(async (url, opts) => {
    const u = new URL(url);
    u.pathname = u.pathname.replace(/^\/v\d+\.\d+/, '');
    const call = { path: u.pathname, auth: opts.headers.Authorization, body: opts.body };
    meta.calls.push(call);
    if (u.pathname === '/debug_token') return reply(200, { data: { is_valid: true, expires_at: 0, granular_scopes: [{ scope: 'whatsapp_business_management', target_ids: ['WABA1'] }] } });
    if (u.pathname === '/WABA1/message_templates') return reply(200, { data: [meta.template, meta.alert, meta.church, meta.reminder, meta.thanks].filter(Boolean).filter((t) => t.name === u.searchParams.get('name')) });
    if (u.pathname === '/PHONE1') return reply(200, { display_phone_number: '+234 807 269 2636', verified_name: 'Dabioye Solutions', quality_rating: 'GREEN' });
    if (u.pathname === '/PHONE1/media') return reply(200, { id: 'MEDIA1' });
    if (u.pathname === '/PHONE1/messages') {
      call.json = JSON.parse(opts.body);
      if (call.json.to === '2348000000000') return reply(400, { error: { message: 'Recipient not on WhatsApp' } });
      return reply(200, { messages: [{ id: 'wamid.' + meta.calls.length }] });
    }
    return reply(404, { error: { message: 'Unknown path ' + u.pathname } });
  });
  const lastSend = () => meta.calls.filter((c) => c.path === '/PHONE1/messages').at(-1).json;
  assert.equal(wa.toWaNumber('0803 123 4567'), '2348031234567');
  assert.equal(wa.toWaNumber('+44 7700 900123'), '447700900123');
  assert.equal(wa.toWaNumber('0803'), '');
  r = await req('/api/admin/whatsapp', { headers: { cookie: admin } });
  assert.deepEqual(await r.json(), { configured: false, ready: false, autoSend: false });
  r = await req('/api/admin/guests', json('POST', { name: 'No Api Yet', phone: '08030000001' }, admin));
  assert.equal((await r.json()).whatsapp, null, 'no send before API is configured');
  Object.assign(process.env, { WHATSAPP_TOKEN: 'tok', WHATSAPP_PHONE_ID: 'PHONE1', WHATSAPP_WABA_ID: 'WABA1', WHATSAPP_APP_SECRET: 'appsecret', WHATSAPP_VERIFY_TOKEN: 'verifyme' });
  r = await req('/api/admin/guests', json('POST', { name: 'Not Auto', phone: '08030000002' }, admin));
  assert.equal((await r.json()).whatsapp, null, 'auto-send is off by default');

  // The desk's view: the approved template, read from Meta, and the message as one guest will read it
  r = await req(`/api/admin/whatsapp?guest=${g.id}`, { headers: { cookie: admin } });
  const st = await r.json();
  assert.equal(st.ready, true, JSON.stringify(st));
  assert.deepEqual(st.problems, []);
  assert.equal(st.template.language, 'en_GB');
  assert.equal(st.template.needsImage, false);
  assert.equal(st.phone.display_phone_number, '+234 807 269 2636');
  assert.equal(st.preview, 'Dear Tope Omidiji, … Kindly RSVP by 30 November 2026.\n\n#TheMakingOfOluwabioye');
  assert(meta.calls.every((c) => c.auth === 'Bearer tok'));

  await req('/api/admin/site', json('PUT', { waAutoSend: true }, admin));
  r = await req('/api/admin/guests', json('POST', { name: 'Ada Lovelace', phone: '0803 555 0000' }, admin));
  const ada = await r.json();
  assert(ada.whatsapp && ada.whatsapp.ok, 'auto-sent on add: ' + JSON.stringify(ada.whatsapp));
  assert.equal(ada.waStatus, 'accepted');
  assert(ada.sentAt);
  assert.deepEqual(lastSend(), {
    messaging_product: 'whatsapp', recipient_type: 'individual', to: '2348035550000', type: 'template',
    template: { name: 'oluwabioye_invitation', language: { code: 'en_GB' }, components: [
      { type: 'body', parameters: [{ type: 'text', text: 'Ada Lovelace' }, { type: 'text', text: '30 November 2026' }] },
      { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: ada.code }] },
    ] },
  });
  r = await req('/api/admin/import', json('POST', { csv: 'name,phone,channel\nBad Number,08000000000,whatsapp\nGood One,08031112223,whatsapp\nPrinted,08031112224,physical' }, admin));
  const imp = await r.json();
  assert.equal(imp.added, 3);
  assert.equal(imp.whatsapp.sent, 1);
  assert.deepEqual(imp.whatsapp.failed, ['Bad Number: Recipient not on WhatsApp']);
  r = await req('/api/admin/whatsapp/send-pending', json('POST', {}, admin));
  const pend = await r.json();
  assert.equal(pend.sent, 3, 'earlier guests picked up by send-pending: ' + JSON.stringify(pend));
  assert.equal(pend.remaining, 0);
  const all = (await (await req('/api/admin/guests', { headers: { cookie: admin } })).json());
  const bad = all.guests.find((x) => x.name === 'Bad Number');
  assert.deepEqual([bad.waStatus, bad.waError, bad.sentAt], ['failed', 'Recipient not on WhatsApp', null]);
  assert(all.activity.some((a) => a.type === 'wafailed' && a.name === 'Bad Number'));
  assert(!all.guests.find((x) => x.name === 'Printed').waMessageId, 'printed-card guests are skipped');

  // Webhook: Meta's challenge, then signed delivery receipts that never go backwards
  assert.equal(await (await req('/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=verifyme&hub.challenge=42')).text(), '42');
  assert.equal((await req('/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=nope&hub.challenge=42')).status, 403);
  const hook = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: ada.whatsapp.id, status: 'read', timestamp: '1790000000' }, { id: ada.whatsapp.id, status: 'delivered' }] } }] }] });
  const sig = 'sha256=' + require('crypto').createHmac('sha256', 'appsecret').update(hook).digest('hex');
  assert.equal((await req('/api/whatsapp/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=bad' }, body: hook })).status, 401);
  assert.equal((await req('/api/whatsapp/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig }, body: hook })).status, 200);
  assert.equal((await store.byId(ada.id)).waStatus, 'read', 'read is not downgraded by a late delivered');

  // Replies: saved to the guest's thread and the activity feed, with an alert to the couple's own phone
  process.env.WHATSAPP_ALERT_TO = '0801 111 2222';
  const signed = (o) => { const b = JSON.stringify(o); return { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=' + require('crypto').createHmac('sha256', 'appsecret').update(b).digest('hex') }, body: b }; };
  const incoming = (from, id, text, name, ts = Math.floor(Date.now() / 1000)) => ({ entry: [{ changes: [{ field: 'messages', value: {
    messaging_product: 'whatsapp', contacts: [{ profile: { name }, wa_id: from }],
    messages: [{ from, id, timestamp: String(ts), type: 'text', text: { body: text } }],
  } }] }] });
  const sendsTo = (to) => meta.calls.filter((c) => c.path === '/PHONE1/messages' && c.json.to === to).map((c) => c.json);
  r = await req('/api/whatsapp/webhook', signed(incoming('2348035550000', 'wamid.in1', 'Thank you!\n\nWe’ll be there', 'Ada L')));
  assert.equal(r.status, 200);
  assert.equal((await req('/api/whatsapp/webhook', signed(incoming('2348035550000', 'wamid.in1', 'Thank you!\n\nWe’ll be there', 'Ada L')))).status, 200, 'retries are fine');
  const alerts = sendsTo('2348011112222');
  assert.equal(alerts.length, 1, 'one alert, even when Meta retries');
  assert.deepEqual(alerts[0].template, { name: 'guest_reply_alert', language: { code: 'en' }, components: [
    { type: 'body', parameters: [{ type: 'text', text: 'Ada Lovelace' }, { type: 'text', text: 'Thank you! We’ll be there' }] },
    { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: `admin/inbox?thread=${ada.id}` }] },
  ] });
  assert((await store.byId(ada.id)).waLastInAt, 'the guest’s 24-hour window is open');
  await req('/api/whatsapp/webhook', signed(incoming('447700900123', 'wamid.in2', 'Who is this?', 'Stranger', Math.floor(Date.now() / 1000) + 1)));
  await req('/api/whatsapp/webhook', signed(incoming('2348031112223', 'wamid.in3', 'Late reply', 'Good', Math.floor(Date.now() / 1000) - 2 * 86400)));
  r = await req('/api/admin/inbox', { headers: { cookie: admin } });
  const inbox = await r.json();
  const byName = (list, name) => list.threads.find((t) => t.name === name);
  assert.deepEqual(inbox.threads.filter((t) => t.name !== 'Tope Omidiji').map((t) => [t.name, t.unread]), [['Stranger', 1], ['Ada Lovelace', 1], ['Good One', 1]]);
  assert.equal(byName(inbox, 'Stranger').thread, 'p:447700900123');
  // Tope's RSVP note from the invitation page came to the inbox too, but doesn't open a WhatsApp window
  const tope = byName(inbox, 'Tope Omidiji');
  assert.deepEqual([tope.thread, tope.last.text, tope.windowUntil], [g.id, 'RSVP: Joyfully accepts\n\nCan’t wait', null]);
  r = await req('/api/admin/guests', { headers: { cookie: admin } });
  assert((await r.json()).activity.some((a) => a.type === 'wareply' && a.name === 'Ada Lovelace' && a.extra.startsWith('Thank you!')));
  r = await req(`/api/admin/inbox/${ada.id}`, { headers: { cookie: admin } });
  const thread = await r.json();
  assert.deepEqual(thread.messages.map((m) => [m.dir, m.text]), [['in', 'Thank you!\n\nWe’ll be there']]);
  assert(new Date(thread.windowUntil) > new Date());
  assert.equal(byName(await (await req('/api/admin/inbox', { headers: { cookie: admin } })).json(), 'Ada Lovelace').unread, 0, 'opening a thread marks it read');
  r = await req(`/api/admin/inbox/${ada.id}/reply`, json('POST', { text: 'See you on the 17th!' }, admin));
  const out = await r.json();
  assert.equal(r.status, 200, JSON.stringify(out));
  assert.deepEqual(sendsTo('2348035550000').at(-1), { messaging_product: 'whatsapp', recipient_type: 'individual', to: '2348035550000', type: 'text', text: { body: 'See you on the 17th!', preview_url: true } });
  await req('/api/whatsapp/webhook', signed({ entry: [{ changes: [{ value: { statuses: [{ id: out.id, status: 'delivered' }] } }] }] }));
  r = await req(`/api/admin/inbox/${ada.id}`, { headers: { cookie: admin } });
  assert.deepEqual((await r.json()).messages.map((m) => [m.dir, m.text, m.status || '']), [['in', 'Thank you!\n\nWe’ll be there', ''], ['out', 'See you on the 17th!', 'delivered']]);
  assert.equal((await req('/api/admin/inbox/p:447700900123/reply', json('POST', { text: 'Hi' }, admin))).status, 200, 'numbers not on the list can be answered too');
  const goodId = byName(inbox, 'Good One').thread;
  r = await req(`/api/admin/inbox/${goodId}/reply`, json('POST', { text: 'Sorry for the delay' }, admin));
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /24-hour window has closed/);
  assert.equal((await req(`/api/admin/inbox/${goodId}`, { headers: { cookie: gate } })).status, 401);
  // A decline from the invitation page brings its reason to the inbox and the couple's phone
  r = await req(`/api/invite/${ada.code}/rsvp`, json('POST', { response: 'no', note: ' Travelling that week, so sorry ' }));
  assert.equal((await r.json()).guest.rsvp, 'no');
  assert.deepEqual(sendsTo('2348011112222').at(-1).template.components[0].parameters.map((p) => p.text), ['Ada Lovelace', 'RSVP: Regretfully declines Travelling that week, so sorry']);
  r = await req(`/api/admin/inbox/${ada.id}`, { headers: { cookie: admin } });
  const adaThread = await r.json();
  assert.equal(adaThread.messages.at(-1).text, 'RSVP: Regretfully declines\n\nTravelling that week, so sorry');
  assert(new Date(adaThread.windowUntil) > new Date(), 'her earlier WhatsApp message still keeps the window open');

  // A template that starts with an image gets each guest's card: from the desk, or drawn by the server
  meta.template = { ...meta.template, components: [{ type: 'HEADER', format: 'IMAGE' }, ...meta.template.components] };
  wa._reset();
  r = await req(`/api/admin/guests/${g.id}/whatsapp`, { method: 'POST', headers: { cookie: admin, 'Content-Type': 'image/jpeg' }, body: png });
  let one = await r.json();
  assert.equal(r.status, 200, JSON.stringify(one));
  const upload = meta.calls.filter((c) => c.path === '/PHONE1/media').at(-1);
  assert(upload.body instanceof FormData && (await upload.body.get('file').arrayBuffer()).byteLength === png.length, 'card uploaded');
  assert.deepEqual(lastSend().template.components[0], { type: 'header', parameters: [{ type: 'image', image: { id: 'MEDIA1' } }] });
  assert.equal(one.guest.waMessageId, one.id);
  // Without a card from the desk, the server draws the guest's card itself (here first without any artwork)
  r = await req(`/api/admin/guests/${g.id}/whatsapp`, { method: 'POST', headers: { cookie: admin } });
  one = await r.json();
  assert.equal(r.status, 400);
  assert.match(one.error, /Couldn’t draw Tope Omidiji’s card/);
  const art = require('fs').readFileSync(require('path').join(__dirname, '../../web/site-assets/invite/img/invite-trad.jpg'));
  r = await req('/api/admin/media', { method: 'POST', headers: { cookie: admin, 'Content-Type': 'image/jpeg' }, body: art });
  const artUrl = (await r.json()).url;
  await req('/api/admin/site', json('PUT', { invitationArt: { trad: artUrl }, nameFont: 'Cookie' }, admin));
  const cardUploaded = async () => {
    const f = meta.calls.filter((c) => c.path === '/PHONE1/media').at(-1).body.get('file');
    const meta2 = await require('sharp')(Buffer.from(await f.arrayBuffer())).metadata();
    return [meta2.format, meta2.width, meta2.height];
  };
  r = await req(`/api/admin/guests/${g.id}/whatsapp`, { method: 'POST', headers: { cookie: admin } });
  assert.equal(r.status, 200, JSON.stringify(await r.clone().json()));
  assert.deepEqual(await cardUploaded(), ['jpeg', 1024, 1536], 'the server drew a full-size card');
  // Send all pending and automatic sending draw cards too; guests not invited to the traditional wedding get none
  await req('/api/admin/site', json('PUT', { waAutoSend: false }, admin));
  const churchOnly = await (await req('/api/admin/guests', json('POST', { name: 'Church Only', phone: '08030000010', events: ['church'] }, admin))).json();
  const waiting = await (await req('/api/admin/guests', json('POST', { name: 'Pending With Card', phone: '08030000013' }, admin))).json();
  r = await req('/api/admin/whatsapp/send-pending', json('POST', {}, admin));
  const pend2 = await r.json();
  assert.equal(r.status, 200, JSON.stringify(pend2));
  assert(pend2.sent >= 1 && (await store.byId(waiting.id)).waMessageId, 'pending guests sent with their cards');
  assert.deepEqual(await cardUploaded(), ['jpeg', 1024, 1536]);
  assert(!(await store.byId(churchOnly.id)).waMessageId, 'church-only guests are not sent the traditional card');
  await req('/api/admin/site', json('PUT', { waAutoSend: true }, admin));
  r = await req('/api/admin/guests', json('POST', { name: 'Auto With Card', phone: '08030000011' }, admin));
  const autoCard = await r.json();
  assert(autoCard.whatsapp && autoCard.whatsapp.ok, 'auto-send goes with a server-drawn card: ' + JSON.stringify(autoCard.whatsapp));
  assert.deepEqual(await cardUploaded(), ['jpeg', 1024, 1536]);
  r = await req('/api/admin/guests', json('POST', { name: 'Auto Church Only', phone: '08030000012', events: ['church'] }, admin));
  assert.equal((await r.json()).whatsapp, null, 'no traditional card for a church-only guest');

  // The church template: once approved, church guests get it with their church card (drawn from the public
  // site's artwork), guests invited to both get both, and each send is tracked on its own
  const churchArt = require('fs').readFileSync(require('path').join(__dirname, '../../web/site-assets/public/img/church-card.jpg'));
  const realFetch = global.fetch;
  global.fetch = (url, o) => (String(url) === 'http://public.test/img/church-card.jpg' ? Promise.resolve(new Response(churchArt)) : realFetch(url, o));
  let st2 = await (await req('/api/admin/whatsapp', { headers: { cookie: admin } })).json();
  assert.equal(st2.churchReady, false, 'no church template yet');
  assert.match(st2.churchTemplate.error, /No template called “oluwabioye_church_invitation”/);
  meta.church = {
    name: 'oluwabioye_church_invitation', language: 'en_GB', status: 'APPROVED', category: 'MARKETING',
    components: [
      { type: 'HEADER', format: 'IMAGE' },
      { type: 'BODY', text: 'Dear {{1}}, … We look forward to celebrating with you.', example: { body_text: [['Tope Omidiji']] } },
      { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Details and directions', url: 'http://public.test' }] },
    ],
  };
  wa._reset();
  st2 = await (await req(`/api/admin/whatsapp?guest=${churchOnly.id}&kind=church`, { headers: { cookie: admin } })).json();
  assert.equal(st2.churchReady, true);
  assert.equal(st2.preview, 'Dear Church Only, … We look forward to celebrating with you.');
  r = await req('/api/admin/guests', json('POST', { name: 'Both Events', phone: '08030000014' }, admin));
  const both = await r.json();
  assert.equal(both.whatsapp.sent, 2, 'auto-send sends both invitations: ' + JSON.stringify(both.whatsapp));
  const bothSends = sendsTo('2348030000014');
  assert.deepEqual(bothSends.map((m) => m.template.name), ['oluwabioye_invitation', 'oluwabioye_church_invitation'], 'traditional first, then church');
  assert.deepEqual(await cardUploaded(), ['jpeg', 1024, 1536], 'the church card was drawn on the server');
  const bothNow = await store.byId(both.id);
  assert(bothNow.waMessageId && bothNow.waChurchMessageId && bothNow.waMessageId !== bothNow.waChurchMessageId);
  await req('/api/admin/site', json('PUT', { waAutoSend: false }, admin));
  r = await req('/api/admin/whatsapp/send-pending', json('POST', {}, admin));
  assert.equal(r.status, 200);
  assert((await store.byId(churchOnly.id)).waChurchMessageId, 'church-only guests are sent the church invitation');
  assert.equal(sendsTo('2348030000010').at(-1).template.name, 'oluwabioye_church_invitation');
  assert((await store.byId(waiting.id)).waChurchMessageId, 'guests already sent the traditional one get the church one too');
  // The church message's delivery is tracked separately
  const chHook = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: bothNow.waChurchMessageId, status: 'delivered' }] } }] }] });
  await req('/api/whatsapp/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=' + require('crypto').createHmac('sha256', 'appsecret').update(chHook).digest('hex') }, body: chHook });
  assert.deepEqual([(await store.byId(both.id)).waChurchStatus, (await store.byId(both.id)).waStatus], ['delivered', 'accepted']);
  // Resending one invitation by kind
  r = await req(`/api/admin/guests/${both.id}/whatsapp?kind=church`, { method: 'POST', headers: { cookie: admin } });
  assert.equal(r.status, 200);
  assert.notEqual((await store.byId(both.id)).waChurchMessageId, bothNow.waChurchMessageId, 'a resend records the new message');
  global.fetch = realFetch;
  await req('/api/admin/site', json('PUT', { waAutoSend: true }, admin));

  // Several guests at once: change the events they are invited to
  r = await req('/api/admin/guests/bulk', json('POST', { ids: [both.id, waiting.id, 'nope'], events: ['church'] }, admin));
  const bulk = await r.json();
  assert.equal(bulk.guests.length, 2);
  assert(bulk.guests.every((x) => x.events.join() === 'church' && x.message.startsWith('Dear ')), 'returned with their new message');
  assert.deepEqual((await store.byId(waiting.id)).events, ['church']);
  assert.equal((await req('/api/admin/guests/bulk', json('POST', { ids: [both.id], events: [] }, admin))).status, 400);
  assert.equal((await req('/api/admin/guests/bulk', json('POST', { ids: [both.id], events: ['trad'] }, gate))).status, 401);

  const cfg = require('../src/config');
  // The countdown reminder: days to the ceremony like the website's countdown, the guest's own day, and a link
  meta.reminder = {
    name: 'oluwabioye_countdown', language: 'en', status: 'APPROVED', category: 'UTILITY', parameter_format: 'NAMED',
    components: [
      { type: 'BODY', text: 'Dear {{guest_name}},\n\nJust {{countdown}} to go!\n\n{{event_details}}\n\nSee you soon.',
        example: { body_text_named_params: [{ param_name: 'guest_name', example: 'Tope Omidiji' }, { param_name: 'countdown', example: '21 days' }, { param_name: 'event_details', example: 'The Wedding Ceremony is at 10:00 AM.' }] } },
      { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'View invitation', url: 'http://public.test/{{1}}', example: ['http://public.test/i/B27CVE'] }] },
    ],
  };
  wa._reset();
  // Counted from a fixed day before the wedding, so this keeps passing after it.
  const realNow = Date.now;
  Date.now = () => new Date(cfg.events.church.startsAt).getTime() - 10.5 * 86400e3;
  st2 = await (await req(`/api/admin/whatsapp?guest=${waiting.id}&kind=reminder`, { headers: { cookie: admin } })).json();
  assert.equal(st2.reminderReady, true);
  const days = 10;
  assert.match(st2.preview, new RegExp(`^Dear Pending With Card,\n\nJust ${days} days to go!\n\nThe Wedding Ceremony is at 10:00 AM at RCCG`), st2.preview);
  const tradOnly = await (await req('/api/admin/guests', json('POST', { name: 'Trad Only', phone: '08030000015', events: ['trad'] }, admin))).json();
  const tradBefore = (await store.byId(tradOnly.id)).waMessageId;
  r = await req(`/api/admin/guests/${tradOnly.id}/whatsapp?kind=reminder`, { method: 'POST', headers: { cookie: admin } });
  assert.equal(r.status, 200, JSON.stringify(await r.clone().json()));
  const rem = sendsTo('2348030000015').at(-1);
  assert.equal(rem.template.name, 'oluwabioye_countdown');
  assert.deepEqual(rem.template.components[0].parameters.map((p) => [p.parameter_name, p.text]), [
    ['guest_name', 'Trad Only'], ['countdown', `${days} days`], ['event_details', cfg.reminderDetails.trad],
  ]);
  assert.deepEqual(rem.template.components[1].parameters, [{ type: 'text', text: `i/${tradOnly.code}` }], 'links to their invitation through the website');
  const remGuest = await store.byId(tradOnly.id);
  assert(remGuest.waReminderMessageId && remGuest.waReminderStatus === 'accepted');
  assert.equal(remGuest.waMessageId, tradBefore, 'a reminder is not an invitation');
  r = await req(`/api/admin/guests/${waiting.id}/whatsapp?kind=reminder`, { method: 'POST', headers: { cookie: admin } });
  assert.equal(sendsTo('2348030000013').at(-1).template.components[1].parameters[0].text, '?from=reminder', 'church-only guests go to the website');
  const remHook = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: remGuest.waReminderMessageId, status: 'read', timestamp: '1790000000' }] } }] }] });
  await req('/api/whatsapp/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=' + require('crypto').createHmac('sha256', 'appsecret').update(remHook).digest('hex') }, body: remHook });
  assert.equal((await store.byId(tradOnly.id)).waReminderStatus, 'read');
  assert.notEqual((await store.byId(tradOnly.id)).waStatus, 'read');
  // Once the ceremony has started there is nothing to count down to, so no reminder goes.
  Date.now = () => new Date(cfg.events.church.startsAt).getTime() + 3600e3;
  const remsBefore = sendsTo('2348030000015').length;
  r = await req(`/api/admin/guests/${tradOnly.id}/whatsapp?kind=reminder`, { method: 'POST', headers: { cookie: admin } });
  assert.match(JSON.stringify(await r.json()), /nothing to count down to/);
  assert.equal(sendsTo('2348030000015').length, remsBefore, 'no reminder after the day');
  Date.now = realNow;

  const churchCards = require('../src/church-cards');
  // The thank-you from the Business number, once its template is approved: once per person, recorded on both lists.
  r = await req('/api/admin/whatsapp', { headers: { cookie: admin } });
  assert.equal((await r.json()).thanksReady, false, 'not until the thank-you template is approved');
  meta.thanks = {
    name: 'oluwabioye_thank_you', language: 'en', status: 'APPROVED', category: 'MARKETING', parameter_format: 'NAMED',
    components: [{ type: 'BODY', text: 'Dear {{guest_name}},\n\nThank you for being part of our wedding celebrations.',
      example: { body_text_named_params: [{ param_name: 'guest_name', example: 'Tope Omidiji' }] } }],
  };
  wa._reset();
  assert.equal((await (await req('/api/admin/whatsapp', { headers: { cookie: admin } })).json()).thanksReady, true);
  assert.match((await (await req('/api/admin/thanks/whatsapp?name=Both%20Lists', { headers: { cookie: admin } })).json()).preview, /^Dear Both Lists,\n\nThank you/);
  const bothG = await (await req('/api/admin/guests', json('POST', { name: 'Both Lists', phone: '08030000031', events: ['church'] }, admin))).json();
  const [bothC] = (await (await req('/api/admin/church-cards', json('POST', { name: 'Both Lists (church)', phone: '+234 803 000 0031' }, admin))).json()).cards;
  assert.equal((await req('/api/admin/thanks/whatsapp', json('POST', { guests: [bothG.id], cards: [bothC.id] }))).status, 401);
  r = await req('/api/admin/thanks/whatsapp', json('POST', { guests: [bothG.id], cards: [bothC.id] }, admin));
  assert.equal(r.status, 200, JSON.stringify(await r.clone().json()));
  const thx = sendsTo('2348030000031').filter((m) => m.template.name === 'oluwabioye_thank_you');
  assert.equal(thx.length, 1, 'one message for one person on both lists');
  assert.equal(thx[0].template.name, 'oluwabioye_thank_you');
  assert.deepEqual(thx[0].template.components[0].parameters.map((p) => [p.parameter_name, p.text]), [['guest_name', 'Both Lists']]);
  const thxG = await store.byId(bothG.id);
  assert(thxG.thankedAt && thxG.waThanksStatus === 'accepted' && thxG.waThanksMessageId, 'recorded on the guest');
  assert(!thxG.waMessageId, 'a thank-you is not an invitation');
  const thxC = await churchCards.byId(bothC.id);
  assert(thxC.thankedAt && thxC.waThanksMessageId === thxG.waThanksMessageId, 'recorded on the church invitation');
  const thxHook = JSON.stringify({ entry: [{ changes: [{ value: { statuses: [{ id: thxG.waThanksMessageId, status: 'delivered', timestamp: '1790000000' }] } }] }] });
  await req('/api/whatsapp/webhook', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=' + require('crypto').createHmac('sha256', 'appsecret').update(thxHook).digest('hex') }, body: thxHook });
  assert.equal((await store.byId(bothG.id)).waThanksStatus, 'delivered');
  // A church invitation to a group chat has no number: it fails, and says why.
  const [groupC] = (await (await req('/api/admin/church-cards', json('POST', { name: 'Choir group' }, admin))).json()).cards;
  r = await req('/api/admin/thanks/whatsapp', json('POST', { cards: [groupC.id] }, admin));
  assert.equal(r.status, 502);
  assert.match((await r.json()).error, /no valid WhatsApp number/);
  assert.equal((await churchCards.byId(groupC.id)).waThanksStatus, 'failed');
  for (const c of [bothC, groupC]) await req(`/api/admin/church-cards/${c.id}`, { method: 'DELETE', headers: { cookie: admin } });
  await req(`/api/admin/guests/${bothG.id}`, { method: 'DELETE', headers: { cookie: admin } });

  // ---------- Email invitations (a stand-in mail server) ----------
  const mail = require('../src/email');
  assert.deepEqual(await (await req('/api/admin/email', { headers: { cookie: admin } })).json(), { configured: false, from: '' });
  r = await req('/api/admin/guests', json('POST', { name: 'No Mail Yet', phone: '08030000020', email: 'nomail@x.test' }, admin));
  assert.equal((await r.json()).email, null, 'no email before it is set up');
  Object.assign(process.env, { SMTP_HOST: 'json', SMTP_USER: 'invites@x.test', SMTP_PASS: 'pw', MAIL_FROM: 'Sarah & Damilare <invites@x.test>' });
  assert.deepEqual(await (await req('/api/admin/email', { headers: { cookie: admin } })).json(), { configured: true, from: 'Sarah & Damilare <invites@x.test>' });
  // Automatic sending is on: a guest with an email gets it by email as well as WhatsApp, with their card
  r = await req('/api/admin/guests', json('POST', { name: 'Ngozi Eze', phone: '08030000021', email: 'ngozi@x.test' }, admin));
  const ngozi = await r.json();
  assert(ngozi.email && ngozi.email.ok, 'emailed on add: ' + JSON.stringify(ngozi.email));
  assert(ngozi.whatsapp && ngozi.whatsapp.ok, 'and sent on WhatsApp');
  assert(ngozi.emailSentAt && !ngozi.emailError);
  let m = mail._sent.at(-1);
  assert.equal(m.subject, 'Sarah & Damilare invite you to The Making of Oluwabioye');
  assert.deepEqual([m.from.address, m.to[0].address, m.to[0].name], ['invites@x.test', 'ngozi@x.test', 'Ngozi Eze']);
  assert(m.text.includes(`/i/${ngozi.code}`) && m.html.includes(`/i/${ngozi.code}`), 'the invitation link is in the email');
  assert.deepEqual([m.attachments.length, m.attachments[0].cid, m.attachments[0].contentType], [1, 'card', 'image/jpeg']);
  assert.deepEqual((await require('sharp')(Buffer.from(m.attachments[0].content, 'base64')).metadata()).width, 1024, 'the card is attached full size');
  r = await req('/api/admin/guests', json('GET', undefined, admin));
  assert((await r.json()).activity.some((a) => a.type === 'sent' && a.name === 'Ngozi Eze' && a.extra === 'Email'));
  // Church-only guests are emailed without the traditional card; a guest without an email isn't emailed
  r = await req('/api/admin/guests', json('POST', { name: 'Church Mail', phone: '08030000022', email: 'church@x.test', events: ['church'] }, admin));
  assert((await r.json()).email.ok);
  assert.equal(mail._sent.at(-1).attachments.length, 0);
  r = await req('/api/admin/guests', json('POST', { name: 'Phone Only', phone: '08030000023' }, admin));
  assert.equal((await r.json()).email, null);
  // Imported guests with emails are emailed one by one
  const before = mail._sent.length;
  r = await req('/api/admin/import', json('POST', { csv: 'name,phone,email\nImport Mail One,08030000024,one@x.test\nImport Mail Two,08030000025,not-an-email\nImport No Mail,08030000026,' }, admin));
  const impMail = await r.json();
  assert.deepEqual(impMail.email, { sent: 1, failed: [] }, JSON.stringify(impMail.email));
  assert.equal(mail._sent.length, before + 1);
  // From the desk: one guest at a time (here someone added before email was set up)
  const noMail = (await (await req('/api/admin/guests', { headers: { cookie: admin } })).json()).guests.find((x) => x.name === 'No Mail Yet');
  r = await req(`/api/admin/guests/${noMail.id}/email`, json('POST', {}, admin));
  assert.equal(r.status, 200);
  assert.equal(mail._sent.at(-1).to[0].address, 'nomail@x.test');
  r = await req(`/api/admin/guests/${ngozi.id}`, json('PATCH', { email: 'broken' }, admin));
  r = await req(`/api/admin/guests/${ngozi.id}/email`, json('POST', {}, admin));
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /no valid email/);
  assert.equal((await req(`/api/admin/guests/${ngozi.id}/email`, json('POST', {}, gate))).status, 401);

  // ---------- "Let us create your own event site" enquiries ----------
  r = await req('/api/leads', json('POST', { name: '', email: 'x@y.test', event: 'Wedding' }));
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /your name/);
  r = await req('/api/leads', json('POST', { name: 'Kunle', event: 'Birthday' }));
  assert.match((await r.json()).error, /email address or phone/);
  r = await req('/api/leads', json('POST', { name: 'Kunle', phone: '0803', event: 'Other' }));
  assert.match((await r.json()).error, /what kind of event/);
  const sentBefore = mail._sent.length;
  process.env.LEADS_TO = 'hello@x.test';
  r = await req('/api/leads', json('POST', {
    name: 'Kunle Bakare', email: 'kunle@x.test', phone: '0803 000 1111', event: 'Other', otherEvent: '50th anniversary',
    date: '2027-03-14', location: 'Ibadan', guests: '180', features: ['RSVP and guest list', 'Not a feature'], budget: 'Flexible',
    details: 'A surprise for my parents.', contactBy: 'WhatsApp', from: 'sarahanddamilare.dabioye.com',
  }));
  assert.deepEqual(await r.json(), { ok: true });
  const [toTeam, toKunle] = mail._sent.slice(sentBefore);
  assert.deepEqual([toTeam.to[0].address, toTeam.replyTo[0].address, toTeam.subject], ['hello@x.test', 'kunle@x.test', 'New event site enquiry: 50th anniversary · Kunle Bakare']);
  assert(toTeam.text.includes('Expected guests: 180') && toTeam.text.includes('Wants: RSVP and guest list') && !toTeam.text.includes('Not a feature'));
  assert.equal(toKunle.to[0].address, 'kunle@x.test');
  assert.match(toKunle.text, /your 50th anniversary/);
  r = await req('/api/admin/leads', { headers: { cookie: admin } });
  const ls = await r.json();
  assert.equal(ls.sentTo, 'hello@x.test');
  assert.deepEqual([ls.leads[0].name, ls.leads[0].event, ls.leads[0].otherEvent, ls.leads[0].guests], ['Kunle Bakare', 'Other', '50th anniversary', 180]);
  assert.equal((await req('/api/admin/leads')).status, 401, 'enquiries are private');
  // The bot trap: accepted quietly, nothing saved or sent
  r = await req('/api/leads', json('POST', { name: 'Bot', email: 'b@x.test', event: 'Wedding', website: 'spam.example' }));
  assert.deepEqual(await r.json(), { ok: true });
  assert.equal((await (await req('/api/admin/leads', { headers: { cookie: admin } })).json()).leads.length, 1);
  assert.equal((await req(`/api/admin/guests/${g.id}/whatsapp`, { method: 'POST', headers: { cookie: gate } })).status, 401);
  await req('/api/admin/site', json('PUT', { waAutoSend: false }, admin));

  // ---------- church invitation cards for people and groups ----------
  assert.equal((await req('/api/admin/church-cards')).status, 401, 'admin only');
  assert.equal((await req('/api/admin/church-cards', json('POST', { name: ' ' }, admin))).status, 400);
  r = await req('/api/admin/church-cards', json('POST', { cards: [{ name: 'RCCG  Youth Choir' }, { name: 'Aunty Bose', phone: '0803 000 1111' }] }, admin));
  const made = (await r.json()).cards;
  assert.deepEqual(made.map((c) => c.name), ['RCCG Youth Choir', 'Aunty Bose']);
  assert.match(made[0].message, /^Dear RCCG Youth Choir,\n/);
  assert.match(made[0].message, /Thursday, 17 December 2026 at 10:00 AM/);
  assert(made[0].message.includes('/rsvp'), 'points to the church RSVP while it is open');
  assert(!/\/i\//.test(made[0].message), 'no private invitation link');
  r = await req('/api/admin/church-cards', { headers: { cookie: admin } });
  let cc = await r.json();
  assert.deepEqual(cc.cards.map((c) => c.name), ['Aunty Bose', 'RCCG Youth Choir']);
  assert.equal(cc.card.art, '/img/church-card.jpg');
  r = await req(`/api/admin/church-cards/${made[1].id}`, json('PATCH', { sent: true }, admin));
  assert((await r.json()).sentAt, 'marked sent');
  assert.equal((await req('/api/admin/church-cards/nope', json('PATCH', { sent: true }, admin))).status, 404);
  // Sent from the couple's WhatsApp Business number with the church template: a preview first, then the send.
  r = await (await req(`/api/admin/church-cards/${made[1].id}/whatsapp`, { headers: { cookie: admin } })).json();
  assert.equal(r.preview, 'Dear Aunty Bose, … We look forward to celebrating with you.');
  r = await req(`/api/admin/church-cards/${made[1].id}/whatsapp`, { method: 'POST', headers: { cookie: admin, 'Content-Type': 'image/jpeg' }, body: churchArt });
  let sentCard = await r.json();
  assert.equal(r.status, 200, JSON.stringify(sentCard));
  assert.equal(sentCard.card.waStatus, 'accepted');
  const bose = sendsTo('2348030001111').at(-1);
  assert.equal(bose.template.name, 'oluwabioye_church_invitation');
  assert.equal(bose.template.components.find((c) => c.type === 'body').parameters[0].text, 'Aunty Bose');
  assert(bose.template.components.find((c) => c.type === 'header').parameters[0].image.id, 'the card goes with it');
  const boseHook = { entry: [{ changes: [{ value: { statuses: [{ id: sentCard.id, status: 'read' }] } }] }] };
  assert.equal((await req('/api/whatsapp/webhook', signed(boseHook))).status, 200);
  cc = await (await req('/api/admin/church-cards', { headers: { cookie: admin } })).json();
  assert.equal(cc.cards.find((c) => c.id === made[1].id).waStatus, 'read', 'its delivery is followed');
  // A group with no number goes from the couple's phone instead.
  r = await req(`/api/admin/church-cards/${made[0].id}/whatsapp`, { method: 'POST', headers: { cookie: admin } });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /no WhatsApp number/);
  // A number typed at the end of the name goes in the number.
  r = await (await req('/api/admin/church-cards', json('POST', { name: 'Shalom Guard 0802 144 1005' }, admin))).json();
  assert.equal(r.cards[0].name, 'Shalom Guard');
  assert.equal(r.cards[0].phone, '0802 144 1005');
  await req(`/api/admin/church-cards/${r.cards[0].id}`, { method: 'DELETE', headers: { cookie: admin } });
  r = await (await req('/api/admin/church-cards', json('POST', { name: 'Choir 2' }, admin))).json();
  assert.equal(r.cards[0].name, 'Choir 2', 'a short number stays in the name');
  await req(`/api/admin/church-cards/${r.cards[0].id}`, { method: 'DELETE', headers: { cookie: admin } });
  assert.equal((await req(`/api/admin/church-cards/${made[0].id}`, { method: 'DELETE', headers: { cookie: admin } })).status, 200);
  cc = await (await req('/api/admin/church-cards', { headers: { cookie: admin } })).json();
  assert.deepEqual(cc.cards.map((c) => c.name), ['Aunty Bose']);

  // ---------- private budget: admin password, then the couple's own passcode ----------
  const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];
  assert.equal((await req('/api/budget/status')).status, 401, 'not for visitors');
  assert.equal((await req('/api/budget/status', { headers: { cookie: gate } })).status, 401, 'not for ushers');
  assert.deepEqual(await (await req('/api/budget/status', { headers: { cookie: admin } })).json(), { passcodeSet: false, unlocked: false });
  assert.equal((await req('/api/budget', { headers: { cookie: admin } })).status, 403, 'the planning team’s admin session can’t read it');
  r = await req('/api/budget/passcode', json('POST', { passcode: '123' }, admin));
  assert.equal(r.status, 400, 'too short');
  r = await req('/api/budget/passcode', json('POST', { passcode: 'our-secret-2026' }, admin));
  assert.equal(r.status, 200);
  let couple = cookieOf(r);
  assert.deepEqual(await (await req('/api/session', { headers: { cookie: couple } })).json(), { role: 'couple', name: null, planner: false });
  assert.equal((await req('/api/admin/guests', { headers: { cookie: couple } })).status, 200, 'still works as an admin session');
  assert.equal((await req('/api/budget/passcode', json('POST', { passcode: 'hijacked-1' }, admin))).status, 403, 'a set passcode can’t be replaced without unlocking');
  assert.equal(JSON.stringify(await store.getDoc('budget-lock')).includes('our-secret'), false, 'only a hash is stored');

  r = await req('/api/budget/settings', json('PUT', { total: '₦12,500,000' }, couple));
  assert.deepEqual(await r.json(), { total: 12500000 });
  r = await req('/api/budget/items', json('POST', { category: 'Venue', item: 'SCFN hall', vendor: 'Sickle Cell Foundation', estimate: '1,500,000', actual: 1400000, paid: 700000, due: '2026-11-30' }, couple));
  const hall = await r.json();
  assert.equal(r.status, 200, JSON.stringify(hall));
  assert.deepEqual([hall.estimate, hall.actual, hall.paid, hall.due], [1500000, 1400000, 700000, '2026-11-30']);
  assert.equal((await req('/api/budget/items', json('POST', { category: 'Cake', item: '' }, couple))).status, 400, 'a line needs a name');
  await req('/api/budget/items', json('POST', { category: 'Cake', item: '=HYPERLINK("x")', estimate: -5, due: 'soon' }, couple));
  r = await req(`/api/budget/items/${hall.id}`, json('PATCH', { paid: 1400000 }, couple));
  assert.deepEqual([(await r.json()).paid, hall.item], [1400000, 'SCFN hall'], 'patch keeps the other fields');
  r = await req('/api/budget', { headers: { cookie: couple } });
  const b = await r.json();
  assert.deepEqual(b.items.map((i) => [i.category, i.item, i.estimate, i.due]), [['Cake', '=HYPERLINK("x")', 5, ''], ['Venue', 'SCFN hall', 1500000, '2026-11-30']]);
  assert(b.categories.includes('Catering'));
  r = await req('/api/budget/export.csv', { headers: { cookie: couple } });
  const csv = await r.text();
  assert(csv.includes(`'=HYPERLINK`), 'no formulas in the export');
  assert(csv.includes('Venue,SCFN hall,Sickle Cell Foundation,1500000,1400000,1400000,2026-11-30'));
  assert.equal((await req(`/api/budget/items/${hall.id}`, { method: 'DELETE', headers: { cookie: couple } })).status, 200);
  assert.equal((await (await req('/api/budget', { headers: { cookie: couple } })).json()).items.length, 1);
  // Funds received: who from, promised and received
  assert.equal((await req('/api/budget/funds', json('POST', { source: 'Family', from: '' }, couple))).status, 400, 'a fund needs a source');
  r = await req('/api/budget/funds', json('POST', { source: 'Family', from: 'Mum & Dad', pledged: '₦3,000,000', received: '1,000,000', date: '2026-09-01' }, couple));
  const parents = await r.json();
  assert.deepEqual([parents.pledged, parents.received, parents.date], [3000000, 1000000, '2026-09-01']);
  await req('/api/budget/funds', json('POST', { source: 'Our savings', from: 'Joint account', received: 5000000, date: '2026-10-01' }, couple));
  r = await req(`/api/budget/funds/${parents.id}`, json('PATCH', { received: 2000000 }, couple));
  assert.deepEqual([(await r.json()).received, parents.pledged], [2000000, 3000000], 'patch keeps the pledge');
  // A giver's number, and the thank-you sent to them
  r = await req(`/api/budget/funds/${parents.id}`, json('PATCH', { phone: '0803 123 4567', thanked: true }, couple));
  const thanked = await r.json();
  assert.equal(thanked.phone, '0803 123 4567');
  assert(thanked.thankedAt, 'thanked stamps the time');
  r = await req(`/api/budget/funds/${parents.id}`, json('PATCH', { notes: 'by transfer' }, couple));
  assert.equal((await r.json()).thankedAt, thanked.thankedAt, 'other edits keep the thank-you');
  r = await req(`/api/budget/funds/${parents.id}`, json('PATCH', { thanked: false }, couple));
  assert.equal((await r.json()).thankedAt, '', 'and it can be undone');
  const withFunds = await (await req('/api/budget', { headers: { cookie: couple } })).json();
  assert.deepEqual(withFunds.funds.map((f) => f.from), ['Joint account', 'Mum & Dad'], 'newest first');
  assert(withFunds.sources.includes('Family'));
  r = await req('/api/budget/funds.csv', { headers: { cookie: couple } });
  assert((await r.text()).includes('Family,Mum & Dad,0803 123 4567,3000000,2000000,2026-09-01'));
  assert.equal((await req(`/api/budget/funds/nope`, json('PATCH', { received: 1 }, couple))).status, 404);
  assert.equal((await req(`/api/budget/funds/${parents.id}`, { method: 'DELETE', headers: { cookie: couple } })).status, 200);
  assert.equal((await (await req('/api/budget', { headers: { cookie: couple } })).json()).funds.length, 1);
  assert.equal((await req('/api/budget/funds', json('POST', { from: 'x' }, admin))).status, 403, 'funds are private too');

  // Lock, then unlock with the passcode (wrong ones are refused)
  r = await req('/api/budget/lock', { method: 'POST', headers: { cookie: couple } });
  const relocked = cookieOf(r);
  assert.equal((await req('/api/budget', { headers: { cookie: relocked } })).status, 403);
  assert.equal((await req('/api/budget/unlock', json('POST', { passcode: 'guess' }, relocked))).status, 401);
  r = await req('/api/budget/unlock', json('POST', { passcode: 'our-secret-2026' }, relocked));
  assert.equal(r.status, 200);
  couple = cookieOf(r);
  assert.equal((await req('/api/budget', { headers: { cookie: couple } })).status, 200);

  // A reminder to RSVP is recorded on the guest and in the activity feed.
  r = await req('/api/admin/guests', json('POST', { name: 'Nudge Me', phone: '08012345670', events: ['trad'] }, admin));
  const nudge = await r.json();
  r = await req(`/api/admin/guests/${nudge.id}/nudged`, json('POST', {}, admin));
  const nudged = await r.json();
  assert(nudged.nudgedAt && nudged.nudges === 1, 'reminder recorded');
  assert.equal((await (await req(`/api/admin/guests/${nudge.id}/nudged`, json('POST', {}, admin))).json()).nudges, 2);
  const feed = await (await req('/api/admin/guests', { headers: { cookie: admin } })).json();
  assert(feed.activity.some((x) => x.type === 'nudged' && x.name === 'Nudge Me'));
  await req(`/api/admin/guests/${nudge.id}`, { method: 'DELETE', headers: { cookie: admin } });

  // A thank-you for coming is recorded on the guest and in the activity feed, and can be cleared.
  r = await req('/api/admin/guests', json('POST', { name: 'Thank Me', phone: '08012345671', events: ['trad'] }, admin));
  const thank = await r.json();
  const thankedG = await (await req(`/api/admin/guests/${thank.id}/thanked`, json('POST', {}, admin))).json();
  assert(thankedG.thankedAt, 'thank-you recorded');
  assert.equal((await (await req(`/api/admin/guests/${thank.id}/thanked`, json('POST', { thanked: false }, admin))).json()).thankedAt, null);
  assert.equal((await req(`/api/admin/guests/${thank.id}/thanked`, json('POST', {}))).status, 401);
  const thankFeed = await (await req('/api/admin/guests', { headers: { cookie: admin } })).json();
  assert(thankFeed.activity.some((x) => x.type === 'thanked' && x.name === 'Thank Me'));
  await req(`/api/admin/guests/${thank.id}`, { method: 'DELETE', headers: { cookie: admin } });
  // Church invitations are thanked too, from the same dialog.
  const [thankCard] = (await (await req('/api/admin/church-cards', json('POST', { name: 'Thank Church', phone: '08012345672' }, admin))).json()).cards;
  const thankedCard = await (await req(`/api/admin/church-cards/${thankCard.id}`, json('PATCH', { thanked: true }, admin))).json();
  assert(thankedCard.thankedAt, 'church thank-you recorded');
  assert.equal((await (await req(`/api/admin/church-cards/${thankCard.id}`, json('PATCH', { thanked: false }, admin))).json()).thankedAt, null);
  await req(`/api/admin/church-cards/${thankCard.id}`, { method: 'DELETE', headers: { cookie: admin } });

  // Backups: today's copy is made by the first admin request, and kept; downloads leave the budget out
  // unless the budget is unlocked.
  const kept = await (await req('/api/admin/backups', { headers: { cookie: admin } })).json();
  const day = new Date().toISOString().slice(0, 10);
  assert.equal(kept.days[0].day, day, 'today’s copy exists');
  assert.equal(typeof kept.days[0].guests, 'number', 'made on the first admin request of the day, so it holds the list as it was then');
  r = await req(`/api/admin/backup.json?day=${day}`, { headers: { cookie: admin } });
  assert.match(r.headers.get('content-disposition'), new RegExp(`wedding-backup-${day}.json`));
  let copy = await r.json();
  assert(Array.isArray(copy.guests) && copy.guests.length === kept.days[0].guests);
  assert(Array.isArray(copy.churchCards) && Array.isArray(copy.messages) && copy.settings);
  assert.equal(copy.budget, undefined, 'no budget for the planners');
  copy = await (await req('/api/admin/backup.json', { headers: { cookie: couple } })).json();
  assert(copy.budget && Array.isArray(copy.budget.funds), 'the couple’s copy has the budget');
  assert.equal((await req('/api/admin/backup.json?day=2001-01-01', { headers: { cookie: admin } })).status, 404);
  assert.equal((await req('/api/admin/backups')).status, 401, 'backups need sign-in');

  // Planner sign-ins: made by the couple, each with their own password; the feed names who did what, and
  // removing a planner ends their sessions at once.
  const addPlanner = (body, cookie = admin) => req('/api/admin/planners', json('POST', body, cookie));
  assert.equal((await addPlanner({ name: 'Busayo', password: 'short' })).status, 400);
  r = await addPlanner({ name: 'Busayo', password: 'busayo-pass-1' });
  const busayo = await r.json();
  assert.equal(busayo.name, 'Busayo');
  assert.equal(busayo.hash, undefined, 'hash never leaves the server');
  assert.equal((await addPlanner({ name: 'busayo', password: 'other-pass-2' })).status, 400, 'one sign-in per name');
  assert.equal((await addPlanner({ name: 'Hope', password: 'busayo-pass-1' })).status, 400, 'passwords are not shared');
  assert.equal((await login('admin', 'busayo-pass-2')).status, 401);
  const pl = await login('admin', 'busayo-pass-1');
  assert.deepEqual(pl.body, { role: 'admin', name: 'Busayo' });
  assert.deepEqual(await (await req('/api/session', { headers: { cookie: pl.cookie } })).json(), { role: 'admin', name: 'Busayo', planner: true });
  assert.equal((await req('/api/admin/planners', { headers: { cookie: pl.cookie } })).status, 403, 'planners can’t see or add sign-ins');
  assert.equal((await addPlanner({ name: 'Mallory', password: 'mallory-pass' }, pl.cookie)).status, 403);
  r = await req('/api/admin/guests', json('POST', { name: 'Planner Added Guest', phone: '08030009999', events: ['trad'] }, pl.cookie));
  assert.equal(r.status, 200);
  const plFeed = (await (await req('/api/admin/guests', { headers: { cookie: admin } })).json()).activity;
  assert.equal(plFeed.find((a) => a.name === 'Planner Added Guest' && a.type === 'added').by, 'Busayo');
  assert.equal(plFeed.find((a) => a.type === 'planner' && a.name === 'Busayo').by, 'Main login');
  const listed = (await (await req('/api/admin/planners', { headers: { cookie: admin } })).json()).planners;
  assert.equal(listed.length, 1);
  assert(listed[0].lastAt, 'last sign-in recorded');
  const gatePl = await login('checkin', 'busayo-pass-1');
  assert.deepEqual(gatePl.body, { role: 'checkin', name: 'Busayo' }, 'planners can open the gate with their own password');
  assert.equal((await req('/api/budget/passcode', json('POST', { passcode: '9999' }, pl.cookie))).status, 403, 'only the couple sets the budget passcode');
  assert.equal((await req(`/api/admin/planners/${busayo.id}`, { method: 'DELETE', headers: { cookie: admin } })).status, 200);
  require('../src/planners')._reset();
  assert.equal((await req('/api/admin/guests', { headers: { cookie: pl.cookie } })).status, 401, 'removed planner is signed out');
  assert.equal((await req('/api/checkin/stats', { headers: { cookie: gatePl.cookie } })).status, 401);
  assert.equal((await login('admin', 'busayo-pass-1')).status, 401);

  r = await req('/api/logout', { method: 'POST', headers: { cookie: admin } });
  assert.match(r.headers.get('set-cookie'), /__session=;/);
  assert.equal((await req('/api/nope')).status, 404);

  console.log(`✓ all API checks passed (store: ${store.kind})`);
  srv.close();
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
