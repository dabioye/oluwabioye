// Where guests' photos and videos from the day are kept.
//  - On Firebase: a Cloud Storage bucket. The browser uploads straight to it through a resumable upload
//    session the server opens (so big videos never pass through the function), and each file is read
//    through a Firebase download token. The token is the only way in: it is kept on the server, only
//    handed out on the website once the couple approve the file, and replaced when they hide it.
//  - Locally (STORE=json, tests): a folder next to the JSON data, uploaded and read through the API.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const token = () => crypto.randomUUID();

function local() {
  const DIR = path.join(process.env.DATA_DIR || path.join(__dirname, '..', '..', 'data'), 'memories');
  const file = (p) => path.join(DIR, path.basename(p));
  return {
    kind: 'local',
    /** Where the browser sends the file: a PUT of the raw bytes. */
    async startUpload(m) {
      return `/api/memories/${encodeURIComponent(m.id)}/upload?k=${encodeURIComponent(m.key)}`;
    },
    /** Saves an upload sent to the local stand-in. */
    async write(p, stream) {
      fs.mkdirSync(DIR, { recursive: true });
      await new Promise((resolve, reject) => {
        const out = fs.createWriteStream(file(p));
        stream.pipe(out).on('finish', resolve).on('error', reject);
        stream.on('error', reject);
      });
    },
    /** { size } of an uploaded file, or null when nothing arrived. */
    async stat(p) {
      try {
        return { size: fs.statSync(file(p)).size };
      } catch {
        return null;
      }
    },
    /** A new read token for the file, and the URL it opens. */
    async grant(m) {
      const t = token();
      return { token: t, url: `/api/memories/${encodeURIComponent(m.id)}/file?t=${t}` };
    },
    async revoke() {},
    async remove(p) {
      fs.rmSync(file(p), { force: true });
    },
    localPath: file,
  };
}

function cloud() {
  const { initializeApp, getApps } = require('firebase-admin/app');
  const { getStorage } = require('firebase-admin/storage');
  if (!getApps().length) initializeApp();
  // The project's default Firebase Storage bucket, unless MEMORIES_BUCKET names another.
  const fb = JSON.parse(process.env.FIREBASE_CONFIG || '{}');
  const project = process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT || fb.projectId;
  const name = process.env.MEMORIES_BUCKET || fb.storageBucket || `${project}.firebasestorage.app`;
  const bucket = () => getStorage().bucket(name);
  return {
    kind: 'cloud',
    bucket: name,
    async startUpload(m, origin) {
      const [uri] = await bucket()
        .file(m.path)
        .createResumableUpload({ origin, metadata: { contentType: m.type, cacheControl: 'public, max-age=31536000, immutable' } });
      return uri;
    },
    async stat(p) {
      const [meta] = await bucket()
        .file(p)
        .getMetadata()
        .catch((e) => (e.code === 404 ? [null] : Promise.reject(e)));
      return meta ? { size: Number(meta.size) } : null;
    },
    async grant(m) {
      const t = token();
      await bucket().file(m.path).setMetadata({ metadata: { firebaseStorageDownloadTokens: t } });
      return { token: t, url: `https://firebasestorage.googleapis.com/v0/b/${name}/o/${encodeURIComponent(m.path)}?alt=media&token=${t}` };
    },
    /** Old links stop working: the file gets a fresh token nobody has. */
    async revoke(m) {
      await bucket()
        .file(m.path)
        .setMetadata({ metadata: { firebaseStorageDownloadTokens: token() } })
        .catch((e) => (e.code === 404 ? null : Promise.reject(e)));
    },
    async remove(p) {
      await bucket().file(p).delete({ ignoreNotFound: true });
    },
  };
}

const useCloud = process.env.STORE === 'firestore' ? !!process.env.MEMORIES_BUCKET : !!process.env.K_SERVICE && process.env.STORE !== 'json';
module.exports = useCloud ? cloud() : local();
