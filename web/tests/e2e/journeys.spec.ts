import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, devices, expect, test, type APIRequestContext, type Page } from '@playwright/test';
import QRCode from 'qrcode';
import sharp from 'sharp';
import { cfg } from '../../lib/config';
import { INVITE, META, PUBLIC } from '../../playwright.config';

// Skip the wax-seal envelope unless a test is about it.
const skipIntro = (page: Page) => page.addInitScript(() => ['home', 'invite'].forEach((k) => sessionStorage.setItem(`opened:${k}`, '1')));

async function addGuest(request: APIRequestContext, body: Record<string, unknown>, signIn = true) {
  if (signIn) await request.post(`${PUBLIC}/api/login`, { data: { kind: 'admin', password: 'test-admin' } });
  const r = await request.post(`${PUBLIC}/api/admin/guests`, { data: body });
  expect(r.ok()).toBeTruthy();
  return (await r.json()) as { code: string; name: string; id: string };
}

test('one site after the wedding: the story of the day, hidden from search engines, with no invitation or RSVP left', async ({ page, request }) => {
  await page.goto(PUBLIC);
  await page.getByRole('button', { name: 'Open our story' }).click();
  await expect(page.locator('#intro')).toHaveCount(0);
  await expect(page.locator('#married')).toContainText('Married');
  await expect(page.locator('#married')).toContainText('Thank you to everyone who celebrated with us');
  // The day as it happened: both the church ceremony and the traditional wedding.
  const day = page.locator('#day');
  await expect(day.getByRole('heading', { name: 'Wedding Ceremony' })).toBeVisible();
  await expect(day.getByRole('heading', { name: 'Traditional Wedding & Reception' })).toBeVisible();
  await expect(day).toContainText('Garden of Peace');
  await expect(day).toContainText('SCFN Multipurpose Hall');
  const nav = page.getByRole('navigation', { name: 'Sections' });
  await expect(nav.getByRole('link', { name: 'Gifts' })).toHaveAttribute('href', 'https://wishgum.com/w/sarahdamilare_');
  await expect(nav.getByRole('link', { name: 'Gallery' })).toHaveAttribute('href', '/gallery');
  await expect(nav.getByRole('link', { name: 'Invitation' })).toHaveCount(0);
  await expect(nav.getByRole('link', { name: 'RSVP' })).toHaveCount(0);
  await expect(page.locator('#gallery')).toContainText('Photos from the day are coming soon');
  await expect(page.getByText('Oluwafunmilayo Emem')).toBeVisible();
  await expect(page.getByRole('link', { name: '+234 903 002 2185' })).toHaveAttribute('href', 'tel:+2349030022185');
  await expect(page.getByLabel('Your name')).toBeVisible();
  // Shared by link only.
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  const home = await request.get(PUBLIC);
  expect(home.headers()['x-robots-tag']).toContain('noindex');
  expect(await (await request.get(`${PUBLIC}/robots.txt`)).text()).toMatch(/Disallow: \/\s*$/m);

  // Invitation, RSVP, gate and personal links are retired: they land on the home page.
  for (const old of ['/invitation', '/rsvp', '/checkin', '/i/ABC234', '/c/ABC234']) {
    const r = await request.get(`${PUBLIC}${old}`, { maxRedirects: 0 });
    expect(r.status(), old).toBe(301);
    expect(r.headers().location, old).toBe('/');
  }
  // A public privacy policy (Meta needs one to publish the WhatsApp app), linked from every footer.
  await page.goto(`${PUBLIC}/privacy`);
  await expect(page.getByRole('heading', { name: 'Privacy policy' })).toBeVisible();
  await expect(page.getByRole('contentinfo').getByRole('link', { name: 'Privacy policy' })).toHaveAttribute('href', '/privacy');
  await page.goto(`${PUBLIC}/gallery`);
  await expect(page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'The Day' })).toHaveAttribute('href', '/#day');
  await page.goto(`${PUBLIC}/our-story`);
  await expect(page.getByRole('heading', { name: /The Making/ })).toBeVisible();
});

test('the old address forwards every page to the same page on Oluwabioye, and keeps its API for webhooks', async () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../firebase.json'), 'utf8'));
  const old = cfg.hosting.find((h: { target: string }) => h.target === 'old');
  const to = (src: string) => old.redirects.find((r: { source: string }) => r.source === src)?.destination;
  expect(to('/')).toBe('https://oluwabioye.dabioye.com/');
  expect(to('/our-story')).toBe('https://oluwabioye.dabioye.com/our-story');
  expect(to('/admin/:rest*')).toBe('https://oluwabioye.dabioye.com/admin/:rest*');
  expect(to('/rsvp')).toBe('https://oluwabioye.dabioye.com/');
  expect(old.rewrites.map((r: { source: string }) => r.source)).toEqual(['/api/**', '/media/**', '/calendar/**']);
  // Any other page: forwarded by its 404 page, path and all.
  const nf = fs.readFileSync(path.join(__dirname, '../../redirect-site/404.html'), 'utf8');
  expect(nf).toContain("location.replace('https://oluwabioye.dabioye.com' + location.pathname + location.search + location.hash)");
  const rc = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../.firebaserc'), 'utf8'));
  expect(rc.targets.sarahanddamilare.hosting).toEqual({ public: ['oluwabioye-invite'], old: ['sarahanddamilare'] });
});

test('a wish shows on the website only after the couple approves it', async ({ page }) => {
  await skipIntro(page);
  await page.goto(`${PUBLIC}/#wishes`);
  const wishes = page.locator('#wishes');
  await wishes.getByLabel('Your name').fill('Uncle Femi');
  await wishes.getByLabel('Your wish').fill('May your home overflow with joy.');
  await wishes.getByRole('button', { name: 'Send your wish' }).click();
  await expect(wishes.getByText('Thank you, Uncle')).toBeVisible();
  await page.reload();
  await expect(page.locator('#wishes')).not.toContainText('overflow with joy');

  await page.goto(`${PUBLIC}/admin/wishes`);
  await page.getByLabel('Password').fill('test-admin');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('May your home overflow with joy.')).toBeVisible();
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('Uncle Femi’s wish is on the website')).toBeVisible();

  // The public list is cached briefly at the CDN; the local server serves it fresh.
  await page.goto(`${PUBLIC}/#wishes`);
  await expect(page.locator('#wishes')).toContainText('May your home overflow with joy.');
  await expect(page.locator('#wishes')).toContainText('Uncle Femi');
});

test('guests share photos from the day, which show once the couple approve them; the couple’s own go straight up', async ({ page }) => {
  const photo = path.join(__dirname, '..', '..', 'site-assets', 'public', 'img', 'couple.jpg');
  await page.goto(`${PUBLIC}/memories`);
  await expect(page.getByText('Be the first to share a photo or video from the day.')).toBeVisible();
  const share = page.locator('#share');
  await share.getByLabel('Your name').fill('Kemi Bello');
  await share.getByLabel(/A caption/).fill('The first dance');
  await share.getByLabel('Choose photos and videos').setInputFiles(photo);
  await expect(share.getByRole('list', { name: 'Chosen files' })).toContainText('couple.jpg');
  await share.getByRole('button', { name: 'Share', exact: true }).click();
  await expect(share.getByText('Thank you, Kemi')).toBeVisible();
  await expect(share).toContainText('once Sarah or Damilare have seen it');
  await page.reload();
  await expect(page.getByText('Be the first to share a photo or video from the day.')).toBeVisible();

  await page.goto(`${PUBLIC}/admin/memories`);
  await page.getByLabel('Password').fill('test-admin');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('1 waiting for approval')).toBeVisible();
  await expect(page.getByText('The first dance')).toBeVisible();
  await page.getByRole('button', { name: 'Approve the photo from Kemi Bello' }).click();
  await expect(page.getByText('On the website', { exact: true }).last()).toBeVisible();

  // The couple's own, from the desk: on the website straight away, marked as theirs.
  await page.getByRole('button', { name: 'Add your own' }).click();
  await expect(page.getByLabel('Your name')).toHaveValue('Sarah & Damilare');
  await page.getByLabel('Choose photos and videos').setInputFiles(photo);
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  await expect(page.getByText('It’s on the website now.')).toBeVisible();

  await page.goto(`${PUBLIC}/memories`);
  await expect(page.getByRole('heading', { name: 'From Sarah & Damilare' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'From our family & friends' })).toBeVisible();
  await page.getByRole('button', { name: 'View Photo from Kemi Bello: The first dance' }).click();
  await expect(page.getByRole('dialog').locator('img')).toHaveJSProperty('complete', true);
  expect(
    await page
      .getByRole('dialog')
      .locator('img')
      .evaluate((i: HTMLImageElement) => i.naturalWidth),
  ).toBeGreaterThan(0);
  await page.keyboard.press('Escape');

  await skipIntro(page);
  await page.goto(`${PUBLIC}/#memories`);
  const home = page.locator('#memories');
  await expect(home.getByRole('button', { name: /^View Photo from/ })).toHaveCount(2);
  await expect(home.getByRole('link', { name: 'Share yours' })).toHaveAttribute('href', '/memories#share');

  // Tidy up for the other tests.
  await page.goto(`${PUBLIC}/admin/memories`);
  await page.getByRole('tab', { name: /On the website/ }).click();
  for (const who of ['Kemi Bello', 'Sarah & Damilare']) {
    await page.getByRole('button', { name: `Delete the photo from ${who}` }).click();
    await page.getByRole('button', { name: `Confirm deleting the photo from ${who}` }).click();
    await expect(page.getByRole('button', { name: `Delete the photo from ${who}` })).toHaveCount(0);
  }
});

