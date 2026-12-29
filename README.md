# Pocket Print

Pocket Print is a web app that talks to the Xiaomi Mi Portable Photo Printer (ZINK, 2 × 3 in,
MIoT model `hannto.printer.basil`) over Bluetooth, from Chrome. It needs no Xiaomi Home app,
no Xiaomi account at use time, no backend and no modified firmware.

> [!IMPORTANT]
> Status: **phase 2, first print.** The app connects, reads the printer status, prepares a
> photo and sends a print job. The first print on a real printer worked on Debian (2026-12-29).

## Targets

| Platform | Browser | Status |
| --- | --- | --- |
| Android (Pixel 7a) | Chrome 138 or later | Main target, not yet tested on hardware |
| Debian (Framework 13 AMD) | Chrome or Chromium 117 or later | Second target. Status and print work (2026-12-29) |
| Firefox, Safari, iOS | - | Not supported: no Web Serial API |

## How it works

The printer uses Bluetooth Classic RFCOMM with the Serial Port Profile
(`00001101-0000-1000-8000-00805f9b34fb`). Chrome exposes paired RFCOMM services through the
[Web Serial API](https://developer.chrome.com/blog/serial-over-bluetooth/).
Each frame body is RC4-encrypted with the 12-byte miio token of the printer.

The protocol code is a port of [mizink](https://github.com/fliptheweb/mi-portable-photo-printer)
(MIT), pinned at commit `85335b639f3d818c3fe9a892e328864fc3d37250`. The upstream driver was
tested on `XMKDDYJ01HM` with firmware `XMKDDYJHT02`.

Status exchange confirmed on these printers:

| Label model | SKU | Bluetooth name | Firmware | Hardware | Status | Print |
| --- | --- | --- | --- | --- | --- | --- |
| `XMKDDYJHT01` | `TEJ4007CN` | `小米口袋打印机XXXX` | `1.1.4_0086` | `C.2` | Works | Works |

The `mixed_status` reply of this printer has no `time_left` field. Its `device_info` reply has
two more serial numbers, `sn_all` and `sn_alps`. The diagnostic log removes them.

The `battery` field is not a percentage. Bit 4 (16) is set while the charger is connected.
The low bits give a level: the printer sends 3 when Xiaomi Home shows 100 %. The page shows
the level and the raw value. The other levels are not observed yet.

### Print image

mizink sends a baseline JPEG of 1040 × 1560 px that Pillow writes with quality 90 and the
standard Huffman tables. The canvas encoder of Chrome writes optimised Huffman tables and an
ICC profile, so the app has its own encoder (`src/image/jpeg.ts`, no dependency). Its header
segments are identical, byte for byte, to the Pillow output. Chrome decodes the photo,
applies the EXIF orientation, and draws it on the 1040 × 1560 page in a canvas.

```
src/
  protocol/     frame codec, RC4, token format
  transport/    Web Serial transport: read loop, writes, locks, close
  printer/      JSON-RPC session, commands, keep-alive, print cycle
  image/        layout, canvas rendering, baseline JPEG encoder
  storage/      token storage (memory, or local storage on request)
  diagnostics/  in-page log with redaction
  ui/           mobile-first page
tests/          unit tests, mizink and Pillow references, fake printer
tools/          reference generators (Python)
```

## Build and test

Requirements: Node.js 24 and npm.

```sh
npm ci
npm test            # unit tests, no hardware
npm run build       # type check and production build in dist/
npm run preview     # serve dist/ on http://127.0.0.1:4173
```

`npm run dev` starts the development server on `http://127.0.0.1:5173`. The production build
adds the Content Security Policy. The development server does not, because it needs a WebSocket.

### Parity vectors

`tests/fixtures/mizink-vectors.json` contains frames and keystreams that the upstream Python code
produced with a synthetic token. To make them again:

```sh
git clone https://github.com/fliptheweb/mi-portable-photo-printer /tmp/mizink
git -C /tmp/mizink checkout 85335b639f3d818c3fe9a892e328864fc3d37250
python3 -I tools/gen_fixtures.py /tmp/mizink > tests/fixtures/mizink-vectors.json
```

`tests/fixtures/pillow-jpeg-header.json` contains the JPEG header segments that Pillow writes
with the mizink options. To make it again, install Pillow (`apt install python3-pil`), then run:

```sh
python3 -I tools/gen_jpeg_reference.py > tests/fixtures/pillow-jpeg-header.json
```

## Serve the app to a phone

Web Serial needs a secure context: HTTPS, or `localhost`.

- **GitHub Pages.** The CI workflow deploys `dist/` from `main`. In the repository settings, set
  *Pages → Source* to *GitHub Actions*.
- **USB, no hosting.** Run `npm run preview` on the computer. Connect the phone with USB and
  enable USB debugging. Run `adb reverse tcp:4173 tcp:4173` on the computer. Open
  `http://localhost:4173` in Chrome on the phone.
- **Container.** The `Dockerfile` builds the page and embeds it in a static Go server
  (`server/`). The final image is distroless, runs as a non-root user, and is about 10 MB
  (4 MB compressed). It has no shell.

  ```sh
  docker run --rm --read-only --cap-drop ALL -p 127.0.0.1:8080:8080 ghcr.io/nastaliss/local-photo-prints:latest
  ```

  The server sends the Content-Security-Policy of the build as an HTTP header, and adds
  `frame-ancestors 'none'`. It has no TLS: put a reverse proxy with a certificate in front of it
  for a phone. The server needs no writable path and no capability.

  | Image tag | Meaning |
  |---|---|
  | `latest` | The last release |
  | `X.Y.Z` | One release |
  | `X.Y` | The last release of a minor version |
  | `main` | The last commit of `main`. It can be unstable. |
  | `sha-<commit>` | One commit |

  To build the image locally: `docker build --tag pocket-print .`

## Release

Add each notable change to the `Unreleased` section of `CHANGELOG.md`. To make a release from a
clean `main` branch:

```sh
npm version minor --no-git-tag-version
git commit -am 'Release 0.2.0'
git tag -a v0.2.0 -m 'Release 0.2.0'
git push origin main v0.2.0
```

The first command refuses a release when the `Unreleased` section is empty. Otherwise it changes
the version in `package.json` and `package-lock.json`, and moves the unreleased changes to a
section for the new version. It does not use git.

For the tag, the CI checks that the tag, the version and the changelog agree. It then publishes
the image and a GitHub release with the notes of the changelog. GitHub Pages follows `main`, not
the releases.

## First hardware test

See [docs/HARDWARE_TEST.md](docs/HARDWARE_TEST.md).

## Security and privacy

- The app has no server, no telemetry and no third-party script. The production page sets
  `connect-src 'none'`, so the page cannot send network requests.
- The token stays in memory. The "Remember on this device" option writes it to local storage.
  Local storage is not a hardware vault: a script on the same origin can read it.
  "Forget the token" removes it.
- The diagnostic log never contains the token or frame bodies. A ciphertext next to its
  plaintext reveals the keystream, which is as secret as the token. The log also removes
  device identifiers (`mac`, `did`, and every serial-number field such as `sn_pcba`).
- Do not put a real token in the URL, in Git, in a fixture, in a screenshot or in a bug report.

## Limits

- Pair the printer in the Bluetooth settings of the operating system before you connect.
- The printer drops an idle link after about 15 s. While connected, the app sends `mixed_status`
  every 5 s. It does not send `retime`, so the printer still powers off after its own idle
  delay (about 10 min). The app releases the link after 5 min without a user action.
- The app never sends a print job again by itself. When the result of a job is unknown, it
  asks for a confirmation before the next print.
- Unit tests and the fake printer do not prove that the real printer works.

## License

MIT. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
Not affiliated with Xiaomi or Hannto.
