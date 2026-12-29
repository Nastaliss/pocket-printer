import { describe, expect, it } from "vitest";
import {
  CH_AUTH,
  CH_FILE,
  CH_JSON,
  ENC_BINARY,
  ENC_HEX,
  ENC_JSON,
  ENCTYPE_MIJIA,
  FrameDecoder,
  REQUEST,
  RESPONSE,
  buildFrame,
  parseFrames,
  type Frame,
} from "../src/protocol/frame";
import { Cipher } from "../src/protocol/rc4";
import { SYNTHETIC_KEY, hex, toHex, vectors } from "./helpers";

const cipher = Cipher.fromKey(SYNTHETIC_KEY);
const enc = new TextEncoder();

function summary(f: Frame) {
  return {
    channel: f.channel,
    interactive: f.interactive,
    encoding: f.encoding,
    msg_sn: f.msgSn,
    pkg_total: f.pkgTotal,
    pkg_num: f.pkgNum,
    enctype: f.enctype,
    body: toHex(f.body),
    checksum_ok: f.checksumOk,
  };
}

describe("buildFrame parity with mizink", () => {
  it.each(vectors.requests)("builds the $method request", (req) => {
    const frame = buildFrame({
      channel: CH_JSON,
      interactive: REQUEST,
      encoding: ENC_JSON,
      msgSn: req.id,
      body: cipher.crypt(enc.encode(JSON.stringify({ id: req.id, method: req.method, params: req.params }))),
      enctype: ENCTYPE_MIJIA,
    });
    expect(toHex(frame)).toBe(req.frame);
  });

  it("builds a response frame", () => {
    const frame = buildFrame({
      channel: CH_JSON,
      interactive: RESPONSE,
      encoding: ENC_JSON,
      msgSn: 41,
      body: cipher.crypt(enc.encode(vectors.reply.json)),
      enctype: ENCTYPE_MIJIA,
    });
    expect(toHex(frame)).toBe(vectors.reply.frame);
  });

  it("sets the multi-package bit for a file chunk", () => {
    const data = new Uint8Array(928);
    for (let i = 0; i < 768; i++) data[i] = i & 0xff;
    const frame = buildFrame({
      channel: CH_FILE,
      interactive: REQUEST,
      encoding: ENC_HEX,
      msgSn: 9,
      body: cipher.crypt(data),
      enctype: ENCTYPE_MIJIA,
      pkgTotal: 3,
      pkgNum: 2,
    });
    expect(toHex(frame)).toBe(vectors.file_chunk);
  });

  it("builds an unencrypted frame", () => {
    const frame = buildFrame({
      channel: CH_AUTH,
      interactive: RESPONSE,
      encoding: ENC_BINARY,
      msgSn: 7,
      body: new Uint8Array([1, 2]),
    });
    expect(toHex(frame)).toBe(vectors.plain_frame);
  });

  it("refuses a body that the 10-bit length field cannot hold", () => {
    expect(() =>
      buildFrame({ channel: 1, interactive: 6, encoding: 3, msgSn: 1, body: new Uint8Array(1024) }),
    ).toThrow(RangeError);
  });
});

describe("parseFrames parity with mizink", () => {
  it("parses a stream with leading garbage, three frames and a partial frame", () => {
    const { frames, rest } = parseFrames(hex(vectors.stream.bytes));
    expect(frames.map(summary)).toEqual(vectors.stream.frames);
    expect(toHex(rest)).toBe(vectors.stream.rest);
  });

  it("flags a bad checksum", () => {
    const frame = hex(vectors.reply.frame);
    frame[frame.length - 2]! ^= 0xff;
    const { frames } = parseFrames(frame);
    expect(frames).toHaveLength(1);
    expect(frames[0]!.checksumOk).toBe(false);
  });

  it("resynchronises after a frame with a wrong tail", () => {
    const broken = hex(vectors.plain_frame);
    broken[broken.length - 1] = 0x00;
    const good = hex(vectors.reply.frame);
    const joined = new Uint8Array([...broken, ...good]);
    const { frames } = parseFrames(joined);
    expect(frames).toHaveLength(1);
    expect(frames[0]!.msgSn).toBe(41);
  });
});

describe("FrameDecoder", () => {
  const stream = hex(vectors.stream.bytes);

  it("gives the same frames when the bytes arrive one at a time", () => {
    const decoder = new FrameDecoder();
    const frames: Frame[] = [];
    for (const b of stream) frames.push(...decoder.push(new Uint8Array([b])));
    expect(frames.map(summary)).toEqual(vectors.stream.frames);
    expect(decoder.bufferedBytes).toBe(vectors.stream.rest.length / 2);
  });

  it.each([2, 7, 21, 22, 23, 333])("gives the same frames with chunks of %i bytes", (size) => {
    const decoder = new FrameDecoder();
    const frames: Frame[] = [];
    for (let i = 0; i < stream.length; i += size) frames.push(...decoder.push(stream.slice(i, i + size)));
    expect(frames.map(summary)).toEqual(vectors.stream.frames);
  });

  it("completes a partial frame with the next chunk", () => {
    const decoder = new FrameDecoder();
    const reply = hex(vectors.reply.frame);
    decoder.push(stream);
    const frames = decoder.push(reply.slice(30));
    expect(frames).toHaveLength(1);
    expect(toHex(frames[0]!.body)).toBe(toHex(reply.slice(20, reply.length - 2)));
  });
});