test('guest enters their code, is remembered, RSVPs and gets their access card', async ({ page, request }) => {
  const g = await addGuest(request, { name: 'Tope Omidiji', phone: '08031234567', driverCard: true });
  await page.goto(INVITE);
  await expect(page.getByText('Strictly by invitation')).toBeVisible();

  // A wrong code is explained, not silently ignored.
  await page.getByLabel('Enter your invitation code').pressSequentially('ZZZ222');
  await expect(page.getByRole('alert').filter({ hasText: 'couldn’t find that code' })).toBeVisible();

  // Lower case works and submits on its own once all six are typed.
  await page.getByLabel('Enter your invitation code').fill('');
  await page.getByLabel('Enter your invitation code').pressSequentially(g.code.toLowerCase());
  await expect(page).toHaveURL(`${INVITE}/i/${g.code}`);
  await expect(page.getByText('An invitation for')).toBeVisible();
  await expect(page.locator('#intro')).toContainText('Tope Omidiji');
  await page.getByRole('button', { name: 'Open the invitation' }).click();

  // The card carries the guest's name and access code; under it, the reception details and directions.
  await expect(
    page.getByRole('img', {
      name: `Invitation for Tope Omidiji, access code ${g.code}: The Making of Oluwabioye, traditional wedding, strictly by invitation, 17 December 2026, 2:00 PM, SCFN Multipurpose Hall. No children allowed.`,
    }),
  ).toBeVisible();
  await expect(page.locator('#invitation').getByText(g.code)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Traditional Wedding & Reception' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Directions' }).first()).toHaveAttribute('href', /Sickle\+Cell/);
  // The church ceremony follows, and the nav leads to the story and the registry on the public site.
  await expect(page.getByRole('heading', { name: 'Wedding Ceremony', exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Our Story' })).toHaveAttribute('href', `${PUBLIC}/our-story`);
  await expect(page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: 'Gift Registry' })).toHaveAttribute(
    'href',
    'https://wishgum.com/w/sarahdamilare_',
  );

  // RSVP: a declining guest is asked for a reason; accepting sends straight away, with the note.
  await expect(page.getByRole('heading', { name: 'Send RSVP' })).toBeVisible();
  await expect(page.locator('#respond')).toContainText('Your response helps us properly plan for you as our most esteemed guest.');
  // The RSVP is the first thing on the page, before the card and the details.
  expect(
    await page.evaluate(
      () => !!(document.getElementById('respond')!.compareDocumentPosition(document.getElementById('invitation')!) & Node.DOCUMENT_POSITION_FOLLOWING),
    ),
  ).toBe(true);
  await expect(page.locator('#respond')).toContainText('Kindly respond by 30 November 2026');
  await page.getByRole('button', { name: 'Regretfully Decline' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Kindly tell us why' })).toBeVisible();
  await page.getByLabel('A note for Sarah & Damilare').fill('Can’t wait!');
  await page.getByRole('button', { name: 'Joyfully Accept' }).click();
  await expect(page.getByText('Attending', { exact: true })).toBeVisible();
  await expect(page.locator('#card').getByText('Access card', { exact: true })).toBeVisible();
  await expect(page.getByText('Driver’s meal card')).toBeVisible();
  await expect(page.getByRole('img', { name: 'Entry QR code for Tope Omidiji' })).toBeVisible();

  // Remembered: the front page goes straight back to the invitation.
  await page.goto(INVITE);
  await expect(page).toHaveURL(`${INVITE}/i/${g.code}`);
  await page.getByRole('button', { name: 'Not you? Use a different code' }).click();
  await expect(page).toHaveURL(`${INVITE}/`);
  await expect(page.getByLabel('Enter your invitation code')).toBeVisible();
});

test('a guest of honour sees their role and the couple’s message, on the invitation, the card and at the gate', async ({ page, request }) => {
  const g = await addGuest(request, {
    name: 'Chief Adebayo Ogun',
    phone: '08066666666',
    honour: 'Chairman of the Day',
    greeting: 'Dear Sir, thank you for honouring us as our Chairman.',
  });
  await skipIntro(page);
  await page.goto(`${INVITE}/i/${g.code}`);
  const respond = page.locator('#respond');
  await expect(respond.getByText('Chairman of the Day')).toBeVisible();
  await expect(respond).toContainText('Dear Sir, thank you for honouring us as our Chairman.');
  await page.getByRole('button', { name: 'Joyfully Accept' }).click();
  await expect(page.locator('#card').getByText('Guest of honour')).toBeVisible();
  await expect(page.locator('#card').getByText('Chairman of the Day')).toBeVisible();

  await page.goto(`${INVITE}/checkin`);
  await page.getByLabel('PIN').fill('4321');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByLabel('Invitation code or guest name').fill(g.code);
  await page.getByLabel('Invitation code or guest name').press('Enter');
  await expect(page.getByText('Chairman of the Day · please escort')).toBeVisible();
});

test('an unknown invitation link explains what to do', async ({ page }) => {
  await skipIntro(page);
  await page.goto(`${INVITE}/i/YYY333`);
  await expect(page.getByRole('heading', { name: 'Invitation not found' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Enter your invitation code' })).toBeVisible();
});

test('the couple signs in, adds a guest and edits the website', async ({ page }) => {
  await page.goto(`${PUBLIC}/admin`);
  await page.getByLabel('Password').fill('wrong');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'didn’t work' })).toBeVisible();
  await page.getByLabel('Password').fill('test-admin');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Invitation desk')).toBeVisible();

  await page.getByRole('button', { name: 'Add guest' }).click();
  await page.getByLabel('Full name').fill('Kemi Adeyemi');
  await page.getByLabel('WhatsApp / phone').fill('08012345678');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: /Kemi Adeyemi/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Send · WhatsApp/ }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cards' }).first()).toBeVisible();

  await page.goto(`${PUBLIC}/admin/site`);
  await page.getByLabel('Welcome note under your names').fill('We can’t wait to celebrate with you.');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();

  await skipIntro(page);
  await page.goto(PUBLIC);
  await expect(page.getByText('We can’t wait to celebrate with you.')).toBeVisible();
});

test('ushers check guests in at the gate', async ({ page, request }) => {
  const g = await addGuest(request, { name: 'Bisi Ade', phone: '08055555555' });
  await page.goto(`${INVITE}/checkin`);
  await page.getByLabel('PIN').fill('4321');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByLabel('Invitation code or guest name').fill(g.code);
  await page.getByLabel('Invitation code or guest name').press('Enter');
  await expect(page.getByText('Welcome')).toBeVisible();
  await expect(page.getByText('Bisi Ade').first()).toBeVisible();

  // Scanning the same card again is flagged.
  await page.goto(`${INVITE}/c/${g.code}`);
  await expect(page.getByText('Already checked in')).toBeVisible();
});

