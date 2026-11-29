import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

// Bağlantı önizlemesi: sayfa ve görsel yalnız korumalı yoldan çekilir, özel ağa hiçbir bayrakla gitmez.
process.env.FLXW_ALLOW_PRIVATE_URLS = '1'; // webhook için açık olsa bile önizleme özel ağa gitmemeli
const { parsePreview, safeUrlInfo } = await import('../src/link-preview.js');
const { safeRequest } = await import('../src/url-guard.js');

let server, local, hits = 0;
before(async () => {
  server = http.createServer((req, res) => {
    hits += 1;
    res.setHeader('Content-Type', 'text/html');
    res.end('<title>internal admin</title>');
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  local = `http://127.0.0.1:${server.address().port}/`;
});
after(() => server.close());

const page = (html, extra = {}) => ({ ok: true, status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, body: Buffer.from(html), url: 'https://example.org/a/b', ...extra });

test('parsePreview: Open Graph, varlık çözme, göreli görsel', () => {
  const p = parsePreview(
    `<html><head><title>Yedek &amp; başlık</title>
     <meta property="og:title" content="Kampanya &quot;2026&quot; &#8211; duyuru">
     <meta name='description' content='  Kısa   açıklama&#x21; '>
     <meta property=og:image content=/img/kapak.jpg></head></html>`,
    'https://example.org/a/b',
  );
  assert.equal(p.title, 'Kampanya "2026" – duyuru');
  assert.equal(p.description, 'Kısa açıklama!');
  assert.equal(p.image, 'https://example.org/img/kapak.jpg');
});

test('parsePreview: og yoksa <title>, http dışı görsel atılır', () => {
  const p = parsePreview('<title> Sade   sayfa </title><meta property="og:image" content="javascript:alert(1)">', 'https://example.org/');
  assert.equal(p.title, 'Sade sayfa');
  assert.equal(p.image, '');
  assert.equal(parsePreview('<p>başlıksız</p>', 'https://example.org/').title, '');
});

test('safeUrlInfo: başlık, açıklama, küçük resim; iki istek de allowPrivate:false ile gider', async () => {
  const calls = [];
  const request = async (url, o) => {
    calls.push({ url, o });
    if (url === 'https://example.org/img/kapak.jpg') return { ok: true, status: 200, headers: { 'content-type': 'image/jpeg' }, body: Buffer.from('JPEG'), url };
    return page('<meta property="og:title" content="Başlık"><meta property="og:description" content="Açıklama"><meta property="og:image" content="/img/kapak.jpg">');
  };
  const info = await safeUrlInfo('example.org/a/b', { request, thumb: async (buf, w) => ({ buffer: Buffer.from(`thumb:${buf}:${w}`) }) });
  assert.equal(info.title, 'Başlık');
  assert.equal(info.description, 'Açıklama');
  assert.equal(info['matched-text'], 'example.org/a/b');
  assert.equal(info['canonical-url'], 'https://example.org/a/b');
  assert.equal(String(info.jpegThumbnail), 'thumb:JPEG:192');
  assert.deepEqual(calls.map((c) => c.url), ['https://example.org/a/b', 'https://example.org/img/kapak.jpg']);
  assert.ok(calls.every((c) => c.o.allowPrivate === false && c.o.method === 'GET' && c.o.timeoutMs <= 3000));
  assert.equal(calls[0].o.truncate, true);
});

test('safeUrlInfo: HTML olmayan yanıt ya da başlıksız sayfa önizleme vermez', async () => {
  assert.equal(await safeUrlInfo('https://example.org/x.pdf', { request: async () => page('%PDF', { headers: { 'content-type': 'application/pdf' } }) }), undefined);
  assert.equal(await safeUrlInfo('https://example.org/', { request: async () => page('<p>yok</p>') }), undefined);
  assert.equal(await safeUrlInfo('https://example.org/', { request: async () => { throw new Error('ağ'); } }), undefined);
});

test('safeUrlInfo: yerel adres (FLXW_ALLOW_PRIVATE_URLS=1 olsa bile) çekilmez', async () => {
  const before = hits;
  assert.equal(await safeUrlInfo(local), undefined);
  assert.equal(await safeUrlInfo('http://localhost:' + server.address().port + '/'), undefined);
  assert.equal(await safeUrlInfo('http://169.254.169.254/latest/meta-data/'), undefined);
  assert.equal(await safeUrlInfo('http://[::1]:' + server.address().port + '/'), undefined);
  assert.equal(hits, before, 'yerel sunucuya istek gitmedi');
  // Aynı adres korumasız istekle erişilebilir: testi geçersiz kılan bir ağ engeli yok.
  const r = await safeRequest(local, { allowPrivate: true });
  assert.equal(r.status, 200);
  assert.equal(hits, before + 1);
});

test('safeUrlInfo: sayfa dışarıda, og:image iç ağda: görsel çekilmez, önizleme görselsiz çıkar', async () => {
  const before = hits;
  const request = async (url, o) => (url.startsWith('https://example.org') ? page(`<title>Dış sayfa</title><meta property="og:image" content="${local}gizli.png">`) : safeRequest(url, o));
  const info = await safeUrlInfo('https://example.org/a/b', { request });
  assert.equal(info.title, 'Dış sayfa');
  assert.equal(info.jpegThumbnail, undefined);
  assert.equal(hits, before, 'iç ağdaki görsele istek gitmedi');
});

test('safeRequest truncate: sınırı aşan gövde kesilir, hata vermez', async () => {
  const big = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end('<title>baş</title>' + 'x'.repeat(200000));
  });
  await new Promise((ok) => big.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${big.address().port}/`;
  const r = await safeRequest(url, { allowPrivate: true, maxBytes: 1000, truncate: true });
  assert.equal(r.body.length, 1000);
  assert.ok(r.body.toString().startsWith('<title>baş</title>'));
  await assert.rejects(safeRequest(url, { allowPrivate: true, maxBytes: 1000 }), /too large/i);
  big.close();
});
