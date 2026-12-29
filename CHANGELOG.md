# Changelog

This file lists the notable changes of each version.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2026-12-29

The first release. It supports one printer model: the Xiaomi pocket photo printer `XMKDDYJHT01`, firmware `1.1.4_0086`.

### Added

- A connection to the printer over Bluetooth, with Web Serial in Chrome. The app needs the token of the printer, but no Xiaomi account and no server.
- The printer status: state, battery level, charge, firmware.
- Photo prints: EXIF orientation, rotation, fill or whole-photo fit, and a preview of the exact print image.
- A baseline JPEG encoder without dependencies, as the printer expects it.
- A drawing of the printer that shows the print as it leaves the paper slot.
- A clear result after a failed print: nothing printed, or result unknown. The app never prints again by itself.
- A diagnostic report without the token and without device identifiers.
- A distroless Docker image with a static Go server, about 10 MB.