test('offline, the gate checks guests in from the phone’s own list and sends them when the connection is back', async ({ page, context, request }) => {
  const g = await addGuest(request, { name: 'Kemi Offline', phone: '08055555556', events: ['trad'], table: '4' });
  await page.goto(`${INVITE}/checkin`);
  await page.getByLabel('PIN').fill('4321');
  await page.getByRole('button', { name: 'Sign in' }).click();
  const status = page.getByLabel('Offline list');
  await expect(status).toContainText('Offline list ready');

  await context.setOffline(true);
  await expect(page.getByRole('status').filter({ hasText: 'No connection' })).toContainText('saved on this phone');
  const box = page.getByLabel('Invitation code or guest name');
  await box.fill(g.code);
  await box.press('Enter');
  await expect(page.getByText('Welcome')).toBeVisible();
  await expect(page.getByText('Table 4')).toBeVisible();
  await expect(page.getByText(/Offline · Saved on this phone/)).toBeVisible();
  await expect(status).toContainText('1 saved check-in waiting to send');
  // Undo works offline too: the saved check-in is dropped, and the guest can be checked in again.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('Check-in undone')).toBeVisible();
  await expect(status).not.toContainText('waiting to send');
  await box.fill(g.code);
  await box.press('Enter');
  await expect(page.getByText('Welcome')).toBeVisible();
  await expect(status).toContainText('1 saved check-in waiting to send');
  // The same card again, still offline: flagged.
  await box.fill(g.code);
  await box.press('Enter');
  await expect(page.getByText('Already checked in')).toBeVisible();
  // A code nobody has: not on the list, and the usher is told to check the printed list.
  await box.fill('ZZZZZ2');
  await box.press('Enter');
  await expect(page.getByText('Not on the list')).toBeVisible();
  await expect(page.getByText(/offline list from .* check the printed gate list/)).toBeVisible();

  await context.setOffline(false);
  await expect(page.getByRole('status').filter({ hasText: 'Sent 1 saved check-in' })).toBeVisible();
  await expect(status).not.toContainText('waiting to send');
  const guests = (await (await request.get(`${PUBLIC}/api/admin/guests`)).json()).guests as { id: string; checkedInAt: string | null }[];
  expect(guests.find((x) => x.id === g.id)?.checkedInAt).toBeTruthy();
});

test('without an offline list, the gate says plainly when a check-in doesn’t go through, and tries again', async ({ page, request }) => {
  const g = await addGuest(request, { name: 'Tade Retry', phone: '08055555557', events: ['trad'] });
  await page.route('**/api/checkin/offline', (r) => r.abort());
  await page.goto(`${INVITE}/checkin`);
  await page.getByLabel('PIN').fill('4321');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByLabel('Offline list')).toContainText('not downloaded yet');
  await page.route('**/api/checkin', (r) => r.abort());
  await page.getByLabel('Invitation code or guest name').fill(g.code);
  await page.getByLabel('Invitation code or guest name').press('Enter');
  const alert = page.getByRole('alert').filter({ hasText: 'Not checked in' });
  await expect(alert).toBeVisible();
  await expect(alert).toContainText(`The guest (${g.code}) is not checked in yet.`);
  await page.unroute('**/api/checkin');
  await alert.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('Welcome')).toBeVisible();
  await expect(alert).toHaveCount(0);
});

test('the printed gate list has everyone invited to the reception, A to Z by name, with code and table', async ({ page }) => {
  const request = page.request;
  const t = Date.now().toString(36);
  const zed = await addGuest(request, { name: `Mr. Zed Gatelist ${t}`, phone: '08011110001', events: ['trad'], table: '7', driverCard: true });
  const ada = await addGuest(request, { name: `Ada Gatelist ${t}`, phone: '08011110002', events: ['church', 'trad'] });
  await addGuest(request, { name: `Church Only Gatelist ${t}`, phone: '08011110003', events: ['church'] });
  const no = await addGuest(request, { name: `Declined Gatelist ${t}`, phone: '08011110004', events: ['trad'] });
  await request.post(`${PUBLIC}/api/admin/guests/${no.id}/rsvp`, { data: { rsvp: 'no' } });
  await request.post(`${PUBLIC}/api/admin/guests/${ada.id}/rsvp`, { data: { rsvp: 'yes' } });

  await page.goto(`${PUBLIC}/admin`);
  await page.getByRole('link', { name: 'Gate list' }).click();
  await expect(page.getByRole('heading', { name: /Gate list · Traditional Wedding & Reception/ })).toBeVisible();
  const list = page.getByRole('table', { name: 'Gate list' });
  const mine = list.getByRole('row').filter({ hasText: `Gatelist ${t}` });
  await expect(mine).toHaveCount(2);
  await expect(mine.nth(0)).toContainText(`Ada Gatelist ${t}`);
  await expect(mine.nth(0)).toContainText(ada.code);
  await expect(mine.nth(0)).toContainText('Attending');
  // "Mr." is skipped, so Zed is filed under Z, after Ada.
  await expect(mine.nth(1)).toContainText(zed.code);
  await expect(mine.nth(1)).toContainText('7');
  await expect(mine.nth(1)).toContainText('Driver card');
  await expect(mine.nth(1)).toContainText('No reply');

  await page.getByRole('radio', { name: 'Attending only' }).click();
  await expect(mine).toHaveCount(1);
  await expect(mine).toContainText(`Ada Gatelist ${t}`);
});

test('failed WhatsApp sends can be filtered, are grouped by reason with what to do, and retried', async ({ page }) => {
  const t = Date.now().toString(36);
  const g = await addGuest(page.request, { name: `Wrong Number ${t}`, phone: '123', events: ['trad'], channel: 'whatsapp' });
  const r = await page.request.post(`${PUBLIC}/api/admin/guests/${g.id}/whatsapp?kind=trad`);
  expect(r.status()).toBe(400);

  await page.goto(`${PUBLIC}/admin`);
  await page.getByRole('button', { name: /^WhatsApp failed/ }).click();
  await expect(page.getByRole('button', { name: new RegExp(`^Wrong Number ${t}.*WhatsApp failed: No valid WhatsApp number`) })).toBeVisible();
  const why = page.getByRole('region', { name: 'Why WhatsApp sends failed' });
  const group = why.getByRole('listitem').filter({ hasText: 'No valid WhatsApp number' });
  await expect(group).toContainText('Fix it in their guest record');
  await group.getByRole('button', { name: /^Retry \d+ failed: No valid WhatsApp number/ }).click();
  await expect(page.getByRole('dialog')).toContainText('on WhatsApp');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

  // Off again, the full list is back.
  await page.getByRole('button', { name: /^WhatsApp failed/ }).click();
  await expect(why).toHaveCount(0);
});

test('guests who haven’t replied are reminded to RSVP from the couple’s own WhatsApp, one at a time', async ({ page }) => {
  const t = Date.now().toString(36);
  // A leading digit puts this guest first in the reminder list, whatever other tests added.
  const g = await addGuest(page.request, { name: `0 Nudge ${t}`, phone: '0803 777 0001', events: ['trad'] });
  await page.request.post(`${PUBLIC}/api/admin/guests/${g.id}/sent`, { data: { via: 'whatsapp' } });
  await page.addInitScript(() => {
    const w = window as unknown as { opened: string[] };
    w.opened = [];
    window.open = (url?: string | URL) => (w.opened.push(String(url)), null);
  });

  await page.goto(`${PUBLIC}/admin`);
  await page.getByRole('button', { name: 'Remind them to RSVP' }).click();
  const dialog = page.getByRole('dialog', { name: 'Remind guests to RSVP' });
  await expect(dialog).toContainText(`0 Nudge ${t}`);
  const text = dialog.getByLabel(`Reminder for 0 Nudge ${t}`);
  await expect(text).toHaveValue(new RegExp(`^Dear 0 Nudge ${t},[\\s\\S]*Kindly RSVP[\\s\\S]*/i/${g.code}`));
  await dialog.getByRole('button', { name: 'Open WhatsApp' }).click();
  await expect(dialog).not.toContainText(`0 Nudge ${t}`);
  const opened = await page.evaluate(() => (window as unknown as { opened: string[] }).opened);
  expect(opened[0]).toMatch(new RegExp(`^https://wa\\.me/2348037770001\\?text=Dear%200%20Nudge%20${t}`));
  await page.keyboard.press('Escape');
  await expect(page.getByText(`Reminded 0 Nudge ${t} to RSVP`)).toBeVisible();

  // Already reminded: skipped next time unless asked for.
  await page.getByRole('button', { name: 'Remind them to RSVP' }).click();
  await expect(dialog).not.toContainText(`0 Nudge ${t}`);
  await dialog.getByRole('switch', { name: 'Skip guests already reminded' }).click();
  await expect(dialog).toContainText(`0 Nudge ${t}`);
  await expect(dialog).toContainText('reminded just now');
});

