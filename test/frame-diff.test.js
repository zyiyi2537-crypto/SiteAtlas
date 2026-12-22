import assert from "node:assert/strict";
import test from "node:test";
import zlib from "node:zlib";

import { assessMotion, decodePng, frameDifference } from "../visual-review-service/frame-diff.mjs";

// Minimal PNG encoder (filter 0 rows) so frame-diff is tested against
// real PNG bytes, not mocks of itself.
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
}
function encodePng(width, height, pixelAt, { colorType = 6 } = {}) {
  const channels = colorType === 6 ? 4 : 3;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = colorType;
  const raw = Buffer.alloc(height * (width * channels + 1));
  for (let y = 0; y < height; y += 1) {
    const row = y * (width * channels + 1);
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = pixelAt(x, y);
      const i = row + 1 + x * channels;
      raw[i] = r; raw[i + 1] = g; raw[i + 2] = b;
      if (channels === 4) raw[i + 3] = 255;
    }
  }
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const gradient = (shift) => (x, y) => [(x + shift) % 256, (y * 2) % 256, 128];
const white = () => [255, 255, 255];

test("decodePng round-trips RGB and RGBA and rejects garbage", () => {
  const rgba = decodePng(encodePng(4, 3, gradient(0)));
  assert.equal(rgba.width, 4);
  assert.equal(rgba.height, 3);
  assert.deepEqual([...rgba.rgb.subarray(0, 3)], [0, 0, 128]);
  const rgb = decodePng(encodePng(2, 2, () => [10, 20, 30], { colorType: 2 }));
  assert.deepEqual([...rgb.rgb.subarray(0, 3)], [10, 20, 30]);
  assert.throws(() => decodePng(Buffer.from("not a png")), /not a PNG/);
  assert.throws(() => decodePng(Buffer.alloc(0)), /not a PNG/);
});

test("frameDifference measures change and blank frames", () => {
  const still = frameDifference(encodePng(200, 120, gradient(0)), encodePng(200, 120, gradient(0)));
  assert.equal(still.changedRatio, 0);
  assert.equal(still.frameA.blank, false);

  const moved = frameDifference(encodePng(200, 120, gradient(0)), encodePng(200, 120, gradient(60)));
  assert.ok(moved.changedRatio > 0.5, `moved ratio ${moved.changedRatio}`);
  assert.ok(moved.meanAbsDiff > 1);

  const blank = frameDifference(encodePng(200, 120, white), encodePng(200, 120, white));
  assert.equal(blank.frameA.blank, true, "white board is blank");
  assert.equal(blank.changedRatio, 0);

  // Small moving element: 20x20 block moves on a 400x300 hero.
  const block = (bx) => (x, y) => (x >= bx && x < bx + 20 && y >= 100 && y < 120 ? [0, 0, 0] : [240, 240, 235]);
  const small = frameDifference(encodePng(400, 300, block(50)), encodePng(400, 300, block(90)));
  assert.ok(small.changedPixels >= 100, `small motion pixels ${small.changedPixels}`);
  assert.equal(small.frameA.blank, false, "textured static background is not blank");

  assert.throws(
    () => frameDifference(encodePng(10, 10, white), encodePng(20, 10, white)),
    /size mismatch/,
  );
});

test("assessMotion: static hero N/A, declared motion must move and not be blank", () => {
  const still = frameDifference(encodePng(200, 120, gradient(0)), encodePng(200, 120, gradient(0)));
  const moved = frameDifference(encodePng(200, 120, gradient(0)), encodePng(200, 120, gradient(60)));
  const blank = frameDifference(encodePng(200, 120, white), encodePng(200, 120, white));

  const na = assessMotion({ declared: {}, diff: still });
  assert.equal(na.state, "not_applicable");
  assert.equal(na.pass, true, "static SMB hero is not required to move");

  assert.equal(assessMotion({ declared: { video: 1 }, diff: moved }).pass, true);
  const frozen = assessMotion({ declared: { video: 1 }, diff: still });
  assert.equal(frozen.state, "static");
  assert.equal(frozen.pass, false, "declared video with identical frames fails closed");
  const invisible = assessMotion({ declared: { canvas: 1 }, diff: blank });
  assert.equal(invisible.state, "blank");
  assert.equal(invisible.pass, false, "blank canvas hero fails closed");
  assert.equal(assessMotion({ declared: { cssAnimations: 2 }, diff: null }).pass, false,
    "missing frame evidence fails closed");
});
