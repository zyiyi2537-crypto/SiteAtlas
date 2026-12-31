// Perceptual (OKLCH) color-scale derivation for generated customer
// sites — preset-skills top-3, item 2 (2026-12-31).
//
// Principle borrowed from Chroma.js (perceptual interpolation +
// contrast checking), implemented by hand in OKLCH so the generation
// pipeline gains no new dependency and customer sites keep zero
// runtime cost: every derived color is baked into static CSS
// variables at generation time. This replaces the old color-mix
// percentage guesses for the theme's derived variables, which went
// out of balance on high-chroma presets (nameplate bright yellow
// surface, retail saturated rose): the same srgb percentage produced
// very different perceptual steps per preset.
//
// Contrast gate: text-bearing derived colors (muted body text, link
// color, button label/background, text on the dark pine layer) are
// stepped in OKLCH lightness until they meet WCAG AA (4.5:1 for
// normal text) against the surface they sit on. The preset's three
// fixed colors (primary/surface/text) are never changed; only
// derived colors move. derivePalette returns a report so generation
// and review can see every pair's ratio and whether it was adjusted.

const clamp01 = (v) => Math.min(1, Math.max(0, v));

export function parseHex(value) {
  const m = String(value || "").trim().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!m) return null;
  let hex = m[1];
  if (hex.length === 3) hex = [...hex].map((c) => c + c).join("");
  return {
    r: parseInt(hex.slice(0, 2), 16) / 255,
    g: parseInt(hex.slice(2, 4), 16) / 255,
    b: parseInt(hex.slice(4, 6), 16) / 255,
  };
}

export function toHex({ r, g, b }) {
  const part = (v) => Math.round(clamp01(v) * 255).toString(16).padStart(2, "0");
  return `#${part(r)}${part(g)}${part(b)}`;
}

const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const linearToSrgb = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

// OKLab / OKLCH conversions (Björn Ottosson).
export function rgbToOklch({ r, g, b }) {
  const R = srgbToLinear(r), G = srgbToLinear(g), B = srgbToLinear(b);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
  const C = Math.hypot(a, bb);
  let H = (Math.atan2(bb, a) * 180) / Math.PI;
  if (H < 0) H += 360;
  return { L, C, H };
}

export function oklchToRgb({ L, C, H }) {
  // Gamut-map by reducing chroma until inside sRGB, so saturated
  // preset colors stepped in lightness keep their hue instead of
  // clipping channels independently (which shifts hue).
  let c = C;
  for (let i = 0; i < 24; i += 1) {
    const rgb = oklchToRgbRaw({ L, C: c, H });
    if (rgb.r >= -0.001 && rgb.r <= 1.001 && rgb.g >= -0.001 && rgb.g <= 1.001 && rgb.b >= -0.001 && rgb.b <= 1.001) {
      return { r: clamp01(rgb.r), g: clamp01(rgb.g), b: clamp01(rgb.b) };
    }
    c *= 0.85;
  }
  const rgb = oklchToRgbRaw({ L, C: c, H });
  return { r: clamp01(rgb.r), g: clamp01(rgb.g), b: clamp01(rgb.b) };
}

function oklchToRgbRaw({ L, C, H }) {
  const hr = (H * Math.PI) / 180;
  const a = C * Math.cos(hr);
  const b = C * Math.sin(hr);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  return {
    r: linearToSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: linearToSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: linearToSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s),
  };
}

export function relativeLuminance(rgb) {
  return 0.2126 * srgbToLinear(rgb.r) + 0.7152 * srgbToLinear(rgb.g) + 0.0722 * srgbToLinear(rgb.b);
}

export function contrastRatio(fg, bg) {
  const a = relativeLuminance(fg);
  const b = relativeLuminance(bg);
  const [hi, lo] = a >= b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
}

// Perceptual mix: interpolate in OKLCH (hue along the shortest arc).
export function mixOklch(rgbA, rgbB, t) {
  const A = rgbToOklch(rgbA);
  const B = rgbToOklch(rgbB);
  let dh = B.H - A.H;
  if (dh > 180) dh -= 360;
  if (dh < -180) dh += 360;
  // Near-achromatic endpoints have unstable hue; borrow the other's.
  const H = A.C < 0.01 ? B.H : B.C < 0.01 ? A.H : A.H + dh * t;
  return oklchToRgb({
    L: A.L + (B.L - A.L) * t,
    C: A.C + (B.C - A.C) * t,
    H,
  });
}

function withLightness(rgb, L, chromaScale = 1) {
  const o = rgbToOklch(rgb);
  return oklchToRgb({ L: clamp01(L), C: o.C * chromaScale, H: o.H });
}

function capChroma(rgb, maxC) {
  const o = rgbToOklch(rgb);
  return o.C <= maxC ? rgb : oklchToRgb({ ...o, C: maxC });
}

// Step fg lightness away from bg until the pair meets `min`.
// Returns { rgb, adjusted } — adjusted=false when it already passed.
export function ensureContrast(fg, bg, min = 4.5) {
  if (contrastRatio(fg, bg) >= min) return { rgb: fg, adjusted: false };
  const darken = relativeLuminance(bg) > 0.18;
  const o = rgbToOklch(fg);
  for (let i = 1; i <= 40; i += 1) {
    const L = clamp01(o.L + (darken ? -1 : 1) * i * 0.02);
    const rgb = oklchToRgb({ L, C: o.C, H: o.H });
    if (contrastRatio(rgb, bg) >= min) return { rgb, adjusted: true };
    if (L === 0 || L === 1) return { rgb, adjusted: true };
  }
  return { rgb: fg, adjusted: false };
}

