// Photos and videos from the wedding day, shared by guests on the website (and by the couple from the desk).
// A guest's upload waits for the couple to approve it; uploads from the desk (the couple, their planners) go
// straight onto the website, and the couple's own are marked as theirs.
// Each record goes: uploading -> pending -> approved / hidden. The file lives in memory-files.
const crypto = require('crypto');
const store = require('./store');
const files = require('./memory-files');

const COL = 'memories';
const STATUSES = ['pending', 'approved', 'hidden'];
const TYPES = {
  'image/jpeg': ['photo', 'jpg'],
  'image/png': ['photo', 'png'],
  'image/webp': ['photo', 'webp'],
  'image/gif': ['photo', 'gif'],
  'video/mp4': ['video', 'mp4'],
  'video/quicktime': ['video', 'mov'],
  'video/webm': ['video', 'webm'],
};
const MAX = { photo: 40 * 1024 * 1024, video: 1024 * 1024 * 1024 };
const str = (v, max) => String(v ?? '').trim().slice(0, max);
const now = () => new Date().toISOString();

/** A new record waiting for its file, or { error } saying what to fix. */
function clean(input = {}, { couple = false, trusted = couple } = {}) {
  const type = str(input.type, 60).toLowerCase();
  const t = TYPES[type];
  if (!t) return { error: 'Please choose a photo (JPEG, PNG, WebP) or a video (MP4, MOV, WebM).' };
  const [kind, ext] = t;
  const size = Math.floor(Number(input.size) || 0);
  if (size <= 0) return { error: 'That file looks empty.' };
  if (size > MAX[kind]) return { error: kind === 'photo' ? 'Photos can be up to 40 MB.' : 'Videos can be up to 1 GB. Please share a shorter clip.' };
  const id = crypto.randomUUID();
  const m = {
    id,
    name: couple ? str(input.name, 80) || 'Sarah & Damilare' : str(input.name, 80),
    caption: str(input.caption, 200),
    kind,
    type,
    size,
    path: `memories/${id}.${ext}`,
    key: crypto.randomBytes(18).toString('base64url'),
    fromCouple: !!couple,
    trusted: !!(trusted || couple),
    status: 'uploading',
    thumb: '',
    width: Math.max(0, Math.floor(Number(input.width) || 0)),
    height: Math.max(0, Math.floor(Number(input.height) || 0)),
    token: '',
    url: '',
    createdAt: now(),
    reviewedAt: null,
  };
  if (!m.name) return { error: 'Please tell us your name.' };
  return { memory: m };
}

const newestFirst = (a, b) => String(b.createdAt).localeCompare(String(a.createdAt));
const all = async () => (await store.budgetItems(COL)).sort(newestFirst);
const byId = async (id) => (await store.budgetItems(COL)).find((m) => m.id === String(id)) || null;
const save = (m) => store.saveBudgetItem(m, COL);

/** What visitors see: approved photos and videos, oldest first so the day reads in order, the couple's first. */
async function approved() {
  return (await all())
    .filter((m) => m.status === 'approved' && m.url)
    .sort((a, b) => Number(b.fromCouple) - Number(a.fromCouple) || String(a.createdAt).localeCompare(String(b.createdAt)))
    .map((m) => ({ id: m.id, name: m.name, caption: m.caption, kind: m.kind, url: m.url, thumb: m.thumb, width: m.width, height: m.height, fromCouple: m.fromCouple, at: m.createdAt }));
}
/** The desk's view: everything except the secrets that open an upload. */
const forDesk = (m) => {
  const { key, token, ...rest } = m;
  void key;
  void token;
  return rest;
};

/** Opens an upload; returns { memory, uploadUrl } or { error }. */
async function start(input, { couple = false, trusted = couple, origin = '' } = {}) {
  const { memory, error } = clean(input, { couple, trusted });
  if (error) return { error };
  const uploadUrl = await files.startUpload(memory, origin);
  await save(memory);
  return { memory, uploadUrl };
}

/** The upload has finished: check the file arrived whole, then queue it for the couple (or post one from the desk). */
async function finish(m, thumb = '') {
  if (m.status !== 'uploading') return { memory: m };
  const st = await files.stat(m.path);
  if (!st || !st.size) return { error: 'The file didn’t arrive. Please try again.' };
  if (st.size > MAX[m.kind] || Math.abs(st.size - m.size) > 1024) {
    await files.remove(m.path);
    return { error: 'The file didn’t arrive whole. Please try again.' };
  }
  const g = await files.grant(m);
  const next = { ...m, size: st.size, thumb: thumb || m.thumb, token: g.token, url: g.url, status: m.trusted ? 'approved' : 'pending' };
  if (m.trusted) next.reviewedAt = now();
  return { memory: await save(next) };
}

/** Approve, hide or move back to waiting. Hiding replaces the file's link, so copies of the old one stop working. */
async function setStatus(id, status) {
  if (!STATUSES.includes(status)) throw new Error('Unknown status');
  const m = await byId(id);
  if (!m || m.status === 'uploading') return null;
  let next = { ...m, status, reviewedAt: now() };
  if (status === 'hidden') {
    await files.revoke(m);
    next = { ...next, token: '', url: '' };
  } else if (!m.token) {
    const g = await files.grant(m);
    next = { ...next, token: g.token, url: g.url };
  }
  return save(next);
}

async function remove(id) {
  const m = await byId(id);
  if (!m) return false;
  await files.remove(m.path);
  return store.removeBudgetItem(m.id, COL);
}

/** Uploads started but never finished after a day are cleared away (called from the desk). */
async function sweep(olderThanMs = 864e5) {
  const stale = (await all()).filter((m) => m.status === 'uploading' && Date.now() - new Date(m.createdAt).getTime() > olderThanMs);
  for (const m of stale) await remove(m.id);
  return stale.length;
}

module.exports = { STATUSES, TYPES, MAX, files, clean, all, byId, approved, forDesk, start, finish, setStatus, remove, sweep };
