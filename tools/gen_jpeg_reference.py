"""Generate the JPEG header reference that the mizink pipeline (Pillow) writes.

Usage: python3 -I tools/gen_jpeg_reference.py > tests/fixtures/pillow-jpeg-header.json

mizink saves with quality=90, optimize=False, progressive=False. This script
uses the same options on a synthetic image and records every segment before
the entropy-coded data. Run it with -I and Pillow installed.
"""

import io
import json
import sys

import PIL
from PIL import Image

WIDTH, HEIGHT = 1040, 1560


def synthetic_rgb(x: int, y: int) -> tuple[int, int, int]:
    """Same formula as tests/jpeg.test.ts."""
    return ((x * 255) // (WIDTH - 1), (y * 255) // (HEIGHT - 1), ((x + y) * 7) & 0xFF)


def main() -> None:
    im = Image.new("RGB", (WIDTH, HEIGHT))
    im.putdata([synthetic_rgb(x, y) for y in range(HEIGHT) for x in range(WIDTH)])
    buf = io.BytesIO()
    im.save(buf, format="JPEG", quality=90, optimize=False, progressive=False)
    data = buf.getvalue()

    segments = []
    i = 2
    while i < len(data):
        marker = data[i + 1]
        length = int.from_bytes(data[i + 2:i + 4], "big")
        segments.append({"marker": marker, "bytes": data[i:i + 2 + length].hex()})
        if marker == 0xDA:
            break
        i += 2 + length

    json.dump({"pillow": PIL.__version__, "width": WIDTH, "height": HEIGHT,
               "file_size": len(data), "segments": segments}, sys.stdout, indent=2)
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
