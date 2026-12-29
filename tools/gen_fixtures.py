"""Generate parity test vectors from the upstream mizink driver.

Usage: python3 -I tools/gen_fixtures.py <mizink checkout> > tests/fixtures/mizink-vectors.json

The script loads only mizink/protocol.py and mizink/crypto.py, so it needs
neither Pillow nor pyobjc. It uses a synthetic token, never a real one.
"""

import importlib.util
import json
import subprocess
import sys
from pathlib import Path

SYNTHETIC_TOKEN = "00112233445566778899aabb"


def load(root: Path, name: str):
    spec = importlib.util.spec_from_file_location(f"mizink_{name}", root / "mizink" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module  # dataclasses look the module up here
    spec.loader.exec_module(module)
    return module


def rpc_payload(mid: int, method: str, params) -> bytes:
    return json.dumps({"id": mid, "method": method, "params": params}, separators=(",", ":")).encode()


def main() -> None:
    root = Path(sys.argv[1])
    commit = subprocess.run(["git", "-C", str(root), "rev-parse", "HEAD"],
                            capture_output=True, text=True, check=True).stdout.strip()
    protocol = load(root, "protocol")
    crypto = load(root, "crypto")
    cipher = crypto.Cipher.from_token(SYNTHETIC_TOKEN)

    requests = []
    for mid, method, params in [
        (1, "mixed_status", []),
        (2, "get_prop", ["device_info"]),
        (3, "clean_data", {"delay_times": 0}),
    ]:
        payload = rpc_payload(mid, method, params)
        frame = protocol.build_frame(protocol.CH_JSON, protocol.REQUEST, protocol.ENC_JSON, mid,
                                     cipher.crypt(payload), protocol.ENCTYPE_MIJIA)
        requests.append({"id": mid, "method": method, "params": params,
                         "payload": payload.decode(), "frame": frame.hex()})

    reply_json = json.dumps({"id": 1, "result": {"category": "idle", "sub_category": "init",
                                                 "error": 0, "battery": 87, "time_left": 512000}},
                            separators=(",", ":")).encode()
    reply = protocol.build_frame(protocol.CH_JSON, protocol.RESPONSE, protocol.ENC_JSON, 41,
                                 cipher.crypt(reply_json), protocol.ENCTYPE_MIJIA)
    file_chunk = protocol.build_frame(protocol.CH_FILE, protocol.REQUEST, protocol.ENC_HEX, 9,
                                      cipher.crypt(bytes(range(256)) * 3 + bytes(160)),
                                      protocol.ENCTYPE_MIJIA, pkg_total=3, pkg_num=2)
    plain = protocol.build_frame(protocol.CH_AUTH, protocol.RESPONSE, protocol.ENC_BINARY, 7, b"\x01\x02")

    stream = b"\x00\x7e\x13" + reply + plain + file_chunk + reply[:30]
    frames, rest = protocol.parse_frames(stream)

    out = {
        "upstream_commit": commit,
        "token": SYNTHETIC_TOKEN,
        "keystream": crypto.rc4_keystream(bytes.fromhex(SYNTHETIC_TOKEN), 1024).hex(),
        "requests": requests,
        "reply": {"json": reply_json.decode(), "frame": reply.hex()},
        "file_chunk": file_chunk.hex(),
        "plain_frame": plain.hex(),
        "stream": {
            "bytes": stream.hex(),
            "rest": rest.hex(),
            "frames": [{
                "channel": f.channel, "interactive": f.interactive, "encoding": f.encoding,
                "msg_sn": f.msg_sn, "pkg_total": f.pkg_total, "pkg_num": f.pkg_num,
                "enctype": f.enctype, "body": f.body.hex(), "checksum_ok": f.checksum_ok,
            } for f in frames],
        },
    }
    json.dump(out, sys.stdout, indent=2)
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