const WHITE = { r: 1, g: 1, b: 1 };
const BLACK = { r: 0, g: 0, b: 0 };

// Derive the theme's secondary palette from a preset's three fixed
// colors. Returns CSS variable values (hex) plus the contrast-gate
// report. Invalid input falls back to the historical defaults so a
// malformed token can never break generation.
export function derivePalette({ primary, surface, text } = {}) {
  const P = parseHex(primary) || parseHex("#155eef");
  const S = parseHex(surface) || parseHex("#f7f5ef");
  const T = parseHex(text) || parseHex("#1c2733");
  const report = [];
  const gate = (pair, fg, bg, min = 4.5) => {
    const { rgb, adjusted } = ensureContrast(fg, bg, min);
    report.push({
      pair,
      fg: toHex(rgb),
      bg: toHex(bg),
      ratio: Number(contrastRatio(rgb, bg).toFixed(2)),
      min,
      adjusted,
      pass: contrastRatio(rgb, bg) >= min,
    });
    return rgb;
  };

  const darkSurface = rgbToOklch(S).L < 0.5;
  const pO = rgbToOklch(P);

  // Dark layer (header / hero / footer / CTA background): primary
  // stepped to a perceptual dark, not srgb-mixed toward black. The
  // lightness ceiling keeps light primaries (tech teal) dark enough
  // for light text; the floor keeps near-black primaries (catalog)
  // from crushing to pure black.
  const pine = withLightness(P, Math.min(0.44, Math.max(0.2, pO.L * 0.68)), 0.92);
  const pine2 = withLightness(P, Math.min(0.52, Math.max(0.28, pO.L * 0.84)), 0.96);

  // Text on the pine layer: prefer the preset surface (the cream
  // look), fall back to white/black, then gate-step. On light
  // presets this is the surface color unchanged; on tech (dark
  // surface) the old cream-on-pine pair failed badly and now picks
  // a light label instead.
  // Prefer the preset's own family (surface, then text) when it
  // already passes; pure white/black only when neither does.
  const onPinePick = [S, T, WHITE, BLACK].find((rgb) => contrastRatio(rgb, pine) >= 4.5) || WHITE;
  const onPine = gate("on-pine / pine", onPinePick, pine);

  // Button background + label: keep the label in the preset's own
  // light/dark family. If the surface-colored label fails on the
  // primary, step the background (primary-strong) rather than
  // flipping the label to black on a saturated color.
  let primaryStrong = P;
  let onPrimary = S;
  if (contrastRatio(onPrimary, primaryStrong) < 4.5) {
    const stepped = ensureContrast(primaryStrong, onPrimary, 4.5);
    // ensureContrast moves fg away from bg luminance; for a light
    // label on a mid primary that darkens the background — wanted.
    // For a dark label on a light primary it lightens — also wanted.
    primaryStrong = stepped.rgb;
    if (contrastRatio(onPrimary, primaryStrong) < 4.5) {
      onPrimary = contrastRatio(WHITE, primaryStrong) >= contrastRatio(BLACK, primaryStrong) ? WHITE : BLACK;
    }
  }
  report.push({
    pair: "on-primary / primary-strong",
    fg: toHex(onPrimary),
    bg: toHex(primaryStrong),
    ratio: Number(contrastRatio(onPrimary, primaryStrong).toFixed(2)),
    min: 4.5,
    adjusted: toHex(primaryStrong) !== toHex(P) || toHex(onPrimary) !== toHex(S),
    pass: contrastRatio(onPrimary, primaryStrong) >= 4.5,
  });

  // Link / eyebrow color on the page surface.
  const primaryText = gate("primary-text / surface", P, S);

  // Secondary body text: perceptual step from text toward surface,
  // then gated against both surface and card (it sits on both).
  const card = darkSurface ? mixOklch(S, WHITE, 0.1) : mixOklch(S, WHITE, 0.72);
  let muted = mixOklch(T, S, 0.34);
  muted = gate("muted / surface", muted, S);
  muted = gate("muted / card", muted, card);

  // Tinted fills: chroma-capped so a saturated primary (retail) or
  // a saturated surface (nameplate yellow) cannot produce a neon
  // wash. Line is decorative but kept visible (>=1.3:1).
  const cream2 = capChroma(mixOklch(P, S, 0.92), Math.max(0.035, rgbToOklch(S).C));
  let line = capChroma(mixOklch(P, S, 0.8), 0.05);
  line = gate("line / surface", line, S, 1.3);

  // Amber accent doubles as small-label text color, so it is gated
  // like text; hue is preserved, only lightness moves.
  const amber = gate("amber / surface", parseHex("#c98f2e"), S);

  // Body text itself is a fixed preset color — reported, not moved.
  report.push({
    pair: "text / surface (preset fixed)",
    fg: toHex(T),
    bg: toHex(S),
    ratio: Number(contrastRatio(T, S).toFixed(2)),
    min: 4.5,
    adjusted: false,
    pass: contrastRatio(T, S) >= 4.5,
  });

  const pineRgb = [pine.r, pine.g, pine.b].map((v) => Math.round(clamp01(v) * 255)).join(" ");
  return {
    vars: {
      "--sp-pine": toHex(pine),
      "--sp-pine-2": toHex(pine2),
      "--sp-on-pine": toHex(onPine),
      "--sp-primary-strong": toHex(primaryStrong),
      "--sp-on-primary": toHex(onPrimary),
      "--sp-primary-text": toHex(primaryText),
      "--sp-cream-2": toHex(cream2),
      "--sp-card": toHex(card),
      "--sp-muted": toHex(muted),
      "--sp-line": toHex(line),
      "--sp-amber": toHex(amber),
      "--sp-shadow-color": pineRgb,
    },
    report,
  };
}
