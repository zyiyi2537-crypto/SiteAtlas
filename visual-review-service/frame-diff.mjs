// Deterministic frame-difference evidence for hero motion.
//
// Incident 2026-12-21: a static-frame visual review passed a homepage
// whose hero video was effectively invisible — a still screenshot
// cannot prove motion, and a blank/white hero can look "minimal".
// This module decodes the two PNG frames Chromium captured ~1s apart
// (Node built-ins only: zlib inflate + PNG unfiltering) and measures
// how much actually changed and whether a frame is blank. The numbers
// are evidence fed to the rubric prompt and, when the page declares
// motion (video/canvas/CSS animation in the first viewport), a hard
// fail-closed gate: declared motion with no measurable frame change
// does not pass, whatever the vision model says about the still.
//
// A genuinely static SMB hero declares no motion and is recorded as
// not_applicable — motion is never required for its own sake.

import zlib from "node:zlib";

const PNG_SIGNATURE = "89504e470d0a1a0a";
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

export function decodePng(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8
    || buffer.subarray(0, 8).toString("hex") !== PNG_SIGNATURE) {
    throw new Error("not a PNG");
  }
  let offset = 8;
  let header = null;
  let palette = null;
  const idat = [];
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (data.length < length) throw new Error("truncated PNG chunk");
    if (type === "IHDR") {
      header = {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        bitDepth: data[8],
        colorType: data[9],
        interlace: data[12],
      };
    } else if (type === "PLTE") {
      palette = data;
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }
  if (!header || !idat.length) throw new Error("PNG missing IHDR/IDAT");
  const { width, height, bitDepth, colorType, interlace } = header;
  // Chromium screenshots are 8-bit non-interlaced. Anything else is
  // unverifiable here and must fail closed, never silently pass.
  if (bitDepth !== 8) throw new Error(`unsupported PNG bit depth ${bitDepth}`);
  if (interlace !== 0) throw new Error("unsupported interlaced PNG");
  const channels = CHANNELS[colorType];
  if (!channels) throw new Error(`unsupported PNG color type ${colorType}`);
  if (colorType === 3 && !palette) throw new Error("palette PNG without PLTE");
  if (!(width > 0 && height > 0) || width * height > 40_000_000) {
    throw new Error(`implausible PNG size ${width}x${height}`);
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  if (raw.length < height * (stride + 1)) throw new Error("PNG pixel data truncated");
  const pixels = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const rowIn = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const rowOut = pixels.subarray(y * stride, (y + 1) * stride);
    const rowUp = y > 0 ? pixels.subarray((y - 1) * stride, y * stride) : null;
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? rowOut[x - channels] : 0;
      const up = rowUp ? rowUp[x] : 0;
      const upLeft = rowUp && x >= channels ? rowUp[x - channels] : 0;
      let predictor = 0;
      if (filter === 1) predictor = left;
      else if (filter === 2) predictor = up;
      else if (filter === 3) predictor = (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      } else if (filter !== 0) {
        throw new Error(`unsupported PNG filter ${filter}`);
      }
      rowOut[x] = (rowIn[x] + predictor) & 0xff;
    }
  }
  // Normalize to RGB triplets so diffing never cares about source type.
  const rgb = Buffer.alloc(width * height * 3);
  for (let i = 0; i < width * height; i += 1) {
    const src = i * channels;
    const dst = i * 3;
    if (colorType === 0 || colorType === 4) {
      rgb[dst] = rgb[dst + 1] = rgb[dst + 2] = pixels[src];
    } else if (colorType === 3) {
      const p = pixels[src] * 3;
      if (p + 2 >= palette.length) throw new Error("PNG palette index out of range");
      rgb[dst] = palette[p]; rgb[dst + 1] = palette[p + 1]; rgb[dst + 2] = palette[p + 2];
    } else {
      rgb[dst] = pixels[src]; rgb[dst + 1] = pixels[src + 1]; rgb[dst + 2] = pixels[src + 2];
    }
  }
  return { width, height, rgb };
}

function frameStats(image, step, box) {
  let count = 0;
  let sum = 0;
  let sumSq = 0;
  const buckets = new Map();
  for (let y = box.y0; y < box.y1; y += step) {
    for (let x = box.x0; x < box.x1; x += step) {
      const i = (y * image.width + x) * 3;
      const lum = 0.2126 * image.rgb[i] + 0.7152 * image.rgb[i + 1] + 0.0722 * image.rgb[i + 2];
      sum += lum;
      sumSq += lum * lum;
      count += 1;
      const key = `${image.rgb[i] >> 4},${image.rgb[i + 1] >> 4},${image.rgb[i + 2] >> 4}`;
      buckets.set(key, (buckets.get(key) || 0) + 1);
    }
  }
  const mean = count ? sum / count : 0;
  const variance = count ? Math.max(0, sumSq / count - mean * mean) : 0;
  const dominant = count ? Math.max(...buckets.values()) / count : 1;
  return {
    meanLuminance: Math.round(mean * 10) / 10,
    luminanceStdDev: Math.round(Math.sqrt(variance) * 100) / 100,
    dominantColorRatio: Math.round(dominant * 10000) / 10000,
    // A white board with faint ripples: near-uniform, near-zero spread.
    blank: dominant >= 0.98 && Math.sqrt(variance) < 3,
  };
}

