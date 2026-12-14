// Sign-ins for the planning team, each with their own password, made and removed by the couple from the admin.
// Only scrypt hashes are stored (in the private collection), never the passwords.
const crypto = require('crypto');
const store = require('./store');

const DOC = 'planners';
const hash = (pw, salt) => new Promise((ok, bad) => crypto.scrypt(String(pw), salt, 32, (e, k) => (e ? bad(e) : ok(k.toString('hex')))));

// Sessions are checked against this list on every request, so it is cached briefly per instance.
let cache = null;
async function all() {
  if (cache && Date.now() - cache.t < 15_000) return cache.list;
  const list = ((await store.getDoc(DOC)) || {}).list || [];
  cache = { t: Date.now(), list };
  return list;
}
async function save(list) {
  await store.setDoc(DOC, { list });
  cache = { t: Date.now(), list };
}
const shown = (p) => ({ id: p.id, name: p.name, at: p.at, lastAt: p.lastAt || null });

async function list() {
  return (await all()).map(shown);
}
async function byId(id) {
  return (await all()).find((p) => p.id === id) || null;
}
async function add(name, password) {
  name = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  password = String(password || '');
  if (!name) throw new Error('Give the planner a name.');
  if (password.length < 8) throw new Error('Use a password of at least 8 characters.');
  const ps = await all();
  if (ps.some((p) => p.name.toLowerCase() === name.toLowerCase())) throw new Error(`There is already a sign-in for ${name}.`);
  for (const p of ps) if (await matches(p, password)) throw new Error('That password is already used by another planner. Choose a different one.');
  const salt = crypto.randomBytes(16).toString('hex');
  const p = { id: crypto.randomBytes(6).toString('hex'), name, salt, hash: await hash(password, salt), at: new Date().toISOString() };
  await save([...ps, p]);
  return shown(p);
}
async function remove(id) {
  const ps = await all();
  const left = ps.filter((p) => p.id !== id);
  if (left.length === ps.length) return false;
  await save(left);
  return true;
}
async function matches(p, password) {
  const h = Buffer.from(await hash(password, p.salt), 'hex');
  const want = Buffer.from(p.hash, 'hex');
  return h.length === want.length && crypto.timingSafeEqual(h, want);
}
/** The planner whose password this is, or null. Records when they last signed in. */
async function check(password) {
  const ps = await all();
  for (const p of ps) {
    if (await matches(p, password)) {
      await save(ps.map((x) => (x.id === p.id ? { ...x, lastAt: new Date().toISOString() } : x)));
      return shown(p);
    }
  }
  return null;
}

module.exports = { list, byId, add, remove, check, _reset: () => (cache = null) };
