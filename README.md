# Sarah & Damilare · Wedding site and invitation desk

After the wedding (from 20 December 2026) there is **one site, Oluwabioye**: the story of the wedding, shared by link and kept out of search engines. It's a static Next.js + Tailwind + shadcn/ui site on Firebase Hosting, with one Cloud Function as the JSON API and Firestore for data.

| Address | Who | What |
| --- | --- | --- |
| `oluwabioye.dabioye.com` | Anyone with the link | The story of the day: the couple, the church ceremony and *The Making of Oluwabioye*, Our Story, gallery, **wishes** (shown once approved), gifts and contacts. Old invitation, RSVP, gate and personal `/i/CODE` links land on the home page. Not indexed (`noindex` header, meta tag and `robots.txt`). |
| `oluwabioye.dabioye.com/admin` | You two + planners | The desk: guest list and WhatsApp (including **Thank our guests**), church invitations and RSVPs, wishes, gate list, table plan, budget, inbox and **Edit website**. |
| `sarahanddamilare.dabioye.com` | Old links | Forwards every page to the same page on Oluwabioye (hosting target `old`, `web/redirect-site/`). Its `/api` still works, because Meta's webhook can't follow a redirect. |

Hosting targets (`.firebaserc`): `public` is the site `oluwabioye-invite` (oluwabioye.dabioye.com) and `old` is `sarahanddamilare`. The `invite` target in `firebase.json` is the retired invitation-only site: it is still built for the local tests, but not deployed (the workflow deploys `hosting:public,hosting:old`).

Before the wedding there were two sites: the public church website on `sarahanddamilare.dabioye.com`, and the private invitation site on `oluwabioye.dabioye.com` (code entry, `/i/CODE` invitations with access cards, `/checkin` for ushers). That code is still in the repo.

### How it fits together

- `web/` — the Next.js app, exported as **two static sites**. Pages named `page.public.tsx` go only to the public site, `page.invite.tsx` only to the invite site, `*.shared.tsx` to both. Files in `web/site-assets/<site>/` are copied into that site only (the traditional invitation card never ships on the public domain).
- `functions/` — the API (`/api/**`, `/media/**`, `/calendar/**`), reached through Firebase Hosting rewrites on both sites. `functions/src/config.js` holds the wedding details for both the API and the pages.
- `firebase.json` — two Hosting targets: `public` → site `sarahanddamilare`, `invite` → site `oluwabioye-invite` (see `.firebaserc`). Every `/i/CODE` and `/c/CODE` is served by one static page that reads the code in the browser.
- Wrong invitation codes are limited to 10 per visitor per 15 minutes (counted in Firestore); right codes never count.

## Hosting on Firebase (project `sarahanddamilare`, Blaze plan)

Day to day you don't deploy by hand: **every push to `main` is tested and deployed by GitHub Actions** (see below). You can also start a deploy from GitHub → Actions → "Test and deploy to Firebase" → **Run workflow**.

### Secrets (already set; change them like this)

The site reads six secrets from Secret Manager (all six must exist, or the deploy fails). To change one (for example the admin password), run it from a computer logged in with `firebase login`, then redeploy:

```bash
firebase functions:secrets:set ADMIN_PASSWORD --project sarahanddamilare   # /admin
firebase functions:secrets:set CHECKIN_PIN    --project sarahanddamilare   # ushers at /checkin
firebase functions:secrets:set SESSION_SECRET --project sarahanddamilare   # any long random string
firebase functions:secrets:set WHATSAPP_TOKEN        --project sarahanddamilare   # see "WhatsApp Business" below
firebase functions:secrets:set WHATSAPP_APP_SECRET   --project sarahanddamilare
firebase functions:secrets:set WHATSAPP_VERIFY_TOKEN --project sarahanddamilare
firebase functions:secrets:access ADMIN_PASSWORD --project sarahanddamilare  # show the current value
```

Or in the browser: Google Cloud console → Security → **Secret Manager** → pick the secret → **New version**, then re-run the GitHub workflow.