// Compare two same-size PNG buffers. Sampling caps work at ~250k
// pixels; a 1440x1000 hero is sampled every 3rd pixel, which still
// catches a small distant moving element (hundreds of samples).
export function frameDifference(pngA, pngB, { channelThreshold = 12, region = null } = {}) {
  const a = decodePng(pngA);
  const b = decodePng(pngB);
  if (a.width !== b.width || a.height !== b.height) {
    throw new Error(`frame size mismatch ${a.width}x${a.height} vs ${b.width}x${b.height}`);
  }
  // Optional region (PNG pixel coords): motion evidence must come from
  // the declared hero media itself, not an unrelated animated widget
  // elsewhere in the viewport.
  const box = region ? {
    x0: Math.max(0, Math.floor(region.x)),
    y0: Math.max(0, Math.floor(region.y)),
    x1: Math.min(a.width, Math.ceil(region.x + region.width)),
    y1: Math.min(a.height, Math.ceil(region.y + region.height)),
  } : { x0: 0, y0: 0, x1: a.width, y1: a.height };
  if (box.x1 - box.x0 < 8 || box.y1 - box.y0 < 8) {
    throw new Error("motion region too small to verify");
  }
  const step = Math.max(1, Math.ceil(Math.sqrt(((box.x1 - box.x0) * (box.y1 - box.y0)) / 250000)));
  let sampled = 0;
  let changed = 0;
  let absSum = 0;
  for (let y = box.y0; y < box.y1; y += step) {
    for (let x = box.x0; x < box.x1; x += step) {
      const i = (y * a.width + x) * 3;
      const dr = Math.abs(a.rgb[i] - b.rgb[i]);
      const dg = Math.abs(a.rgb[i + 1] - b.rgb[i + 1]);
      const db = Math.abs(a.rgb[i + 2] - b.rgb[i + 2]);
      absSum += (dr + dg + db) / 3;
      if (Math.max(dr, dg, db) > channelThreshold) changed += 1;
      sampled += 1;
    }
  }
  const round = (v, n) => Math.round(v * 10 ** n) / 10 ** n;
  return {
    width: a.width,
    height: a.height,
    sampledPixels: sampled,
    changedPixels: changed,
    changedRatio: sampled ? round(changed / sampled, 6) : 0,
    meanAbsDiff: sampled ? round(absSum / sampled, 4) : 0,
    frameA: frameStats(a, step, box),
    frameB: frameStats(b, step, box),
  };
}

export const MOTION_THRESHOLDS = Object.freeze({
  // At least 0.05% of sampled hero pixels visibly change AND at least
  // 100 sampled pixels: below that the "motion" is indistinguishable
  // from compression noise / a blinking cursor, i.e. invisible.
  minChangedRatio: 0.0005,
  minChangedPixels: 100,
});

// declared: {video, canvas, cssAnimations, dataMotion} counts found in
// the first viewport. diff: frameDifference result, or null when the
// probe could not run. Returns evidence + hard pass/fail.
export function assessMotion({ declared = {}, diff = null } = {}) {
  const declaredCount = ["video", "canvas", "cssAnimations", "dataMotion"]
    .reduce((sum, key) => sum + (Number(declared[key]) || 0), 0);
  if (!declaredCount) {
    return {
      state: "not_applicable",
      required: false,
      pass: true,
      declared,
      message: "首屏未声明动效（无 video/canvas/CSS 动画），静态 hero 按静态评审，不要求帧差。",
    };
  }
  if (!diff) {
    return {
      state: "unverified",
      required: true,
      pass: false,
      declared,
      message: "首屏声明了动效但帧差证据缺失（探针失败），fail closed。",
    };
  }
  const blank = diff.frameA.blank || diff.frameB.blank;
  const moving = diff.changedRatio >= MOTION_THRESHOLDS.minChangedRatio
    && diff.changedPixels >= MOTION_THRESHOLDS.minChangedPixels;
  // Blank only condemns weak motion: a uniform orange box sliding
  // across the hero is a near-uniform region with a huge changed
  // ratio — clearly visible motion. A white board with faint ripples
  // is near-uniform with a tiny changed ratio — invisible. Require
  // >=1% changed pixels to override a blank region.
  const pass = moving && (!blank || diff.changedRatio >= 0.01);
  return {
    state: pass ? "moving" : blank && diff.changedRatio < 0.01 ? "blank" : "static",
    required: true,
    pass,
    declared,
    changedRatio: diff.changedRatio,
    changedPixels: diff.changedPixels,
    meanAbsDiff: diff.meanAbsDiff,
    frameA: diff.frameA,
    frameB: diff.frameB,
    message: pass
      ? `首屏动效帧差证据：${(diff.changedRatio * 100).toFixed(3)}% 像素变化（${diff.changedPixels} 个采样点），非空白帧。`
      : blank
        ? "首屏声明了动效但帧接近纯色空白（疑似视频/canvas 未渲染），fail closed。"
        : `首屏声明了动效但两帧几乎无变化（${(diff.changedRatio * 100).toFixed(3)}%），动效不可见，fail closed。`,
  };
}
