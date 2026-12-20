# Comic Reader Android Client (Flutter)

Companion Android client for [Comic Reader](../README.md), sharing the same HTTP + Bearer/Cookie API, Wenku8 Archive design tokens, and interactive motion language.

## Features

- **Wenku8 Archive Motion & Layout**: 3D isometric wave bookshelf (`ArchiveFileCarousel`) with ripple-wave entrance, 3-stage GPU `PaperCoverFlight` into `BookDetailPage`, diagonal `ArchivePlaneTransition` across bottom tabs, and floating liquid `GlassDock`.
- **Theme & Palettes**: Warm milk-paper Light mode, Deep Ink Dark mode, and 6 Monet accent palettes (`sea`, `pine`, `iris`, `carmine`, `wheat`, `graphite`).
- **Readers & Discovery**: Native Android `PdfRenderer` vertical-scroll & single-page PDF reader with ephemeral single-book temp buffer (no permanent disk hoarding), CBZ/CBR vertical-scroll & single-page reader, reading progress sync, weekly/all-time rankings (`/api/ranking`), recommendations (`/api/recommendations`), live search, tag filters, sorting, bookmarks, and likes.
- **Self-Hosted In-App Updates**: Checks `/api/client/latest` on your own Comic Reader server, downloads the matching ABI APK with streaming progress + SHA-256 verification, and launches the Android system package installer via `FileProvider`.
- **Configurable Server URL**: Tap **「服务器地址」** on the login page to point the app to any self-hosted server (`http://<server-ip>:3000`, LAN, or HTTPS reverse proxy).
- **Web-Only Features**: EPUB reading and external online sources / download tasks are currently available in the Web UI only; the mobile client reads and syncs library items and reading progress from the server.

## Build & Test

Requires Flutter SDK (`3.x`, Dart `^3.14.0`) and Android SDK:

```bash
cd client
flutter pub get
flutter test
flutter build apk --debug     # or --release
```

## License

The Flutter client under `client/` is licensed under **GPL-2.0 / GPL-3.0** (see [LICENSE](LICENSE), [GPL-3.0.txt](GPL-3.0.txt), and [NOTICE](NOTICE)), adapted from [Wenku8_Flutter](https://github.com/mikufoxxx/Wenku8_Flutter).

## Acknowledgements

- UI architecture, 3D bookshelf, archive motion curves, and design primitives adapted from [Wenku8_Flutter](https://github.com/mikufoxxx/Wenku8_Flutter).
- Liquid glass dock shader package vendored under `client/third_party/` (`liquid_glass_easy`).
