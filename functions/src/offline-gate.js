// The gate's offline list: a copy of the guest list that each usher's phone keeps, so check-in carries on when the
// venue's connection drops. Ushers must still not be able to read the guest list, so every entry is locked with that
// guest's own invitation code: the phone can open an entry only when its card is scanned or its code typed.
//
// For each guest, PBKDF2(code, salt) gives 48 bytes: the first 16 name the entry (so it can be found without the
// list being readable) and the last 32 are its AES-256-GCM key. The salt changes daily; keys are cached for the day
// because PBKDF2 is deliberately slow.
const crypto = require('crypto');
const { promisify } = require('util');

const pbkdf2 = promisify(crypto.pbkdf2);
// Enough to make guessing all 887 million possible codes slow, while the first build of the day stays quick on a
// small Cloud Function. Reading the list needs the gate PIN anyway, and anyone with the PIN can search names online.
const ITERATIONS = 10_000;
const b64 = (buf) => Buffer.from(buf).toString('base64url');

let cache = { salt: '', keys: new Map() };

async function keysFor(code, salt) {
  if (cache.salt !== salt) cache = { salt, keys: new Map() };
  let k = cache.keys.get(code);
  if (!k) {
    const dk = await pbkdf2(code, Buffer.from(salt, 'base64url'), ITERATIONS, 48, 'sha256');
    k = { id: b64(dk.subarray(0, 16)), key: dk.subarray(16) };
    cache.keys.set(code, k);
  }
  return k;
}

/** What the gate shows about a guest, locked under their code. `secret` makes the day's salt. */
async function roster(guests, secret, day = new Date().toISOString().slice(0, 10)) {
  const salt = b64(crypto.createHmac('sha256', String(secret)).update(`gate-salt:${day}`).digest().subarray(0, 16));
  const entries = {};
  // Derive in small batches: PBKDF2 runs on Node's thread pool, four at a time.
  for (let i = 0; i < guests.length; i += 8) {
    await Promise.all(
      guests.slice(i, i + 8).map(async (g) => {
        const { id, key } = await keysFor(String(g.code).toUpperCase(), salt);
        const iv = crypto.randomBytes(12);
        const c = crypto.createCipheriv('aes-256-gcm', key, iv);
        const body = JSON.stringify({
          name: g.name,
          code: g.code,
          table: g.table || '',
          driverCard: !!g.driverCard,
          honour: g.honour || '',
          rsvp: g.rsvp,
          checkedInAt: g.checkedInAt || null,
        });
        const ct = Buffer.concat([c.update(body, 'utf8'), c.final(), c.getAuthTag()]);
        entries[id] = `${b64(iv)}.${b64(ct)}`;
      }),
    );
  }
  return { v: 1, salt, iterations: ITERATIONS, at: new Date().toISOString(), count: guests.length, entries };
}

/** A queued offline check-in's time: accepted if it's in the last day and not in the future, else now. */
function checkInTime(at) {
  const t = Date.parse(at || '');
  const now = Date.now();
  return Number.isFinite(t) && t <= now + 60_000 && t >= now - 864e5 ? new Date(Math.min(t, now)).toISOString() : new Date(now).toISOString();
}

module.exports = { roster, checkInTime, ITERATIONS };
