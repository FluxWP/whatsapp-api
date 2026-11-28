import { extractImageThumb, prepareWAMessageMedia } from 'baileys';
import { safeRequest } from './url-guard.js';

/*
 * Bağlantı önizlemesi, SSRF korumalı.
 *
 * Baileys giden metindeki ilk adresi kendi önizleyicisiyle (link-preview-js) indirir: adres denetlenmez,
 * sayfanın gösterdiği og:image de denetimsiz çekilir. Metin AI yanıtından ya da API çağıranından geldiği için
 * bu, sunucunun iç ağına istek attırmanın yoluydu (başlık ve açıklama sohbete geri döner).
 *
 * Burada sayfa ve görsel url-guard üzerinden çekilir: yalnız http/https, DNS çözümünden sonra ve her
 * yönlendirmede özel/yerel/metadata adresleri reddedilir, bağlantı çözümlenen IP'ye kilitlenir.
 * FLXW_ALLOW_PRIVATE_URLS önizlemeyi etkilemez; önizleme hiçbir zaman özel ağa gitmez.
 */

const PAGE_BYTES = 1024 * 1024;
const IMAGE_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 3000;
const THUMB_WIDTH = 192;
const HEADERS = { 'User-Agent': 'WhatsApp/2.23.20.0', Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5' };

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decode(s, max) {
  const out = String(s || '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? m;
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return out.length > max ? out.slice(0, max) : out;
}

function attrs(tag) {
  const out = {};
  const re = /([a-z][a-z0-9:_-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
  let m;
  while ((m = re.exec(tag))) out[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  return out;
}

/** Sayfa HTML'inden başlık, açıklama ve görsel adresi (Open Graph, Twitter, <title>). */
export function parsePreview(html, baseUrl) {
  const head = String(html || '').slice(0, PAGE_BYTES);
  const meta = {};
  const re = /<meta\b[^>]*>/gi;
  let m;
  while ((m = re.exec(head))) {
    const a = attrs(m[0]);
    const key = String(a.property || a.name || '').toLowerCase();
    if (key && a.content && !(key in meta)) meta[key] = a.content;
  }
  const titleTag = /<title\b[^>]*>([^<]*)<\/title>/i.exec(head);
  const title = decode(meta['og:title'] || meta['twitter:title'] || (titleTag ? titleTag[1] : ''), 300);
  const description = decode(meta['og:description'] || meta.description || meta['twitter:description'] || '', 1000);
  let image = decode(meta['og:image:secure_url'] || meta['og:image'] || meta['twitter:image'] || '', 2000);
  if (image) {
    try {
      const u = new URL(image, baseUrl);
      image = u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : '';
    } catch {
      image = '';
    }
  }
  return { title, description, image };
}

/**
 * Baileys'in getUrlInfo yerine geçer. Önizleme çıkarılamazsa undefined döner, mesaj önizlemesiz gider.
 * @param {string} text Metindeki ilk adres (Baileys bulur).
 * @param {{ upload?: Function, request?: Function, thumb?: Function }} [deps] upload: yüksek çözünürlüklü küçük resim için WhatsApp yüklemesi.
 */
export async function safeUrlInfo(text, { upload, request = safeRequest, thumb = extractImageThumb } = {}) {
  try {
    const matched = String(text || '').trim();
    if (!matched) return undefined;
    const link = /^https?:\/\//i.test(matched) ? matched : 'https://' + matched;
    const get = (url, maxBytes, truncate) => request(url, { method: 'GET', headers: HEADERS, timeoutMs: TIMEOUT_MS, maxBytes, truncate, allowPrivate: false });
    const page = await get(link, PAGE_BYTES, true);
    if (!page.ok || !/html/i.test(String(page.headers?.['content-type'] || ''))) return undefined;
    const base = page.url || link;
    const p = parsePreview(page.body.toString('utf8'), base);
    if (!p.title) return undefined;
    const info = { 'canonical-url': base, 'matched-text': matched, title: p.title, description: p.description, originalThumbnailUrl: p.image || undefined };
    if (p.image) {
      try {
        const img = await get(p.image, IMAGE_BYTES, false);
        if (img.ok && img.body.length) {
          if (upload) {
            const { imageMessage } = await prepareWAMessageMedia({ image: img.body }, { upload, mediaTypeOverride: 'thumbnail-link' });
            info.jpegThumbnail = imageMessage?.jpegThumbnail ? Buffer.from(imageMessage.jpegThumbnail) : undefined;
            info.highQualityThumbnail = imageMessage || undefined;
          } else {
            info.jpegThumbnail = (await thumb(img.body, THUMB_WIDTH)).buffer;
          }
        }
      } catch {
        // Görsel alınamadıysa önizleme görselsiz gider.
      }
    }
    return info;
  } catch {
    return undefined;
  }
}
