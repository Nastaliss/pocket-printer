# Pocket Print

Pocket Print is a web page that prints photos on the Xiaomi pocket photo printer (ZINK, 2 × 3 in,
MIoT model `hannto.printer.basil`) over Bluetooth, from Chrome. It needs no Xiaomi Home app at
use time, no backend and no modified firmware.

## Supported printers and browsers

| Label model | SKU | Firmware | Hardware |
| --- | --- | --- | --- |
| `XMKDDYJHT01` | `TEJ4007CN` | `1.1.4_0086` | `C.2` |

| Platform | Browser |
| --- | --- |
| Android | Chrome 138 or later |
| Linux, Windows, macOS | Chrome or Chromium 117 or later |
| Firefox, Safari, iOS | Not supported: no Web Serial API |

## Use

1. Get the token of the printer: 24 hexadecimal characters. The page explains how, under
   *How to get the token*.
2. Pair the printer in the Bluetooth settings of the operating system.
3. Open the page, paste the token, and select **Connect**. In the list, choose the printer
   (`小米口袋打印机XXXX`).
4. Choose a photo, check the preview, then select **Print**.

The page needs HTTPS, or `localhost`.

## How it works

The printer uses Bluetooth Classic RFCOMM with the Serial Port Profile
(`00001101-0000-1000-8000-00805f9b34fb`). Chrome gives access to paired RFCOMM services through
the [Web Serial API](https://developer.chrome.com/blog/serial-over-bluetooth/). The printer
encrypts each frame body with RC4, keyed by its 12-byte miio token.

The protocol code is a port of [mizink](https://github.com/fliptheweb/mi-portable-photo-printer)
(MIT), at commit `85335b639f3d818c3fe9a892e328864fc3d37250`.

The printer expects a baseline JPEG of 1040 × 1560 px with the standard Huffman tables. The page
has its own JPEG encoder (`src/image/jpeg.ts`, no dependency). Its header segments are identical
to the output of Pillow with the mizink options.

The `battery` field of `mixed_status` is not a percentage. Bit 4 (16) is set while the charger is
connected. The low bits give a level. Xiaomi Home shows level 3 as 100 %.

```
src/
  protocol/     frame codec, RC4, token format
  transport/    Web Serial transport: read loop, writes, locks, close
  printer/      JSON-RPC session, commands, keep-alive, print cycle
  image/        layout, canvas rendering, baseline JPEG encoder
  storage/      token storage (memory, or local storage on request)
  diagnostics/  in-page log with redaction
  ui/           mobile-first page
server/         static Go server for the container image
scripts/        release script
tests/          unit tests, mizink and Pillow references, fake printer
tools/          reference generators (Python)
```

## Hosting

- **GitHub Pages.** The CI deploys `dist/` from `main`. In the repository settings, set
  *Pages → Source* to *GitHub Actions*.
- **USB, no hosting.** Run `npm run preview` on the computer. Connect the phone with USB and
  enable USB debugging. Run `adb reverse tcp:4173 tcp:4173` on the computer. Open
  `http://localhost:4173` in Chrome on the phone.
- **Container.** The image contains only a static Go server with the page embedded. It is
  distroless, runs as a non-root user, and is about 10 MB (4 MB compressed).

  ```sh
  docker run --rm --read-only --cap-drop ALL -p 127.0.0.1:8080:8080 ghcr.io/nastaliss/local-photo-prints:latest
  ```

  The server sends the Content-Security-Policy of the build as an HTTP header, with
  `frame-ancestors 'none'`. It has no TLS: put a reverse proxy with a certificate in front of it.

  | Image tag | Meaning |
  |---|---|
  | `latest` | The last release |
  | `X.Y.Z` | One release |
  | `X.Y` | The last release of a minor version |
  | `main` | The last commit of `main`. It can be unstable. |
  | `sha-<commit>` | One commit |

## Development

Requirements: Node.js 24 and npm. Docker for the container image.

```sh
npm ci
npm test            # unit tests, no hardware
npm run build       # type check and production build in dist/
npm run preview     # serve dist/ on http://127.0.0.1:4173
npm run dev         # development server on http://127.0.0.1:5173
docker build --tag pocket-print .   # also runs the Go tests
```

The development server has no Content Security Policy, because it needs a WebSocket.

`tests/fixtures/mizink-vectors.json` contains frames and keystreams from the upstream Python
code, with a synthetic token. To make them again:

```sh
git clone https://github.com/fliptheweb/mi-portable-photo-printer /tmp/mizink
git -C /tmp/mizink checkout 85335b639f3d818c3fe9a892e328864fc3d37250
python3 -I tools/gen_fixtures.py /tmp/mizink > tests/fixtures/mizink-vectors.json
```

`tests/fixtures/pillow-jpeg-header.json` contains the JPEG header segments from Pillow. To make it
again, install Pillow (`apt install python3-pil`), then run:

```sh
python3 -I tools/gen_jpeg_reference.py > tests/fixtures/pillow-jpeg-header.json
```

[docs/HARDWARE_TEST.md](docs/HARDWARE_TEST.md) describes the tests on a real printer.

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
the image and a GitHub release with the notes of the changelog. GitHub Pages follows `main`.

## Security and privacy

- The page has no server, no telemetry and no third-party script. Its Content Security Policy
  sets `connect-src 'none'`, so the page cannot send network requests.
- The token stays in memory. The "Remember on this device" option writes it to local storage.
  Local storage is not a hardware vault: a script on the same origin can read it.
  "Forget the token" removes it.
- The diagnostic log never contains the token or frame bodies. A ciphertext next to its
  plaintext reveals the keystream, which is as secret as the token. The log also removes
  device identifiers (`mac`, `did`, and every serial-number field).
- Do not put a real token in the URL, in Git, in a fixture, in a screenshot or in a bug report.

## Limits

- The printer drops an idle link after about 15 s. While connected, the page sends
  `mixed_status` every 5 s. The printer still powers off after its own idle delay (about
  10 min). The page releases the link after 5 min without a user action.
- The page never sends a print job again by itself. When the result of a job is unknown, it
  asks for a confirmation before the next print.

## License

MIT. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
Not affiliated with Xiaomi or Hannto.
