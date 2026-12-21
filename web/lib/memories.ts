// Sharing photos and videos from the day: the server opens an upload, the browser sends the file straight
// to storage with progress, then tells the server it's done along with a small preview image it drew itself.
import { api } from './api';

export const ACCEPT = 'image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm';
const BY_EXT: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
};
/** The file's type, from the name when the browser doesn't say (some phones leave it blank for videos). */
export function typeOf(f: File) {
  if (f.type && ACCEPT.split(',').includes(f.type)) return f.type;
  return BY_EXT[f.name.split('.').pop()?.toLowerCase() || ''] || f.type || '';
}
export const isVideo = (f: File) => typeOf(f).startsWith('video/');

const THUMB = 720;
function draw(src: CanvasImageSource, w: number, h: number) {
  const s = Math.min(1, THUMB / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * s));
  c.height = Math.max(1, Math.round(h * s));
  c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.8);
}

/** A small JPEG preview (and the full size) of a photo, or a frame from early in a video. Empty if the browser can't. */
export async function preview(f: File): Promise<{ thumb: string; width: number; height: number }> {
  const none = { thumb: '', width: 0, height: 0 };
  try {
    if (!isVideo(f)) {
      const b = await createImageBitmap(f, { imageOrientation: 'from-image' });
      const r = { thumb: draw(b, b.width, b.height), width: b.width, height: b.height };
      b.close();
      return r;
    }
    const url = URL.createObjectURL(f);
    try {
      const v = document.createElement('video');
      v.muted = true;
      v.playsInline = true;
      v.preload = 'auto';
      v.src = url;
      await new Promise<void>((ok, fail) => {
        const t = setTimeout(() => fail(new Error('timeout')), 10_000);
        v.onloadedmetadata = () => {
          v.currentTime = Math.min(1, (v.duration || 0) / 3);
        };
        v.onseeked = () => {
          clearTimeout(t);
          ok();
        };
        v.onerror = () => {
          clearTimeout(t);
          fail(new Error('unreadable'));
        };
      });
      return { thumb: draw(v, v.videoWidth, v.videoHeight), width: v.videoWidth, height: v.videoHeight };
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return none;
  }
}

function put(url: string, f: File, type: string, onProgress: (p: number) => void) {
  return new Promise<void>((ok, fail) => {
    const x = new XMLHttpRequest();
    x.open('PUT', url);
    x.setRequestHeader('Content-Type', type);
    x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    x.onload = () => (x.status >= 200 && x.status < 300 ? ok() : fail(new Error('The upload stopped. Please try again.')));
    x.onerror = () => fail(new Error('The connection dropped. Please try again.'));
    x.send(f);
  });
}

/** Shares one file. Resolves with its status: 'pending' (waiting for the couple) or 'approved' (the couple's own). */
export async function share(f: File, who: { name: string; caption?: string; website?: string }, onProgress: (p: number) => void) {
  const type = typeOf(f);
  const p = await preview(f);
  const s = await api<{ id: string; key: string; uploadUrl: string }>('/api/memories', {
    body: { ...who, type, size: f.size, width: p.width, height: p.height },
  });
  await put(s.uploadUrl, f, type, onProgress);
  const r = await api<{ status: 'pending' | 'approved' }>(`/api/memories/${encodeURIComponent(s.id)}/done`, { body: { key: s.key, thumb: p.thumb } });
  return r.status;
}

export const fileSize = (n: number) =>
  n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(n >= 100 * 1024 * 1024 ? 0 : 1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