test('after the wedding, everyone on both guest lists is thanked once from the couple’s own WhatsApp, and not twice', async ({ page }) => {
  const t = Date.now().toString(36);
  // Leading "0 0" puts these first in the list, whatever other tests added. The guest is on both lists (same number).
  await addGuest(page.request, { name: `0 0 Thanks ${t}`, phone: '0803 777 0002', events: ['trad'] });
  const added = await page.request.post(`${PUBLIC}/api/admin/church-cards`, {
    data: {
      cards: [
        { name: `0 0 Thanks ${t} (church)`, phone: '+234 803 777 0002' },
        { name: `0 0 Church ${t}`, phone: '0803 777 0003' },
      ],
    },
  });
  expect(added.ok()).toBeTruthy();
  const cards = (await added.json()).cards as { id: string; name: string }[];
  await page.addInitScript(() => {
    const w = window as unknown as { opened: string[] };
    w.opened = [];
    window.open = (url?: string | URL) => (w.opened.push(String(url)), null);
  });

  await page.goto(`${PUBLIC}/admin`);
  await expect(page.getByText('say thank you to everyone on both guest lists')).toBeVisible();
  await page.getByRole('button', { name: 'Thank our guests' }).click();
  const dialog = page.getByRole('dialog', { name: 'Thank our guests' });
  await expect(dialog.getByRole('combobox', { name: 'Who to thank' })).toContainText('Everyone on both lists');
  // The church invitation to the guest's own number isn't a second person.
  await expect(dialog).toContainText(`0 0 Church ${t}`);
  await expect(dialog).toContainText('church invitation');
  await dialog.getByRole('button', { name: 'Open WhatsApp' }).click();
  await expect(dialog).toContainText(`0 0 Thanks ${t}`);
  await expect(dialog).toContainText('on both lists');
  await dialog.getByRole('button', { name: 'Open WhatsApp' }).click();
  await expect(dialog).not.toContainText(`0 0 Thanks ${t}`);
  const opened = await page.evaluate(() => (window as unknown as { opened: string[] }).opened);
  expect(decodeURIComponent(opened[0])).toMatch(
    new RegExp(`^https://wa\\.me/2348037770003\\?text=Dear 0 0 Church ${t},[\\s\\S]*Thank you for being part of our wedding celebrations`),
  );
  expect(decodeURIComponent(opened[1])).toMatch(new RegExp(`^https://wa\\.me/2348037770002\\?text=Dear 0 0 Thanks ${t},`));
  expect(opened).toHaveLength(2);
  await page.keyboard.press('Escape');
  await expect(page.getByText(`Thanked 0 0 Thanks ${t}`)).toBeVisible();
  const church = (await (await page.request.get(`${PUBLIC}/api/admin/church-cards`)).json()).cards as { id: string; thankedAt?: string }[];
  for (const c of cards) expect(church.find((x) => x.id === c.id)?.thankedAt, 'marked as thanked on the church list too').toBeTruthy();

  // Already thanked: skipped next time unless asked for.
  await page.getByRole('button', { name: 'Thank our guests' }).click();
  await expect(dialog).not.toContainText(`0 0 Church ${t}`);
  await dialog.getByRole('switch', { name: 'Skip people already thanked' }).click();
  await expect(dialog).toContainText(`0 0 Church ${t}`);
  await expect(dialog).toContainText('thanked just now');
});

test('once the thank-you template is approved, everyone can be thanked from the Business number in one go', async ({ page, request }) => {
  const t = Date.now().toString(36);
  const added = await page.request.post(`${PUBLIC}/api/login`, { data: { kind: 'admin', password: 'test-admin' } });
  expect(added.ok()).toBeTruthy();
  const r = await page.request.post(`${PUBLIC}/api/admin/church-cards`, { data: { cards: [{ name: `Thanks Business ${t}`, phone: '0803 777 0009' }] } });
  const [card] = (await r.json()).cards as { id: string }[];

  await page.goto(`${PUBLIC}/admin`);
  await page.getByRole('button', { name: 'Thank our guests' }).click();
  const dialog = page.getByRole('dialog', { name: 'Thank our guests' });
  await dialog.getByRole('combobox', { name: 'Who to thank' }).click();
  await page.getByRole('option', { name: /Church invitations only/ }).click();
  await dialog.getByRole('button', { name: /Send all \d+ from the Business number/ }).click();
  // A confirmation first: these are paid messages, in the approved wording.
  await expect(dialog).toContainText('Meta charges for each one');
  await expect(dialog).toContainText('Thank you for being part of our wedding celebrations.');
  await dialog.getByRole('button', { name: /Send \d+ now/ }).click();
  await expect(dialog.getByText(/Done\. (\d+) sent of \1\./)).toBeVisible({ timeout: 30_000 });

  const meta = await (await request.get(`${META}/__sent`)).json();
  const mine = meta.sent.filter((m: { to: string; template: { name: string } }) => m.to === '2348037770009' && m.template.name === 'oluwabioye_thank_you');
  expect(mine).toHaveLength(1);
  const church = (await (await page.request.get(`${PUBLIC}/api/admin/church-cards`)).json()).cards as { id: string; thankedAt?: string }[];
  expect(church.find((c) => c.id === card.id)?.thankedAt).toBeTruthy();
});

test('the desk shows who has the reception invitation only, the church only, or both', async ({ page }) => {
  const t = Date.now().toString(36);
  await addGuest(page.request, { name: `Reception Only ${t}`, phone: '08022230001', events: ['trad'] });
  await addGuest(page.request, { name: `Church Only ${t}`, phone: '08022230002', events: ['church'] });
  await addGuest(page.request, { name: `Both Events ${t}`, phone: '08022230003', events: ['trad', 'church'] });
  await page.goto(`${PUBLIC}/admin`);
  await page.getByLabel('Search guests').fill(t);
  const filter = page.getByLabel('Filter by invitation');
  for (const [option, shown] of [
    [/^Church only/, 'Church Only'],
    [/^Reception only/, 'Reception Only'],
    [/^Church and reception/, 'Both Events'],
  ] as const) {
    await filter.click();
    await page.getByRole('option', { name: option }).click();
    // Each guest row has a "Select …" box; the activity feed also names them, so look at the rows.
    await expect(page.getByRole('checkbox', { name: `Select ${shown} ${t}` })).toBeVisible();
    for (const other of ['Reception Only', 'Church Only', 'Both Events'].filter((n) => n !== shown))
      await expect(page.getByRole('checkbox', { name: `Select ${other} ${t}` })).toHaveCount(0);
  }
  await expect(page.getByRole('link', { name: 'Export' })).toHaveAttribute('href', '/api/admin/export.csv?invited=both');
});

test('the table plan shows who sits where and who is still to place, and seats a guest', async ({ page }) => {
  const t = Date.now().toString(36);
  await addGuest(page.request, { name: `Seated Guest ${t}`, phone: '08022220001', events: ['trad'], table: `T${t}` });
  await addGuest(page.request, { name: `Unplaced Guest ${t}`, phone: '08022220002', events: ['trad'] });
  await page.goto(`${PUBLIC}/admin`);
  await page.getByRole('link', { name: 'Tables' }).click();
  await expect(page.getByText('Table plan', { exact: true })).toBeVisible();
  const table = page.locator(`[aria-label="T${t}"]`);
  await expect(table).toContainText(`Seated Guest ${t}`);
  const toPlace = page.locator('[aria-label="Still to place"]');
  await expect(toPlace).toContainText(`Unplaced Guest ${t}`);
  await toPlace.getByLabel(`Table for Unplaced Guest ${t}`).fill(`T${t}`);
  await toPlace.getByLabel(`Table for Unplaced Guest ${t}`).press('Enter');
  await expect(table).toContainText(`Unplaced Guest ${t}`);
  await expect(page.locator('[aria-label="Still to place"]').getByText(`Unplaced Guest ${t}`)).toHaveCount(0);
});

test('a copy of everything is kept each day and can be downloaded from Edit website', async ({ page }) => {
  await addGuest(page.request, { name: 'Backup Check', phone: '08022220003' });
  await page.goto(`${PUBLIC}/admin/site`);
  const copies = page.getByRole('list', { name: 'Daily copies' });
  const day = new Date().toISOString().slice(0, 10);
  await expect(copies.getByRole('link', { name: 'Download' }).first()).toHaveAttribute('href', `/api/admin/backup.json?day=${day}`);
  const now = await page.request.get(`${PUBLIC}/api/admin/backup.json`);
  expect(now.ok()).toBeTruthy();
  expect((await now.json()).guests.some((g: { name: string }) => g.name === 'Backup Check')).toBe(true);
});

test('the couple gives a planner their own sign-in, and the activity feed shows what the planner did', async ({ page, browser }) => {
  const t = Date.now().toString(36);
  const name = `Planner ${t}`;
  const password = `pw-${t}-planner`;
  await addGuest(page.request, { name: 'Planner Setup', phone: '08022220004' });
  await page.goto(`${PUBLIC}/admin/site`);
  await page.getByLabel('Planner’s name').fill(name);
  await page.getByLabel('Their password (8+ characters)').fill(password);
  await page.getByRole('button', { name: 'Add planner' }).click();
  await expect(page.getByRole('list', { name: 'Planners' })).toContainText(name);

  // The planner signs in on their own device with their own password.
  const theirs = await browser.newContext();
  const pl = await theirs.newPage();
  await pl.goto(`${PUBLIC}/admin`);
  await pl.getByLabel('Password').fill(password);
  await pl.getByRole('button', { name: 'Sign in' }).click();
  await expect(pl.getByText(`Signed in as ${name}`)).toBeVisible();
  await addGuest(pl.request, { name: `Added by ${t}`, phone: '08022220005' }, false);
  await pl.goto(`${PUBLIC}/admin/site`);
  await expect(pl.getByText('Backups', { exact: true })).toBeVisible();
  await expect(pl.getByText('Planner sign-ins')).toHaveCount(0);

  await page.goto(`${PUBLIC}/admin`);
  await expect(page.getByRole('listitem').filter({ hasText: `Added by ${t} added` })).toContainText(`by ${name}`);

  // Removing them signs them out.
  await page.goto(`${PUBLIC}/admin/site`);
  await page.getByRole('button', { name: `Remove ${name}` }).click();
  await expect(page.getByRole('list', { name: 'Planners' })).toHaveCount(0);
  await pl.goto(`${PUBLIC}/admin`);
  await expect(pl.getByLabel('Password')).toBeVisible({ timeout: 20_000 });
  await theirs.close();
});