### Custom domains (DNS at Namecheap)

Each domain belongs to its own Hosting site: in the Firebase console → Hosting, open site **sarahanddamilare** → **Add custom domain** → `sarahanddamilare.dabioye.com`, and site **oluwabioye-invite** → `oluwabioye.dabioye.com`.

In Namecheap → Domain List → `dabioye.com` → **Manage** → **Advanced DNS**, add the records Firebase shows (usually an **A** record and a **TXT** record per subdomain, sometimes an `_acme-challenge` record). In the **Host** field type only the part before the domain (`sarahanddamilare`, `oluwabioye`, `_acme-challenge.oluwabioye`), not the full name. Delete any old record for the same host first. Back in Firebase click **Verify**; SSL is issued automatically, usually within an hour (up to 24 h).

### Auto-deploy from GitHub

`.github/workflows/deploy.yml` runs every check on each pull request and push (API tests, lint, types, unit tests, both builds and browser tests), and deploys on pushes to `main` when the repo has a `FIREBASE_SERVICE_ACCOUNT` secret (it does). **Actions → Test and deploy to Firebase → Run workflow** deploys by hand; the optional *What to deploy* box takes a `firebase deploy --only` value such as `hosting:invite`. To set it up again, e.g. for a new project:

1. Google Cloud console → IAM & Admin → **Service accounts** → create `github-deploy` with these roles:
   **Firebase Admin**, **Cloud Functions Admin**, **Cloud Run Admin**, **Service Account User**, **Secret Manager Admin**, **Artifact Registry Administrator**, **Service Usage Consumer**.
2. As a project owner, enable the **Cloud Billing API** once (the deploy account may not enable it itself):
   https://console.cloud.google.com/apis/library/cloudbilling.googleapis.com?project=sarahanddamilare
3. Service account → **Keys** → Add key → JSON. Paste the whole file into GitHub → repo Settings → Secrets and variables → Actions → **New repository secret** `FIREBASE_SERVICE_ACCOUNT`. Then delete the downloaded file.
4. Optional repo variables `BASE_URL` / `INVITE_URL` override the two domains.

Without the secret, the workflow still runs the tests and skips the deploy.

### Deploying from your own computer (fallback)

Needs **Node 22** (the Firebase CLI loads the code with your local Node; Node 20 fails with `ERR_REQUIRE_ESM`) and **firebase-tools 15**:

```bash
# Node 22 via nvm (works on Intel and Apple Silicon Macs)
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash   # then open a new terminal
nvm install 22
npm install -g firebase-tools@15
firebase login --reauth

cd functions && npm ci && cp .env.example .env && cd ..
cd web && npm ci && npm run build && cd ..
firebase deploy --only hosting,functions,firestore --project sarahanddamilare
```

Troubleshooting:
- `Authentication Error` → `firebase login --reauth`.
- `An unexpected error has occurred` → look at the end of `firebase-debug.log`. `ConnectTimeoutError` there means a slow or filtered network: try `export NODE_OPTIONS="--dns-result-order=ipv4first --network-family-autoselection-attempt-timeout=2000"`, another network, or just run the GitHub workflow instead.
- `Permissions denied enabling <service>` → open the link it prints as a project owner and click **Enable**.

