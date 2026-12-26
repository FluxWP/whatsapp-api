# Changelog

## 0.2.1 - 2026-12-26

### Fixed

- `POST /chat/whatsappNumbers/{instance}` returns `lid` again. Baileys 7 dropped it from the number check, so the field was always empty. Flux Chat compares it with a hidden chat's identity to match the number the person gave. A `…@lid` entry in `numbers` returns the phone number when this account already knows it.

## 0.2.0 - 2026-12-03

### Added

- `POST /chat/updateDisappearing/{instance}` with `{ "number", "expiration" }` turns disappearing messages on or off for a whole chat (both sides). `expiration` is in seconds: 86400 (24 hours), 604800 (7 days), 7776000 (90 days) or 0 (off). Evolution API has no such endpoint for one-to-one chats; Flux Chat uses it for staff chats.

## 0.1.3 - 2026-11-28

### Security

- Link previews no longer fetch unchecked addresses. Baileys built the preview of the first link in an outgoing text with `link-preview-js`, which fetched the page and its `og:image` without any address check, so a link in a message (an AI reply, or any API caller) could make the server request its own network and send the page title back into the chat. Previews are now built by the server itself through the same guard as media and webhooks: http/https only, private, loopback, link-local and cloud-metadata addresses refused after DNS resolution and on every redirect, connection pinned to the resolved address. `FLXW_ALLOW_PRIVATE_URLS` does not apply to previews.
- `link-preview-js` (GHSA-4gp8-rjrq-ch6q, GHSA-cpjf-6666-r8fx) is no longer installed.
- Preview pages are read up to 1 MB and images up to 5 MB, with a 3 second timeout. A link without a title, or one that cannot be fetched, is sent without a preview as before.

## 0.1.2 - 2026-11-10

### Performance

- `POST /chat/findChats` loads contact names with the chat list: one MySQL query, or one directory pass on the file store. The JSON fields and chat order are unchanged.
- Stored messages are deleted at startup and every 6 hours. The default window is 45 days (`FLXW_MSG_KEEP_DAYS`, or `msgKeepDays` in config.json; 1–3650). The file store rewrites its log so expired rows and duplicate appends are dropped. Session keys and contacts are kept.

## 0.1.1 - 2026-11-10

### Security

- First-run admin setup requires a one-time token. The server prints a generated token in the log, or the operator sets `FLXW_SETUP_TOKEN`. The API key alone cannot claim the panel.
- `trust proxy` is off unless `FLXW_TRUST_PROXY` is an explicit hop count or proxy list. The value `true` is ignored so `X-Forwarded-For` cannot bypass the login limit.
- The public base URL comes only from `FLXW_PUBLIC_URL` or the settings API. Request `Host` and `X-Forwarded-*` headers are not stored.
- JSON bodies are limited to 1 MB before authentication. `sendMedia` and `sendWhatsAppAudio` accept up to 80 MB only after a valid API key.
- Caller-supplied media and webhook URLs are rejected when they point at private, loopback, link-local, or cloud-metadata addresses, including after DNS resolution and on redirects. The configured public base URL is not part of that check.
- `GET /health` returns only `{ "ok": true }` to unauthenticated callers.

## 0.1.0

- İlk sürüm: Evolution API v2 uyumlu uçlar (Flux Chat'nin kullandıkları), Baileys 7.0.0-rc14.
- Depolama MySQL ya da dosya; oturum anahtarları, mesajlar (45 gün), kişiler.
- Webhook Evolution biçiminde, sıralı, 3 deneme; medya base64 ile.
- Yönetim paneli /admin (TR/EN, koyu mod): parola, instance ekle/sil, QR ya da telefon koduyla eşleştir, webhook, token, API key, veritabanı, kayıtlar.
- Hostinger için uyanık tutma (dakikada bir /health), 440 (oturum başka yerde açıldı) için uzun bekleme.
- Sesli mesaj: ffmpeg-static varsa ogg/opus'a çevirir.
- WordPress'ten yönetim: Evolution v2 biçiminde instance/create (QR'lı), fetchInstances, connect?number (eşleştirme kodu), logout, delete, restart; yalnız flx-wpapi'de /flxw/server (dış adres, uyanık tutma, MySQL) ve /flxw/logs. docs/WORDPRESS.md.
- Kurulum ortam değişkenleri: FLXW_API_KEY, FLXW_DB_*, FLXW_DATA_DIR, FLXW_PUBLIC_URL, FLXW_PANEL=off. Dış adres ilk istekten öğrenilir.