test('sending on WhatsApp from a phone opens the guest’s chat with the message, then shares the card', async ({ page, request }) => {
  const g = await addGuest(request, { name: 'Funke Bello', phone: '08066666666' });
  // Without WhatsApp Business, the desk opens WhatsApp itself. Stand-ins for WhatsApp and the share sheet record what would be sent.
  await page.route('**/api/admin/whatsapp*', (r) => r.fulfill({ json: { configured: false, ready: false } }));
  await page.addInitScript(() => {
    const w = window as unknown as { opened: string[]; shared: unknown[] };
    w.opened = [];
    w.shared = [];
    window.open = (url?: string | URL) => (w.opened.push(String(url)), null);
    Object.assign(navigator, {
      canShare: () => true,
      share: async (d: { files: File[]; text?: string }) => {
        w.shared.push({ text: d.text, files: d.files.map((f) => ({ name: f.name, type: f.type, size: f.size })) });
      },
    });
  });
  await page.goto(`${PUBLIC}/admin`);
  await page.getByLabel('Password').fill('test-admin');
  await page.getByRole('button', { name: 'Sign in' }).click();
  const row = page
    .locator('div', { hasText: 'Funke Bello' })
    .filter({ has: page.getByRole('button', { name: /Send · WhatsApp/ }) })
    .last();
  await row.getByRole('button', { name: /Send · WhatsApp/ }).click();
  await expect(page.getByText('Marked as sent to Funke Bello')).toBeVisible();
  const opened = await page.evaluate(() => (window as unknown as { opened: string[] }).opened);
  expect(opened).toHaveLength(1);
  expect(opened[0]).toMatch(/^https:\/\/wa\.me\/2348066666666\?text=/);
  expect(decodeURIComponent(opened[0])).toContain(`/i/${g.code}`);

  // Invited to both weddings, so both cards: the traditional one (with her code) and the church one.
  const dialog = page.getByRole('dialog', { name: /Now send Funke’s cards/ });
  await expect(dialog.getByRole('img', { name: 'Invitation card for Funke Bello', exact: true })).toBeVisible();
  await expect(dialog.getByRole('img', { name: 'Church invitation card for Funke Bello' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Share cards' }).click();
  await expect(dialog).toBeHidden();
  const shared = await page.evaluate(
    () => (window as unknown as { shared: { text?: string; files: { name: string; type: string; size: number }[] }[] }).shared,
  );
  expect(shared).toHaveLength(1);
  expect(shared[0].text).toBeUndefined();
  expect(shared[0].files.map((f) => f.name)).toEqual(['Invitation - Funke Bello.jpg', 'Church invitation - Funke Bello.jpg']);
  for (const f of shared[0].files) expect(f).toMatchObject({ type: 'image/jpeg' });
  expect(shared[0].files[0].size).toBeGreaterThan(50_000);
  expect(shared[0].files[1].size).toBeGreaterThan(50_000);
});

// The suite runs as a Pixel 7; this one is a computer.
test.describe('on a computer', () => {
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices['Desktop Chrome'];
  test.use({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });

  test('on a computer, sending on WhatsApp opens the chat and downloads the cards to attach, even where the browser can share files', async ({
    page,
    request,
  }) => {
    await addGuest(request, { name: 'Wale Johnson', phone: '08012121212' });
    await page.route('**/api/admin/whatsapp*', (r) => r.fulfill({ json: { configured: false, ready: false } }));
    // Desktop Chrome (v156 on a Mac) says it can share files; the desk should still download the card there.
    await page.addInitScript(() => {
      const w = window as unknown as { opened: string[] };
      w.opened = [];
      window.open = (url?: string | URL) => (w.opened.push(String(url)), null);
      Object.assign(navigator, { canShare: () => true, share: async () => {} });
    });
    await page.goto(`${PUBLIC}/admin`);
    await page.getByLabel('Password').fill('test-admin');
    await page.getByRole('button', { name: 'Sign in' }).click();
    const row = page
      .locator('div', { hasText: 'Wale Johnson' })
      .filter({ has: page.getByRole('button', { name: /Send · WhatsApp/ }) })
      .last();
    const downloads: string[] = [];
    page.on('download', (d) => downloads.push(d.suggestedFilename()));
    await row.getByRole('button', { name: /Send · WhatsApp/ }).click();
    // Invited to both weddings: both cards download.
    await expect(page.getByText('Both cards downloaded. Attach them in the WhatsApp chat that just opened.')).toBeVisible();
    await expect.poll(() => downloads.sort()).toEqual(['Church invitation - Wale Johnson.jpg', 'Invitation - Wale Johnson.jpg']);
    await expect(page.getByRole('dialog', { name: /Now send Wale’s card/ })).toBeHidden();
    expect(await page.evaluate(() => (window as unknown as { opened: string[] }).opened)).toHaveLength(1);
  });

  test('a guest invited to the church wedding only gets the church message and the church card', async ({ page, request }) => {
    await addGuest(request, { name: 'Tolu Church', phone: '08013131313', events: ['church'] });
    await page.route('**/api/admin/whatsapp*', (r) => r.fulfill({ json: { configured: false, ready: false } }));
    await page.addInitScript(() => {
      const w = window as unknown as { opened: string[] };
      w.opened = [];
      window.open = (url?: string | URL) => (w.opened.push(String(url)), null);
    });
    await page.goto(`${PUBLIC}/admin`);
    await page.getByLabel('Password').fill('test-admin');
    await page.getByRole('button', { name: 'Sign in' }).click();
    const row = page
      .locator('div', { hasText: 'Tolu Church' })
      .filter({ has: page.getByRole('button', { name: /Send · WhatsApp/ }) })
      .last();
    await expect(row.getByText('Church only')).toBeVisible();
    const download = page.waitForEvent('download');
    await row.getByRole('button', { name: /Send · WhatsApp/ }).click();
    expect((await download).suggestedFilename()).toBe('Church invitation - Tolu Church.jpg');
    await expect(page.getByText('Card downloaded. Attach it in the WhatsApp chat that just opened.')).toBeVisible();
    const text = decodeURIComponent((await page.evaluate(() => (window as unknown as { opened: string[] }).opened))[0]);
    expect(text).toMatch(/^https:\/\/wa\.me\/2348013131313\?text=Dear Tolu Church,/);
    expect(text).toContain('10:00 AM');
    expect(text).not.toContain('/i/');
    expect(text).not.toContain('traditional');
  });
});

test('with WhatsApp Business, the desk sends each guest their card and message from the couple’s number', async ({ page, request }) => {
  // Signed in once, through the page (the sign-in limit is 8 a minute and the suite signs in a lot).
  const kemi = await addGuest(page.request, { name: 'Kemi Adeyemi', phone: '0807 777 7777' });
  await addGuest(page.request, { name: 'Bayo Ojo', phone: '08088888888' }, false);
  // Act like a click-to-call browser extension (3CX and others), which rewrites phone numbers on the page into
  // its own links. It used to crash the desk when the send dialog closed.
  await page.addInitScript(() => {
    const wrap = (root: Node) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const hits: Text[] = [];
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const t = n as Text;
        if (/\+?\d[\d ]{9,}\d/.test(t.data) && t.parentElement?.localName !== 'tcxspan' && !t.parentElement?.closest('script,style')) hits.push(t);
      }
      for (const t of hits) {
        const m = /\+?\d[\d ]{9,}\d/.exec(t.data)!;
        const span = document.createElement('tcxspan');
        span.textContent = m[0];
        t.replaceWith(t.data.slice(0, m.index), span, t.data.slice(m.index + m[0].length));
      }
    };
    new MutationObserver((records) => records.forEach((r) => r.addedNodes.forEach(wrap))).observe(document, { childList: true, subtree: true });
  });
  const crashes: string[] = [];
  page.on('pageerror', (e) => crashes.push(e.message));
  await page.goto(`${PUBLIC}/admin`);
  await expect(page.getByText(/WhatsApp Business · ready/i)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('+234 807 269 2636 · Dabioye Solutions')).toBeVisible();

  // One guest: preview of exactly what they'll get, then send
  const row = page
    .locator('div', { hasText: 'Kemi Adeyemi' })
    .filter({ has: page.getByRole('button', { name: /send · WhatsApp/i }) })
    .last();
  await row.getByRole('button', { name: /Send · WhatsApp/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Send Kemi Adeyemi’s invitation on WhatsApp' });
  await expect(dialog.getByRole('img', { name: 'Invitation card for Kemi Adeyemi' })).toBeVisible();
  await expect(dialog.getByText(/^Dear Kemi Adeyemi,/)).toBeVisible();
  await expect(dialog.getByText('View invitation')).toBeVisible();
  await dialog.getByRole('button', { name: 'Send now' }).click();
  // Drawing the card and uploading it can take a while on a busy CI machine.
  await expect(dialog.getByText(/Done\. 1 sent of 1/)).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(row.getByText('WhatsApp queued')).toBeVisible();
  await expect(page.locator('tcxspan').first()).toBeAttached();
  expect(crashes).toEqual([]);

  // "Message" still sends from WhatsApp on this device: the guest's chat opens with the message, then the card.
  await page.evaluate(() => {
    const w = window as unknown as { opened: string[] };
    w.opened = [];
    window.open = (url?: string | URL) => (w.opened.push(String(url)), null);
    Object.assign(navigator, { canShare: () => true, share: async () => {} });
  });
  await row.getByRole('button', { name: 'Message' }).click();
  const viaPhone = await page.evaluate(() => (window as unknown as { opened: string[] }).opened);
  expect(viaPhone[0]).toMatch(/^https:\/\/wa\.me\/2348077777777\?text=/);
  const cardStep = page.getByRole('dialog', { name: /Now send Kemi’s cards/ });
  await expect(cardStep.getByRole('img', { name: 'Invitation card for Kemi Adeyemi', exact: true })).toBeVisible({ timeout: 20_000 });
  await cardStep.getByRole('button', { name: 'Share cards' }).click();
  await expect(cardStep).toBeHidden();

  let meta = await (await request.get(`${META}/__sent`)).json();
  const msg = meta.sent.at(-1);
  expect(msg.to).toBe('2348077777777');
  expect(msg.template.name).toBe('oluwabioye_invitation');
  expect(msg.template.components[0]).toEqual({ type: 'header', parameters: [{ type: 'image', image: { id: `MEDIA${meta.media.length}` } }] });
  expect(msg.template.components[1].parameters[0].text).toBe('Kemi Adeyemi');
  expect(msg.template.components[2]).toEqual({ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: kemi.code }] });
  expect(meta.media.at(-1).size).toBeGreaterThan(50_000);

  // Everyone else who hasn't had theirs yet
  await page.getByRole('button', { name: 'Send all pending via WhatsApp' }).click();
  const bulk = page.getByRole('dialog', { name: /^Send \d+ invitations to \d+ guests on WhatsApp$/ });
  await bulk.getByRole('button', { name: /^Send all \d+$/ }).click();
  await expect(bulk.getByText(/^Done\./)).toBeVisible({ timeout: 30_000 });
  await expect(bulk.getByText(/failed/)).toHaveCount(0);
  await bulk.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Send all pending via WhatsApp' })).toHaveCount(0);
  meta = await (await request.get(`${META}/__sent`)).json();
  expect(meta.sent.map((m: { to: string }) => m.to)).toContain('2348088888888');
  // Kemi got exactly one invitation (counted by her code, so a retried attempt's earlier sends don't count).
  const forKemi = meta.sent.filter((m: { template: { components: { type: string; parameters: { text?: string }[] }[] } }) =>
    m.template.components.some((c) => c.type === 'button' && c.parameters[0].text === kemi.code),
  );
  expect(forKemi).toHaveLength(1);
});

test('several guests at once: tick them, change their events, then send or resend their invitations', async ({ page, request }) => {
  const ada = await addGuest(page.request, { name: 'Bulk Ada', phone: '08061110001' });
  const bisi = await addGuest(page.request, { name: 'Bulk Bisi', phone: '08061110002' }, false);
  await addGuest(page.request, { name: 'Bulk Printed', phone: '08061110003', channel: 'physical' }, false);
  await page.goto(`${PUBLIC}/admin`);
  await expect(page.getByText(/WhatsApp Business · ready/i)).toBeVisible({ timeout: 15_000 });
  await page.getByRole('searchbox', { name: 'Search guests' }).fill('Bulk');
  const bar = page.getByRole('toolbar', { name: 'Selected guests' });
  await expect(bar).toHaveCount(0);

  // Two of them: church only. The church template isn't approved here, so nothing is offered to send.
  await page.getByRole('checkbox', { name: 'Select Bulk Ada' }).check();
  await page.getByRole('checkbox', { name: 'Select Bulk Bisi' }).check();
  await expect(bar.getByText('2 selected')).toBeVisible();
  await bar.getByRole('button', { name: 'Church only' }).click();
  await expect(page.getByText('2 guests set to church only')).toBeVisible();
  for (const n of ['Bulk Ada', 'Bulk Bisi']) {
    const g = (await (await page.request.get(`${PUBLIC}/api/admin/guests`)).json()).guests.find((x: { name: string }) => x.name === n);
    expect(g.events).toEqual(['church']);
  }

  // Then traditional only: their traditional invitation hasn't gone yet, so the desk offers to send it now.
  await bar.getByRole('button', { name: 'Traditional only' }).click();
  await expect(page.getByText('2 invitations haven’t been sent to them yet.')).toBeVisible();
  await page.getByRole('button', { name: 'Send now' }).click();
  const send = page.getByRole('dialog', { name: 'Send 2 invitations to 2 guests on WhatsApp' });
  await send.getByRole('button', { name: 'Send all 2' }).click();
  await expect(send.getByText(/Done\. 2 sent of 2/)).toBeVisible({ timeout: 30_000 });
  await send.getByRole('button', { name: 'Done', exact: true }).click();

  // Resend to everyone shown: the printed-card guest is skipped and said so.
  await page.getByRole('checkbox', { name: 'Select all 3 shown' }).check();
  await expect(bar.getByText('3 selected')).toBeVisible();
  await bar.getByRole('button', { name: 'Resend invitations' }).click();
  await expect(page.getByText(/1 skipped .*: Bulk Printed\./)).toBeVisible();
  const resend = page.getByRole('dialog', { name: 'Send 2 invitations to 2 guests on WhatsApp' });
  await resend.getByRole('button', { name: 'Send all 2' }).click();
  await expect(resend.getByText(/Done\. 2 sent of 2/)).toBeVisible({ timeout: 30_000 });
  await resend.getByRole('button', { name: 'Done', exact: true }).click();
  const meta = await (await request.get(`${META}/__sent`)).json();
  const toCode = (code: string) =>
    meta.sent.filter((m: { template: { components: { type: string; parameters: { text?: string }[] }[] } }) =>
      m.template.components.some((c) => c.type === 'button' && c.parameters[0].text === code),
    );
  expect(toCode(ada.code)).toHaveLength(2);
  expect(toCode(bisi.code)).toHaveLength(2);

  // The countdown reminder to the same guests: the days left, as on the website, and their own day. Once the
  // ceremony has started there is nothing to count down to, so the button goes.
  if (Date.now() >= new Date(cfg.events.church.startsAt).getTime()) {
    await expect(bar.getByRole('button', { name: 'Send countdown reminder' })).toHaveCount(0);
    await bar.getByRole('button', { name: 'Clear' }).click();
    await expect(bar).toHaveCount(0);
    return;
  }
  await bar.getByRole('button', { name: 'Send countdown reminder' }).click();
  const remind = page.getByRole('dialog', { name: 'Send the countdown reminder to 2 guests' });
  await expect(remind.getByText(/^Dear Bulk Ada,\s+Just \d+ days to go until our wedding!\s+The Making of Oluwabioye starts at 2:00 PM/)).toBeVisible();
  await remind.getByRole('button', { name: 'Send all 2' }).click();
  await expect(remind.getByText(/Done\. 2 sent of 2/)).toBeVisible({ timeout: 30_000 });
  await remind.getByRole('button', { name: 'Done', exact: true }).click();
  const after = await (await request.get(`${META}/__sent`)).json();
  const reminders = after.sent.filter((m: { template: { name: string } }) => m.template.name === 'oluwabioye_countdown');
  expect(reminders.map((m: { to: string }) => m.to).sort()).toEqual(['2348061110001', '2348061110002']);
  await expect(page.getByText('WhatsApp queued (reminder)').first()).toBeVisible();
  await bar.getByRole('button', { name: 'Clear' }).click();
  await expect(bar).toHaveCount(0);
});

test('guests’ WhatsApp replies arrive in the inbox, alert the couple, and can be answered', async ({ page, request }) => {
  const lara = await addGuest(page.request, { name: 'Lara Bello', phone: '0809 999 9999' });
  const browserErrors: string[] = [];
  page.on('pageerror', (e) => browserErrors.push(`pageerror: ${e.stack || e.message}`));
  page.on('console', (m) => m.type() === 'error' && browserErrors.push(`console: ${m.text()}`));
  // Meta delivers the reply to the webhook, signed with the app secret (a fresh id each attempt, as Meta would).
  const wamid = `wamid.lara.${Date.now()}`;
  const body = JSON.stringify({
    entry: [
      {
        changes: [
          {
            field: 'messages',
            value: {
              contacts: [{ profile: { name: 'Lara' }, wa_id: '2348099999999' }],
              messages: [
                {
                  from: '2348099999999',
                  id: wamid,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: 'text',
                  text: { body: 'Thank you so much!\nWe’ll be there.' },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  const hook = await request.post(`${PUBLIC}/api/whatsapp/webhook`, {
    headers: {
      'Content-Type': 'application/json',
      'X-Hub-Signature-256': 'sha256=' + crypto.createHmac('sha256', 'e2e-app-secret').update(body).digest('hex'),
    },
    data: body,
  });
  expect(hook.status()).toBe(200);
  let meta = await (await request.get(`${META}/__sent`)).json();
  const alert = meta.sent.filter((m: { to: string }) => m.to === '2348011112222').at(-1);
  expect(alert.template.name).toBe('guest_reply_alert');
  expect(alert.template.components[0].parameters.map((p: { text: string }) => p.text)).toEqual(['Lara Bello', 'Thank you so much! We’ll be there.']);

  await page.goto(`${PUBLIC}/admin`);
  await expect(page.getByText('Lara Bello replied on WhatsApp: “Thank you so much!').first()).toBeVisible();
  await page.getByRole('link', { name: 'Inbox' }).click();
  const item = page.getByRole('list', { name: 'Conversations' }).getByRole('button', { name: /Lara Bello/ });
  await expect(item).toContainText('1');
  await item.click();
  const convo = page.getByRole('region', { name: 'Conversation with Lara Bello' });
  const messages = convo.getByRole('log', { name: 'Messages' });
  await expect(messages.getByText('We’ll be there.')).toBeVisible();
  await expect(convo.getByText(/You can reply freely for 2[34] hours more/)).toBeVisible();
  await convo.getByLabel('Reply').fill('See you on the 17th, Lara!');
  await convo.getByRole('button', { name: 'Send' }).click();
  await expect(messages.getByText('See you on the 17th, Lara!')).toBeVisible();
  await expect(convo.getByLabel('Reply')).toHaveValue('');
  meta = await (await request.get(`${META}/__sent`)).json();
  expect(meta.sent.at(-1)).toEqual({
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: '2348099999999',
    type: 'text',
    text: { body: 'See you on the 17th, Lara!', preview_url: true },
  });
  // The link in the alert opens straight on the conversation.
  await page.goto(`${PUBLIC}/admin/inbox?thread=${lara.id}`);
  await expect(page.getByRole('region', { name: 'Conversation with Lara Bello' }).getByRole('log').getByText('See you on the 17th, Lara!')).toBeVisible();
  expect(browserErrors).toEqual([]);
});

test('anyone can ask us to create their own event site from the footer', async ({ page }) => {
  await page.goto(`${PUBLIC}/our-story`);
  await page.getByRole('contentinfo').getByRole('link', { name: 'Let Us Create Your Own Event Site' }).click();
  await expect(page).toHaveURL(`${PUBLIC}/create-your-event-site`);
  await expect(page.getByRole('heading', { name: 'Your celebration, beautifully online' })).toBeVisible();
  // Choosing "Other" asks what the event is; a missing contact is explained.
  await page.getByRole('radio', { name: 'Other (tell us)' }).click();
  await page.getByLabel('What’s the event?').fill('Naming ceremony');
  await page.getByLabel('Your name').fill('Amaka Obi');
  await page.getByRole('button', { name: 'Send enquiry' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'email address or phone number' })).toBeVisible();
  await page.getByLabel('Phone / WhatsApp').fill('0802 222 3333');
  await page.getByLabel('Expected guests').fill('120');
  await page.getByRole('checkbox', { name: 'RSVP and guest list' }).click();
  await page.getByLabel('Tell us about your event').fill('For our baby girl.');
  await page.getByRole('button', { name: 'Send enquiry' }).click();
  await expect(page.getByRole('heading', { name: 'Thank you, Amaka' })).toBeVisible();
  // It reaches the team: saved, and listed for the couple.
  const leads = await (await page.request.get(`${PUBLIC}/api/admin/leads`)).status();
  expect(leads).toBe(401);
  await page.request.post(`${PUBLIC}/api/login`, { data: { kind: 'admin', password: 'test-admin' } });
  const list = await (await page.request.get(`${PUBLIC}/api/admin/leads`)).json();
  expect(list.leads[0]).toMatchObject({ name: 'Amaka Obi', event: 'Other', otherEvent: 'Naming ceremony', guests: 120, features: ['RSVP and guest list'] });
});

test('the gate camera shows a viewfinder and checks a guest in as soon as their card reads', async ({ request }, info) => {
  test.setTimeout(90_000); // starts its own browser with a fake camera
  const g = await addGuest(request, { name: 'Femi Lawal', phone: '08044444444' });
  // A fake camera "filming" the guest's access-card QR code (Chrome loops an MJPEG file as the camera).
  const qr = await QRCode.toBuffer(`${INVITE}/c/${g.code}`, { width: 300, margin: 2 });
  const frame = await sharp({ create: { width: 640, height: 480, channels: 3, background: '#fff' } })
    .composite([{ input: qr, left: 170, top: 90 }])
    .jpeg()
    .toBuffer();
  const video = info.outputPath('qr.mjpeg');
  fs.mkdirSync(path.dirname(video), { recursive: true });
  fs.writeFileSync(video, Buffer.concat(Array.from({ length: 10 }, () => frame)));
  const browser = await chromium.launch({
    ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}),
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${video}`],
  });
  try {
    const ctx = await browser.newContext({ permissions: ['camera'], viewport: { width: 412, height: 915 } });
    const page = await ctx.newPage();
    await page.goto(`${INVITE}/checkin`);
    await page.getByLabel('PIN').fill('4321');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByRole('button', { name: 'Scan access card' }).click();
    // The camera view stays on screen, with the square to aim at.
    const view = page.locator('#reader video');
    await expect(view).toBeVisible({ timeout: 15_000 });
    expect((await view.boundingBox())!.width).toBeGreaterThan(250);
    await expect(page.getByText('Hold the QR code inside the square')).toBeVisible();
    // No button to press: the guest is checked in as soon as the code reads.
    await expect(page.getByText('Welcome')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('Femi Lawal').first()).toBeVisible();
    await page.getByRole('button', { name: 'Stop camera' }).click();
  } finally {
    await browser.close();
  }
});

test('the budget needs the couple’s own passcode on top of the admin password', async ({ page }) => {
  const browserErrors: string[] = [];
  page.on('pageerror', (e) => browserErrors.push(e.message));
  await page.request.post(`${PUBLIC}/api/login`, { data: { kind: 'admin', password: 'test-admin' } });
  await page.goto(`${PUBLIC}/admin`);
  await page.getByRole('link', { name: 'Budget' }).click();
  await expect(page).toHaveURL(`${PUBLIC}/admin/budget`);
  // The first visit chooses the passcode.
  await expect(page.getByRole('heading', { name: 'Choose a budget passcode' })).toBeVisible();
  await page.getByLabel('Passcode').fill('ours-only');
  await page.getByLabel('Type it again').fill('ours-0nly');
  await page.getByRole('button', { name: 'Set passcode and open' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'don’t match' })).toBeVisible();
  await page.getByLabel('Type it again').fill('ours-only');
  await page.getByRole('button', { name: 'Set passcode and open' }).click();

  const totals = page.getByRole('region', { name: 'Totals' });
  await totals.getByRole('button', { name: /Set it/ }).click();
  await page.getByLabel('Total budget in naira').fill('10,000,000');
  await page.getByRole('button', { name: 'Save budget' }).click();
  await expect(totals).toContainText(/10,000,000/);

  await page.getByRole('button', { name: 'Add a line' }).click();
  await page.getByRole('combobox', { name: 'Category' }).fill('Venue');
  await page.getByLabel('What it is').fill('Hall rental');
  await page.getByLabel('Vendor').fill('Garden of Peace');
  await page.getByLabel('Estimate (₦)').fill('3,000,000');
  await page.getByLabel('Agreed price (₦)').fill('2,500,000');
  await page.getByLabel('Paid so far (₦)').fill('1000000');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  const lines = page.getByRole('list', { name: 'Budget lines' });
  await expect(lines.getByRole('button', { name: /Hall rental/ })).toContainText('Part paid');
  await expect(totals).toContainText(/Expected cost.*2,500,000/);
  await expect(totals).toContainText(/Paid so far.*1,000,000/);
  await expect(totals).toContainText(/Still to pay.*1,500,000/);
  await expect(totals).toContainText(/Left in budget.*7,500,000/);

  await lines.getByRole('button', { name: /Hall rental/ }).click();
  await page.getByRole('button', { name: 'Paid in full' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(lines.getByRole('button', { name: /Hall rental/ })).toContainText('all paid');

  // Money coming in: a promise from the parents, part of it received so far.
  const funds = page.getByRole('region', { name: 'Funds' });
  await page.getByRole('button', { name: 'Record funds' }).click();
  await page.getByLabel('From').fill('Mum & Dad');
  await page.getByRole('combobox', { name: 'Source' }).fill('Family');
  await page.getByLabel('Received (₦)').fill('2,000,000');
  await page.getByLabel('Promised (₦)').fill('5,000,000');
  await page.getByRole('button', { name: 'Record', exact: true }).click();
  const received = page.getByRole('list', { name: 'Funds received' });
  await expect(received.getByRole('button', { name: /^Mum & Dad/ })).toContainText('Part received');
  await expect(funds).toContainText(/Funds received.*2,000,000.*3,000,000 more promised/);
  await expect(funds).toContainText(/Paid beyond funds.*500,000/);
  await received.getByRole('button', { name: /^Mum & Dad/ }).click();
  await page.getByRole('button', { name: 'All received' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(funds).toContainText(/Funds in hand.*2,500,000/);
  await expect(received.getByRole('button', { name: /^Mum & Dad/ })).not.toContainText('Part received');

  // A thank-you from the couple's own WhatsApp, with the message ready to send.
  await page.evaluate(() => {
    const w = window as unknown as { opened: string[] };
    w.opened = [];
    window.open = (url?: string | URL) => (w.opened.push(String(url)), null);
  });
  await received.getByRole('button', { name: 'Say thank you to Mum & Dad on WhatsApp' }).click();
  await expect(page.getByLabel('Message')).toHaveValue(/^Dear Mum & Dad,\n\nThank you so much for your generous gift/);
  await page.getByLabel('WhatsApp number').fill('0803 123 4567');
  await page.getByRole('button', { name: 'Open WhatsApp' }).click();
  await expect(received.getByRole('button', { name: /^Mum & Dad/ })).toContainText('Thanked');
  await expect(received.getByRole('button', { name: /^Mum & Dad/ })).toContainText('0803 123 4567');
  const opened = await page.evaluate(() => (window as unknown as { opened: string[] }).opened);
  expect(opened).toHaveLength(1);
  expect(opened[0]).toMatch(/^https:\/\/wa\.me\/2348031234567\?text=Dear%20Mum%20%26%20Dad/);

  // Locked again, the planning team's admin password alone doesn't open it.
  await page.getByRole('button', { name: 'Lock' }).click();
  await expect(page.getByRole('heading', { name: 'Budget passcode' })).toBeVisible();
  expect((await page.request.get(`${PUBLIC}/api/budget`)).status()).toBe(403);
  await page.getByLabel('Passcode').fill('wrong-one');
  await page.getByRole('button', { name: 'Open the budget' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'didn’t work' })).toBeVisible();
  await page.getByLabel('Passcode').fill('ours-only');
  await page.getByRole('button', { name: 'Open the budget' }).click();
  await expect(page.getByRole('list', { name: 'Budget lines' })).toContainText('Hall rental');
  await expect(page.getByRole('list', { name: 'Funds received' })).toContainText('Mum & Dad');
  expect(browserErrors).toEqual([]);
});

test('church invitations put a person’s or a group’s name on the church card, with no code', async ({ page, context }) => {
  const browserErrors: string[] = [];
  const t = String(Date.now()).slice(-5); // unique names, so a retry on the same data still finds its own
  page.on('pageerror', (e) => browserErrors.push(e.message));
  await page.request.post(`${PUBLIC}/api/login`, { data: { kind: 'admin', password: 'test-admin' } });
  await page.goto(`${PUBLIC}/admin`);
  await page.getByRole('link', { name: 'Church invitations' }).click();
  await expect(page).toHaveURL(`${PUBLIC}/admin/church-cards`);
  await page.getByLabel('Name on the card').fill(`RCCG Youth Choir ${t}`);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  const list = page.getByRole('list', { name: 'Church invitations' });
  await expect(list.getByRole('listitem').filter({ hasText: `RCCG Youth Choir ${t}` })).toBeVisible();
  await page.getByRole('button', { name: 'Add several at once' }).click();
  await page.getByLabel('One per line: name, phone').fill(`Mr & Mrs Adeyemi ${t}, 0803 123 4567\n\nThe Bello Family ${t}`);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(list.getByRole('listitem').filter({ hasText: `The Bello Family ${t}` })).toBeVisible();
  await expect(page.getByLabel('One per line: name, phone')).toHaveValue('');
  const adeyemi = list.getByRole('listitem').filter({ hasText: `Mr & Mrs Adeyemi ${t}` });
  await expect(adeyemi).toContainText('0803 123 4567');
  await expect(adeyemi).toContainText('Not sent');

  // A name or number can be corrected in place; Escape leaves it as it was.
  const bello = list.getByRole('listitem').filter({ hasText: `The Bello Family ${t}` });
  await bello.getByRole('button', { name: `Edit The Bello Family ${t}` }).click();
  const edit = list.getByRole('form', { name: `Edit The Bello Family ${t}` });
  await edit.getByLabel('Name on the card').fill(`Dr & Mrs Bello ${t}`);
  await edit.getByLabel('WhatsApp number').fill('0805 765 4321');
  await edit.getByRole('button', { name: 'Save' }).click();
  const drBello = list.getByRole('listitem').filter({ hasText: `Dr & Mrs Bello ${t}` });
  await expect(drBello).toContainText('0805 765 4321');
  await expect(list.getByText(`The Bello Family ${t}`)).toHaveCount(0);

  // Search by name, or by number however it's typed.
  const search = page.getByLabel('Search church invitations');
  await search.fill(`bello ${t}`);
  await expect(list.getByRole('listitem')).toHaveCount(1);
  await expect(list).toContainText(`Dr & Mrs Bello ${t}`);
  await search.fill('+234 803 123');
  await expect(list).toContainText(`Mr & Mrs Adeyemi ${t}`);
  await expect(list).not.toContainText(`Dr & Mrs Bello ${t}`);
  await search.fill(`nobody ${t}`);
  await expect(page.getByText(`No invitation matches “nobody ${t}”.`)).toBeVisible();
  await search.fill('');
  await expect(list.getByText(`Dr & Mrs Bello ${t}`)).toBeVisible();
  await drBello.getByRole('button', { name: `Edit Dr & Mrs Bello ${t}` }).click();
  await list
    .getByRole('form', { name: `Edit Dr & Mrs Bello ${t}` })
    .getByLabel('Name on the card')
    .fill('Someone else');
  await page.keyboard.press('Escape');
  await expect(drBello).toContainText(`Dr & Mrs Bello ${t}`);

  // WhatsApp opens their chat with the message (website and RSVP, no private link), and the card follows.
  let opened = '';
  await context.route('https://wa.me/**', (r) => {
    opened = r.request().url();
    return r.fulfill({ body: 'WhatsApp' });
  });
  // The same in every browser: the card downloads (Chrome 156+ would otherwise open the share box over the list).
  await page.evaluate(() => Object.assign(navigator, { canShare: () => false }));
  await adeyemi.getByRole('button', { name: 'WhatsApp' }).click();
  await expect.poll(() => opened).not.toBe('');
  const wa = new URL(opened);
  expect(wa.pathname).toContain('2348031234567');
  const text = wa.searchParams.get('text') || '';
  expect(text).toMatch(new RegExp(`^Dear Mr & Mrs Adeyemi ${t},`));
  expect(text).toContain(`${PUBLIC}/rsvp`);
  expect(text).not.toContain('/i/');
  await expect(adeyemi).toContainText(/Sent/);

  // The card is drawn from the church art with the name only.
  const card = await page.evaluate(async () => {
    const r = await fetch('/api/admin/church-cards');
    const d = await r.json();
    const img = new Image();
    img.src = d.card.art;
    await img.decode();
    return { w: img.naturalWidth, h: img.naturalHeight };
  });
  expect(card).toEqual({ w: 1024, h: 1536 });
  expect(browserErrors).toEqual([]);
});