### Cost and notes
- Blaze is required for Cloud Functions. At this traffic it stays in the free allowance; set a $1 budget alert.
- Photos uploaded in the admin are stored in Firestore (resized in the browser to under 1 MB) and served from `/media/…` with a one-year CDN cache.
- Guests' photos and videos from the day (`/memories`) need the project's default Storage bucket. See [Photos and videos from the day](#photos-and-videos-from-the-day-memories).
- The session cookie is named `__session` because Firebase Hosting drops all other cookies.
- Firestore rules deny all browser access; only the function reads and writes.

## Photos and videos from the day (`/memories`)

Anyone with the link can share photos (JPEG, PNG, WebP, GIF, up to 40 MB) and videos (MP4, MOV, WebM, up to 1 GB) with their name and an optional caption. The home page has a **Memories** section that links there.

- **Guests' uploads wait for you.** They land in **Desk → Photos & videos → Waiting**. **Approve** puts one on the website, **Hide** takes it off (its old link stops working), and **Delete** removes the file for good.
- **Your own uploads go straight up.** On that desk page, **Add your own** posts them at once under "From Sarah & Damilare", shown first on `/memories`. Planners' uploads also go straight up, under the name they type.
- **Files keep their original quality.** The browser also draws a small preview (kept in Firestore like the other uploaded images). **Original** on the desk opens the full file.
- **Uploads bypass the function.** The server opens a resumable upload to Cloud Storage, and the browser sends the file straight there. Nothing is public until approved: each file is read through a Firebase download token that only the server holds, and the website gets it only after approval. Unfinished uploads are cleared after a day.

**One-time setup:** in the Firebase console → **Storage** → **Get started**, choose **production mode** and location `europe-west1`. That creates the default bucket (`sarahanddamilare.firebasestorage.app`). Production-mode rules deny all browser access, which is what we want, since only the function writes. To use a different bucket, set `MEMORIES_BUCKET` in `functions/.env`.

Locally (`STORE=json`), files go to `data/memories/` instead.

## Editing the website without code

Sign in at `/admin` → **Edit website**. From your phone you can:
- upload the couple photo, gallery photos and story photos (resized automatically)
- replace the church and traditional invitation cards
- write Our Story (moments with dates, text and photos; reorder or delete)
- set the Joy registry link and message, RSVP deadline (shown on private invitations), notes for church guests
- turn the wax-seal opening on or off
- open or close the church RSVP at `/rsvp`

Changes go live within about a minute (the pages cache the content briefly). `functions/src/config.js` still holds the fixed details (names, venues, times) and the defaults.

## Local development

Needs Node 22.

```bash
cd functions && npm ci && cd ../web && npm ci

npm run dev        # hot reload: public site http://localhost:3000, invite site http://localhost:3001
npm run preview    # build both sites, then serve them exactly as Firebase Hosting would
```

Locally the admin password is `dev-password` and the gate PIN is `1234`; data goes to `./data/guests.json`. `web/scripts/serve.mjs` reads the real `firebase.json`, so redirects and rewrites behave as they do on Firebase.

Checks (all run in GitHub Actions too):

```bash
cd functions && npm test           # API tests (npm run test:firestore runs them on the Firestore emulator)
cd web && npm run lint && npm run typecheck && npm run format:check
cd web && npm test                 # unit tests
cd web && npm run build && npm run test:e2e   # browser tests against both built sites
```

## Editing details

Everything is in `functions/src/config.js`: families, events, venues, map links, RSVP date, contacts, story, **registryUrl** (your withjoy.com link), public notes, guest notes for the private invite, and the WhatsApp message. The weekday is calculated from `date`.

## Invitation card name slot

On private invitations each guest's name is written into the traditional card; long names go on two smaller lines. If you upload a new card design, leave that space empty; adjust `invitationArt.nameSlot` in `config.js` if the name sits too high or low.

## WhatsApp Business (Cloud API, from +234 807 269 2636)

Invitations can go out from the couple's WhatsApp Business number without opening WhatsApp:
- **Send · WhatsApp** on a guest shows exactly what they'll get (their card and the message), then sends it.
- **Send all pending via WhatsApp** works through everyone who hasn't had theirs.
- Each guest shows how far their invite got: blue = queued/sent, green = delivered, solid green = read, red = failed, with the reason.
- **Inbox** (`/admin/inbox`) collects guests' replies. You can answer in free text for 24 hours after the guest's last message (WhatsApp's rule). After that, answer from the phone.
- Every reply also sends an alert to your own phone.

Until it's connected, the desk works as before: it opens WhatsApp with the message, then shares the card.

### 1. Templates (WhatsApp Manager → Message templates → Create)

The site reads each template from Meta (language, image header, variables, button), so you can edit the wording later without a code change.

**`oluwabioye_invitation`** (approved, Marketing). If its header is an **Image**, each guest's personalised card is sent as that image. Without an image header, the message goes out on its own. The body variables are filled by their sample values: a name sample gets the guest's name, and a date sample gets the RSVP date. A dynamic **View invitation** button `https://oluwabioye.dabioye.com/i/{{1}}` gets the guest's code.

**`oluwabioye_church_invitation`** (Marketing, English), the church-wedding invitation with the guest's church card. Guests invited to the church wedding get it; guests invited to both get the traditional invitation first, then this one. Until it is approved, church invitations go from the desk by hand, and the WhatsApp Business panel says so.
- **Header:** Image. For the sample, upload any guest's church card (download one with **Card** on the desk).
- **Body:**
  ```
  Dear {{1}},

  Sarah & Damilare joyfully invite you to their wedding on Thursday, 17 December 2026 at 10:00 AM, at RCCG Garden of Peace, Region 52 Headquarters, 78/80 Falolu Road, Surulere, Lagos.

  We look forward to celebrating with you.
  ```
  Sample for `{{1}}`: `Tope Omidiji`.
- **Button:** Visit website · text `Details and directions` · **Static** URL `https://sarahanddamilare.dabioye.com`.

It is Marketing, not Utility: Meta treats an invitation nobody asked for as marketing, and moves a template submitted as Utility to Marketing if its wording is promotional.

**`oluwabioye_countdown`** (Utility, English), the countdown reminder. Tick guests on the desk and use **Send countdown reminder**. The days left are counted to the ceremony exactly like the website's countdown, and the line about their day follows the events they're invited to (`reminderDetails` in `functions/src/config.js`).

**`oluwabioye_thank_you`** (English), the thank-you after the wedding, sent to everyone on both lists (guest list and church invitations). Meta will most likely class it as Marketing, which costs more per message than Utility and is capped per person by Meta, so some may not be delivered. Body, with one named variable:

```
Dear {{guest_name}},

Thank you for being part of our wedding celebrations. Your love, prayers, kind wishes and support mean so much to us, and we are truly grateful.

With love,
Sarah & Damilare
#OluwAbioye
```

Sample for `guest_name`: Tope Omidiji. Once it's approved, **Thank our guests** shows **Send all N from the Business number**: after a confirmation it sends each person once (one message per number, even if they're on both lists), marks them thanked on both lists, and lists any that failed so you can send those from your own WhatsApp.
- **Type of variable:** Name.
- **Body:**
  ```
  Dear {{guest_name}},

  Just {{countdown}} to go until our wedding on Thursday, 17 December 2026!

  {{event_details}}

  We can't wait to celebrate with you.
  Sarah & Damilare
  ```
  Samples: `guest_name` = `Tope Omidiji`, `countdown` = `21 days`, `event_details` = `The Wedding Ceremony is at 10:00 AM at RCCG Garden of Peace, Region 52 Headquarters, 78/80 Falolu Road, Surulere.`
- **Button:** Visit website · text `View invitation` · **Dynamic** URL `https://sarahanddamilare.dabioye.com/{{1}}` (sample `https://sarahanddamilare.dabioye.com/i/B27CVE`). Guests of the traditional wedding go to their own invitation and access card; church-only guests go to the website.

Meta may move it to Marketing; it sends the same either way.

**`guest_reply_alert`** (Utility, English), the alert sent to your own phone when a guest replies:
- **Body:**
  ```
  New reply: {{1}} replied to their invitation: {{2}}. Open the inbox to answer.
  ```
  Samples: `{{1}}` = `Tope Omidiji`, `{{2}}` = `Thank you, we'll be there!`

  Meta rejects templates whose body starts or ends with a variable. That's why the requested text "{{1}} replied to their invitation: {{2}}" has a few words around it.
- **Button:** Visit website · text `Open inbox` · **Static** URL `https://sarahanddamilare.dabioye.com/admin/inbox`.

  A dynamic URL `https://sarahanddamilare.dabioye.com/{{1}}` also works (sample `https://sarahanddamilare.dabioye.com/admin/inbox`). It opens straight on that guest's conversation.

### 2. Secrets and settings

| What | Where |
| --- | --- |
| `WHATSAPP_TOKEN`: permanent System User token (expiry **Never**) with `whatsapp_business_messaging` and `whatsapp_business_management` | Secret |
| `WHATSAPP_APP_SECRET`: Meta app → App settings → Basic → **App secret** (signs the webhook) | Secret |
| `WHATSAPP_VERIFY_TOKEN`: any random string you make up, also typed into Meta in step 3 | Secret |
| `WHATSAPP_ALERT_TO`: your personal number for reply alerts, e.g. `0803…` or `+44…` | GitHub repo **variable** (Settings → Secrets and variables → Actions → Variables) |
| `WHATSAPP_PHONE_ID`: already in `functions/src/config.js` (`1170328419507856`); a variable of the same name overrides it | optional variable |

A secret you aren't ready to use can be set to `none`; that feature then stays off. The desk's **WhatsApp Business** panel shows the following, and says plainly if anything needs fixing:
- the number and its quality rating;
- the template and whether it's approved;
- whether the token expires.

### 3. Webhook (receipts and replies)

Meta app → WhatsApp → Configuration → Webhook:
- **Callback URL:** `https://sarahanddamilare.dabioye.com/api/whatsapp/webhook`
- **Verify token:** the same `WHATSAPP_VERIFY_TOKEN`
- **Subscribe** to the **messages** field. That one field carries both delivery receipts and guests' replies.

### 4. Turn it on

1. Test with **Send · WhatsApp** on a guest entry with your own number.
2. Optionally tick **Edit website → WhatsApp invitations → Send automatically**. Guests are then sent their invitation as soon as they're added or imported. With an image template, the server draws each guest's personalised card (`functions/src/card.js`, laid out exactly like the desk's card), so automatic sends and **Send all pending** include it too. Each guest is sent the template for each event they are invited to (traditional, church, or both), and each send is tracked on its own.
3. Use **Send all pending via WhatsApp** for everyone else. Guests marked "Printed card" or who declined are skipped.

A new WhatsApp Business account can message about 250 people a day, which covers the whole guest list.

## Private budget (`/admin/budget`)

The budget and expenses page is for the two of you only. It needs the admin password **and** a separate budget passcode, so the planning team can use the invitation desk without seeing it.

- The first time either of you opens **Budget** (top of the invitation desk), choose the passcode (6+ characters). Only a scrypt hash of it is stored.
- Once unlocked it stays open on that device for a day. **Lock** closes it at once; everything else keeps working.
- Each line has a category, vendor, estimate, agreed price, amount paid and the date the balance is due. The page totals what is expected, paid and still owed against your overall budget, shows each category, and lists the payments coming up. **Export** downloads a CSV for Excel or Sheets.
- **Funds received** tracks money coming in: your savings, and gifts or contributions from family and friends. Record who it's from, what was promised and what has arrived. The page then shows funds in hand (received, less what's paid) and how much is still to raise for the payments left, after counting promises. Its own export button downloads the funds as CSV.
- Forgot the passcode? Delete the document `private/budget-lock` in the Firebase console (Firestore). The budget is kept, and the next visit asks you to choose a new passcode.

## Church invitations for people and groups (`/admin/church-cards`)

The church wedding is open to all, so its card has no code. In **Church invitations** (top of the invitation desk), add a person or a group, e.g. "Mr & Mrs Adeyemi" or "RCCG Youth Choir", one at a time or several at once (one per line: `name, phone`). Their name is written in the box on the church card (`web/site-assets/public/img/church-card.jpg`).

- **WhatsApp** opens their chat with the message: the date, time, venue, the website and its RSVP. With no number, you pick the chat or group in WhatsApp. Then the card follows: on a phone tap **Share card**, on a computer it is downloaded to attach. The invitation is then marked sent.
- **Card** saves or shares the card on its own; the copy button copies the message.
- They aren't added to the invitation desk, so its numbers stay the private (traditional) invitations. Replies come through the public RSVP (**Church RSVPs**).
- If the name sits too high or low on a new card design, adjust `churchCard.nameSlot` in `functions/src/config.js`. The message is `churchMessage` there.

## Email invitations

Guests with an email address can get their invitation by email: their personalised card, the invitation message and a **View your invitation & RSVP** button.
- With **Edit website → Automatic invitations** on, they're emailed as soon as they're added or imported, as well as sent on WhatsApp.
- On the desk, **Email** sends one by hand. For guests whose *Send via* is Email, it's the **Send · Email** button.

It works with any email account that allows SMTP, for example:
- Gmail, with an app password: `smtp.gmail.com`, port `465`, about 500 emails a day;
- Zoho Mail;
- Namecheap Private Email;
- Resend.

Set it up like this:

1. **The password, as a secret** (it must exist before the next deploy, or the deploy fails; use `none` until you're ready):
   ```bash
   firebase functions:secrets:set SMTP_PASS --project sarahanddamilare
   ```
2. **The settings, as GitHub repo variables** (Settings → Secrets and variables → Actions → Variables):

   | Variable | Example |
   | --- | --- |
   | `SMTP_HOST` | `smtp.gmail.com` |
   | `SMTP_PORT` | `465` (the default) |
   | `SMTP_USER` | the mailbox, e.g. `sarahanddamilare@gmail.com` |
   | `MAIL_FROM` | optional, e.g. `Sarah & Damilare <sarahanddamilare@gmail.com>` |
   | `MAIL_REPLY_TO` | optional, where replies go |

3. Redeploy. **Edit website** then says which address invitations are emailed from. Email yourself once from the desk to check it.

## Sending traditional invitations

1. Import your list (`guest-template.csv` shows the columns) or add guests one by one.
2. With WhatsApp Business connected (above), tap **Send all pending via WhatsApp**, or **Send · WhatsApp** on a guest. Without it, filter **Not sent** and tap **Send next on WhatsApp** (or **Send · WhatsApp** on a guest). Guests invited to the traditional wedding get their **personalised card** (their name and access code on the card) as well as the message. WhatsApp opens the guest's chat with the message ready, so send it. On a phone, come back to the desk and tap **Share card**, pick WhatsApp, then the guest (top of your recent chats). On a laptop the card is downloaded instead, so attach it in the chat. WhatsApp can't take an image and a caption from a link, and drops the text when an image is shared, so they go as two messages. **Card** downloads a guest's card on its own. The message reminds guests the link is personal. Guests who lose the link can type their code (the last 6 characters of the link) on `oluwabioye.dabioye.com`.
3. For printed cards, set *Send via → Printed card* and tick **Card given**.
4. Chase **Sent, not opened** and **Opened, no reply** before the RSVP date.
5. To change several guests at once, tick them (or **Select all shown** after a search or filter). The bar that appears sets them all to **Church only**, **Traditional only** or **Both**, and offers to send any invitation they're now owed. **Resend invitations** sends each ticked guest every invitation WhatsApp Business can send them again. **Send countdown reminder** sends them the countdown reminder.

## Chasing RSVPs

The desk shows how many guests were sent their invitation but haven't replied. **Remind them to RSVP** goes through them one at a time: each guest's chat opens on your own WhatsApp with a reminder and their link, ready to send (free, and from a number they know). Each reminder is recorded, and guests already reminded are skipped unless you switch that off. Once the countdown template is approved, the same dialog can send them all the countdown reminder from the Business number instead.

After the wedding, **Thank our guests** on the desk thanks everyone on both lists, the guest list and the church invitations, one at a time from your own WhatsApp: each chat opens with the thank-you ready (free, from a number they know). Someone on both lists with the same number comes up once and is marked as thanked on both. Church invitations to a group chat have no number, so the dialog counts them for you to thank in the group. The wording doesn't assume anyone came, so it suits everyone. You can narrow it to one list or to guests who said yes. The message is written once at the top, with `{name}` for their name, and the browser remembers your wording. Each thank-you is recorded, so people already thanked are skipped unless you switch that off. The **Send countdown reminder** button disappears once the ceremony has started.

The red **WhatsApp failed** chip filters the desk to guests whose WhatsApp Business send failed, grouped by Meta's reason with what to do about each, and a **Retry** for each group (it previews first).

## Table plan (`/admin/tables`)

Everyone invited to the reception who hasn't declined, by table, plus who is **still to place**. Type a table in a guest's box to seat or move them; the gate and their access card show it. Counts are invitations, not people. **Print** gives the planners a copy.

## On the day

Give ushers `/checkin` and the PIN. Green = welcome, amber = card already used, red = not on the list or declined. **Offline:** each usher's phone keeps an offline copy of the guest list (refreshed every 5 minutes while online; the gate shows when it was last updated). If the connection drops, scanning a card or typing a code still answers green, amber or red from that copy; check-ins are saved on the phone and sent by themselves when the connection is back, with the time they happened. If another phone had already checked the same guest in, the usher is told. Name search needs a connection. Every entry in the copy is locked with that guest's own code, so the phone can only open the entry for a card it scans: ushers still can't read the guest list. **Have each usher open `/checkin` with a connection before guests arrive**, so the copy is on their phone. A phone without the copy shows a red **Not checked in** panel with **Try again** when a check-in can't go through.

Print the **Gate list** (`/admin/gate-list`, top of the desk) the night before: everyone invited to the reception, A to Z (titles ignored), with code, table, RSVP, driver card and a box to tick. It's the fallback if phones or the network fail.

## Planner sign-ins (Edit website → Planner sign-ins)

Each planner can have their own password for the invitation desk and the gate. Sarah and Damilare add them (name and
password) while signed in with the main password; planners can't see or change this list. The activity feed then shows
who did each thing ("by Busayo"; "by Main login" for the main password, "by Gate" for the gate PIN). Removing a planner
signs them out within about 15 seconds. Only scrypt hashes of the passwords are stored. Planners can open the budget
with its passcode but can't set or change the passcode. The main `ADMIN_PASSWORD` keeps working; once every planner has
their own, change it so that only the couple knows it.

## Backups

A copy of everything (guests, church invitations and RSVPs, wishes, WhatsApp messages, activity, enquiries, settings and the budget) is made on the first admin visit of each day and kept for 14 days in Firestore (`private/backup-*`). **Edit website → Backups** lists them and downloads any day's copy, or everything as it is now, as JSON. Downloads include the budget only while the budget is unlocked. Photos aren't included. Download one now and then to keep a copy off Firebase.

To restore, give a downloaded copy to whoever maintains the site: each list in it (`guests`, `churchCards`, …) maps to the Firestore collection of the same name.

## Switching from the old single site (one time)

The old site ran everything from one Hosting site and a function called `app`. The new one uses two Hosting sites and a function called `api`. To switch without breaking invitation links:

1. **Create the invite site:** `firebase hosting:sites:create oluwabioye-invite --project sarahanddamilare` (or Firebase console → Hosting → *Add another site*).
2. **Deploy the API and the invite site only:** Actions → Run workflow on this branch with *What to deploy* = `functions:api,hosting:invite`. The old site keeps working (it still uses `app`). Test at `https://oluwabioye-invite.web.app`.
3. **Move the invite domain:** Firebase console → Hosting → site *sarahanddamilare* → remove `oluwabioye.dabioye.com`; then site *oluwabioye-invite* → *Add custom domain* → `oluwabioye.dabioye.com`, and update the Namecheap records it shows. Wait for **Connected**. (Links on that domain may not open until the certificate is issued, usually under an hour.)
4. **Merge the pull request.** The push to `main` deploys everything: the new public site goes live and the old `app` function is removed.
