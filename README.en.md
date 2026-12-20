# Comic Reader

> 中文说明：[README.md](README.md)

A self-hosted reading server for comics, manga and novels. One container, readable from any browser, phone or tablet.

- Local library: scans PDF / CBZ / CBR / EPUB, generates covers, tracks reading progress
- Encrypted PDFs: automatic decryption, password set in the admin panel or via environment
- EPUB reader: TOC, typography, annotations & highlights, AI chapter summaries (see [ANNOTATIONS.en.md](ANNOTATIONS.en.md))
- Multi-user: accounts, shelves, favourites, continue reading, rankings
- Pluggable online sources: search / online reading / download to library, off by default (see [ONLINE_SOURCES.en.md](ONLINE_SOURCES.en.md))
- Optional AstrBot integration
- Android client: Flutter companion app (see [client/README.md](client/README.md)) sharing the API and Wenku8 motion system

## Quick start

Images are published to GHCR for linux/amd64 and linux/arm64, built automatically by GitHub Actions on pushes to `main` and `v*` tags:

```bash
docker run -d --name comic-reader \
  -p 3000:3000 \
  -e TZ=Asia/Shanghai \
  -v /path/to/comics:/comics \
  -v comic-data:/app/data \
  ghcr.io/youjin-a-lihua/comic-reader:latest
```

Or with docker compose:

```bash
git clone https://github.com/youjin-a-lihua/comic-reader.git
cd comic-reader
mkdir comics
docker compose up -d      # add --build to test local changes
```

Open `http://<server-ip>:3000`. The first sign-in bootstraps the administrator account (there is no public self-registration; additional users are created in the admin panel). Use an HTTPS reverse proxy outside trusted LANs; changing a password revokes all active tokens across devices (logout clears the current device session).

## Configuration

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | Listen port |
| `COMICS_DIR` | `/comics` | Root of the local comics library (mounted volume) |
| `DATA_DIR` | `/app/data` | Runtime data directory (persist with a volume) |
| `JWT_SECRET` | empty | Leave empty to auto-generate on first start and store in `DATA_DIR/.jwt-secret`; or set a ≥32-char string |
| `ONLINE_SOURCE` | empty (off) | Online sources to enable. Empty disables all of them. One name (`jm`), a comma-separated list of custom sources, or `all` for everything in `lib/sources/sources.json` |
| `NOVEL_DIR` | empty | Absolute path to a novels directory; omit to hide the "Novels" library |
| `DECRYPT_PASSWORD` | empty | Password for encrypted PDFs. Can also be set in the admin panel (stored in `DATA_DIR/settings.json`, takes precedence). Never sent back to the browser; masked as `***` in the audit log |

## File permissions

The container runs as uid/gid 1000 and needs read access to the comics directory and write access to the data directory:

```bash
sudo chown -R 1000:1000 ./data        # data directory (skip if using a named volume)
sudo chmod -R a+rX /path/to/comics    # comics directory
```

You can also change the runtime identity with `user: "uid:gid"` (compose) or `docker run --user`.
Typical symptoms of wrong permissions: `EACCES` during cover generation, progress not saved, `Permission denied` in logs.

## Health check

The image ships a `HEALTHCHECK` probing `GET /healthz` (unauthenticated, no disk access):

```bash
curl -s http://127.0.0.1:3000/healthz
# {"ok":true,"version":"1.7.3","uptime":12,"scanReady":true,"online":false}
```

## Upgrading & backup

```bash
docker compose pull && docker compose up -d
```

All data lives in `DATA_DIR` (the `comic-data` volume) and is backward compatible. Back it up before upgrading:

```bash
docker run --rm -v comic-data:/d -v $PWD:/b alpine tar czf /b/data.tgz -C /d .
```

## Pluggable online sources

`jm` ships as an example source and is **off by default**: without `ONLINE_SOURCE` the online module is disabled entirely and the app is purely local.

When enabled, the front end offers a source switcher and aggregates search across all enabled sources. Images are proxied and restored server-side (de-obfuscation, referer handling) with SSRF protection and caching.

Adding a source takes two steps: implement the unified interface in a file under `lib/sources/`, then add an entry to `lib/sources/sources.json`. See [ONLINE_SOURCES.en.md](ONLINE_SOURCES.en.md) for the interface and a walkthrough.

## Layout

```
server.js              Express entry point
lib/
  sources/              Online sources: jm.js example, sources.json manifest, index.js registry
  online-image.js       Image proxy (SSRF guard, fetch, cache, decode dispatch)
  scanner / cbz / epub / decrypt / thumbnail ...
  progress / auth / settings / jsonstore ...
public/                Front end (index.html / app.js / reader.js / vendor/pdfjs ...)
client/                Flutter Android client (see client/README.md)
```

## Development

```bash
npm install
npm start            # or npm run dev (hot reload); default http://localhost:3000
```

Requires Node.js ≥ 20 (`sharp` ships prebuilt binaries, no local compilation).

## Disclaimer

`jm` is included only as an example implementation of the pluggable source interface.

- Availability of online sources depends on third-party sites and may change or disappear at any time; this project does not guarantee or maintain reachability of any site.
- Follow the laws of your country or region and only access content you are entitled to access.
- Any copyright or compliance responsibility from using online sources lies with the user.
- Online features are off by default; without `ONLINE_SOURCE` the app makes no third-party requests.

## License

- **Server & Web frontend** (everything outside `client/`, including the Docker image): **MIT License** — see root [LICENSE](LICENSE).
- **Flutter Android client (`client/`)**: incorporates UI and motion primitives adapted from [Wenku8_Flutter](https://github.com/mikufoxxx/Wenku8_Flutter) under the **GNU General Public License (GPL-2.0 / GPL-3.0)** — see [client/LICENSE](client/LICENSE), [client/GPL-3.0.txt](client/GPL-3.0.txt), and [client/NOTICE](client/NOTICE).

## Changelog

### 1.7.3 (2026-12-20)

Added

- **Self-Hosted In-App Android Updates**: Added `GET /api/client/latest` and `GET /api/client/download/:filename` (reading `DATA_DIR/apk/latest.json` with per-ABI selection, strict filename allowlisting, and auth); Android client supports silent check on launch, manual check in Profile, streaming download progress, SHA-256 verification, and native `FileProvider` package installer handoff, plus `scripts/publish-apk.sh`.
- **Web APK Download Link**: When an APK is published on the server, the Web Profile page displays a direct download button for the latest Android release.

### 1.7.2 (2026-12-20)

Rebuilt & Fixed

- **Android Reader Web-Parity Rebuild**: Replaced `pdfx` with a native Android `PdfRenderer` single-threaded serial MethodChannel (immediate `page.close()` after each render, eliminating page 2+ `PdfRendererException`); both PDF and CBZ/CBR now default to continuous **vertical scroll** (matching Web) with 1-tap single-page toggle, immersive tap-to-toggle translucent HUD, and pinch zoom.
- **Ephemeral Single-Book Temp Buffer**: Replaced unbounded `cache/pdf/` hoarding with a single-book `reader_tmp/` buffer that auto-purges previous books on switch, sweeps legacy `pdf/` cache, supports `CancelToken` abort + atomic `.part` rename, and uses a subtle Web-style loading bar.
- **Android Motion & UX Polish**: Switched `ArchivePaperRoute` to an in-place paper settle (preserving swipe-back edge gesture) so it no longer fights `PaperCoverFlight`; adopted retained-tab `Stack` in `ArchiveHomePage` (preserving scroll/page state with zero shelf replay); fixed progress tracker retry on network failure, 2.0x text-scale overflow, EPUB volume disablement, search clear debounce cancel, and full cache clearing on logout/401.
- **Web & CI Fixes**: Fixed YAML syntax in `.github/workflows/docker.yml` so GHCR multi-tag + `:latest` publishing succeeds; added root MIT [LICENSE](LICENSE) and `client/GPL-3.0.txt`; fixed deep-scroll tab blank flash and EPUB close browser-Back history trap.

### 1.7.1 (2026-12-20)

Fixed & Hardened

- **Packaging & CI**: Anchored `/data` in `.gitignore` so `client/lib/data/` is tracked; fixed `.github/workflows/docker.yml` multi-tag manifest merge (restoring `:latest`, `:1.7`, and `:sha-*` publishing with full digest verification); excluded local audit docs in `.dockerignore`.
- **Flutter Client Core & UI**: Fixed `PdfPageAlreadyClosedException` on PDF scroll-back/retry; refactored progress tracking with a serialized `_dirty` queue, pre-pop flush, and lifecycle pause; kept home tab `Stack` mounted to stop double shelf entrance replay and ranking reset; switched default sort to ingest `mtime`; fixed CBZ retry/401, `LegacyCover` cache eviction/`coverV` invalidation, per-server PDF cache, isolate JSON parsing, large-font overflow, honest Online/EPUB states, and `allowBackup=false`.
- **Web & Server**: Deferred off-tab grid cleanup until peer transitions settle (skipping overlap on deep scroll) to eliminate blank flashes; fixed `_wireCoverArrival` hiding failed 404 covers; cleaned up `epubState` on browser Back; added `type` filtering to `GET /api/search`; preserved existing `totalPages` when saving `totalPages: 0`.
- **Compliance & Hygiene**: Added `client/LICENSE` (GPL-2.0) and `client/NOTICE`; replaced copyrighted textbook files in `testdata/` with lightweight synthetic PDF/EPUB samples.

### 1.7.0 (2026-12-14)

Added

- **Dual Web UI Themes & Wenku8 Motion**: Wenku8 Archive theme and Apple Liquid Glass theme with 6 Monet palettes, 3D wave bookshelf, diagonal plane tab transitions, 3-stage GPU cover flight into book details, floating `GlassDock`, and interactive swipe-back.
- **Library Enhancements**: Server-side series grouping, shelf sources (`newest` / `recommendations` / `reading` / `bookmarks`), duplicate detection panel (`duplicates.html`), catalog pagination & jump-to-page, and ranking mode sync.
- **Flutter Android Client (`client/`)**: Native PDF/CBZ readers, 3D wave bookshelf, Wenku8 motion parity, rankings, search, and Monet Light/Dark themes.

Security & Fixed

- **Audit Hardening**: Strict image proxy content-type allowlist, HTML attribute XSS escaping, ZIP/Sharp input bounds, atomic PDF decryption writes, exponential backoff for JSON stores, and unified API error handling.
- **Reader Fixes**: Fixed scroll-mode progress sync stalling, guarded scroll mode for non-PDF files, and resolved EPUB keyboard shortcut conflicts inside focused inputs.
- **Mobile Polish**: Improved responsive 2-column grid layout and touch physics for mobile browsers.

### 1.6.0 (2026-10-25)

Security

- The session now lives in an **HttpOnly cookie** (`SameSite=Strict`): the token is no longer kept in localStorage nor appended to image URLs, so injected scripts cannot read it and it no longer leaks into browser history or proxy logs. The API still accepts `Authorization: Bearer` for scripts.
- **CSRF protection**: every non-GET request must send `X-Requested-With`.
- **Token revocation**: user records carry a `tokenVersion`; changing or resetting a password, changing a role or deleting an account invalidates every previously issued token (previously a 30-day token survived a password change).
- Added security headers: `Content-Security-Policy`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`.
- EPUB chapter responses get their own strict CSP (`script-src 'none'`), so opening a chapter URL directly cannot execute script; out-of-range chapter indexes return 404.
- The audit log keeps 5 rotating generations instead of 1 (each rotation used to overwrite the previous file).
- `uncaughtException` now flushes data and exits, letting the restart policy rebuild instead of serving from an unknown state.
- A startup check warns when another instance shares the same `DATA_DIR` (two writers overwrite each other's JSON).

Fixed

- The login page's session pre-check and login request now send the CSRF header, fixing the redirect after sign-in.
- App startup asks the server whether the session is valid instead of trusting a local flag (which caused a redirect loop with the login page).
- Removed `Bearer null` from pdf.js requests (it overrode the valid cookie and returned 401).
- Search, online search, profile and page switching use request sequence numbers so stale responses no longer overwrite newer results.
- Tapping a page-turn zone no longer also toggles the reader bars.

### 1.5.1 (2026-10-25)

Security

- The AstrBot SSRF guard had its private-network checks inverted: 192.168.x, 127.0.0.1, ::1 and Docker ranges were all allowed. It now reuses the image proxy's "resolve DNS, then check every address" implementation and covers decimal IPs and IPv4-mapped forms.
- AstrBot config / command / session / attachment endpoints are admin-only (the config is global, so any logged-in user could previously overwrite it).
- Login rate limiting no longer trusts the client-supplied X-Forwarded-For header (set TRUST_PROXY=1 to opt in).
- A corrupt or unreadable users.json now refuses login instead of handing administrator rights to the first caller.
- Usernames are restricted to letters, digits and ._-@ (1-64 chars), including first-run bootstrap.
- Annotations can only be modified or deleted by their author.
- Error logs no longer print full URLs containing the JWT; the startup log no longer prints a JWT prefix.
- Online source search order, album id and episode id are URL-encoded before being appended.
- Image proxy: connections are pinned to the address that passed the check (DNS rebinding); the cache gained a byte cap and a TTL.

Fixed

- CBR pages were read as UTF-8 text, corrupting every binary image; extraction now returns a Buffer.
- "Load more" in the online tab appends instead of replacing page 1.
- Reclaimed grid sections are rebuilt when scrolling back up instead of leaving permanent gaps.
- Imported online downloads appear in the library immediately instead of up to 10 minutes later.
- The download history cap now applies (update() ignored the return value).
- Admin user-list usernames are attribute-escaped.

### 1.5.0 (2026-10-23)

Added

- Adjacent-page preloading: CBZ/CBR prefetch the next two images, PDF pre-renders the next page; invalidated on zoom or rotation
- `GET /healthz` endpoint plus a Docker `HEALTHCHECK` in the image
- GitHub Actions builds amd64 / arm64 images and publishes them to GHCR
- docker-compose gained `TZ`, `DECRYPT_PASSWORD`, and a reference to the published image

Fixed

- Some EPUBs opened with an empty table of contents: OPF manifest parsing no longer depends on attribute order
- The auto-decrypt watchdog kept running with the switch off; it now honours the setting and only processes new or changed files
- Deleting a comic left its fallback cover behind, accumulating orphan files over time
- PDF range requests did not release the file handle on client disconnect
- Opening another book right after returning to the shelf could be hidden by the previous teardown

Changed

- Docker base image moved to node:22-alpine, shrinking the image from ~1.3GB to ~305MB
- The image ships bsdtar; CBR falls back to it when unrar is missing (CBR was unreadable in containers before)
- Dependencies install with `npm ci` for reproducible builds
- Library cover lookup, scan de-duplication and ETag changes: clients no longer re-download the whole catalogue when nothing changed

### 1.4.7 (2026-10-01)

- Progress and bookmarks survive when a file is deleted or renamed outside the app; shown as "file is gone"
- Admin panel gained an orphan-records view; deletes can preview their impact

### 1.4.6 (2026-10-01)

- Fixed empty shelf pages for non-ASCII usernames (usernames are hashed before entering the ETag)

### 1.4.5 (2026-09-30)

- UI icons replaced with inline SVG (100 spots), no new files or dependencies

### 1.4.4 (2026-09-30)

- Removed redundant content from the README and code comments

### 1.4.3 (2026-09-29)

- Settings API no longer returns plaintext passwords; masked in the audit log; "clear password" added

### 1.4.2 (2026-09-29)

- Removed the built-in default decryption password

### 1.4.1 (2026-09-29)

- Trimmed code comments; added English docs

### 1.4.0 (2026-09-24)

- EPUB annotations / highlights (four colours), stored per book and synced across devices
- AI chapter summaries
- Fixed: tap zones blocking text selection, untagged comics invisible, novel-library PDF typing, EPUB TOC prefixes

### 1.3.0 (2026-09-21)

- Admin audit log; online download list and download history
- Encrypted-PDF detection now reads only the file tail instead of whole files
- Fixed CBZ/CBR paging, cover mix-ups, settings persistence; hardened the image proxy against SSRF
