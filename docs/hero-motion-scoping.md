# Hero-motion scoping — design note (proposed, shadow telemetry only)

Status: probe records `scope` telemetry (data-hero/.sp-hero/first-section + scoped declared counts); gate semantics unchanged until shadow data justifies enforcement. Full design from gpt-6.3-astra max review 2026-12-22:

# Design

The probe should separate three questions:

1. **Which visible area is the hero?**
2. **Which things inside that area are legitimate motion targets?**
3. **Did a legitimate target visibly change over time?**

A declaration or a pixel change alone should never prove hero motion. A running animation can be inert, and a changing pixel can belong to a caret or marquee. The in-page function below resolves the first two questions and returns geometry and animation inventory. Playwright and the CDP service capture the same scheduled frames and apply the same pixel rule to the returned target regions.

A browser page cannot capture its own cross-browser screenshots without adding a capture mechanism. Keeping capture in the host and the plan in one self-contained page function lets both services share the exact same DOM logic.

## Scope selection and confidence

Use this fallback chain in order:

| Priority | Scope source | Confidence | Rule |
|---|---|---:|---|
| 1 | Unique visible `[data-hero]` | High | Collapse nested markers to the outermost marker. Multiple disjoint visible markers are ambiguous. |
| 2 | Unique visible `.sp-hero` | High | Same ambiguity rule. This handles existing generated sites. |
| 3 | Structural and visual heuristic | Medium | Select one credible top block in `main`, using position, size, and contained media/background evidence. |
| 4 | Whole first viewport | Low | Diagnostic fallback only. It may produce telemetry and a visual diff, but it cannot produce an enforced `moving` result. |
| — | Conflicting markers, weak heuristic, or too-small scope | None | Return `inconclusive`; do not widen to the viewport to obtain a pass. |

For unknown Next.js or Payload class names, the heuristic looks at the first visible direct content blocks in `main` and the largest visible visual surfaces they contain. It recognizes media elements and CSS backgrounds without relying on class names. It accepts a unique candidate only when its score is strong and separated from the next candidate.

The first viewport fallback is deliberately weak. It preserves visibility into legacy behavior during migration, while preventing a header animation from proving that an unscoped hero moves.

## Motion declarations and evidence targets

Count declarations separately from visual evidence.

- Count CSS animations, CSS transitions, and WAAPI animations returned by `getAnimations()`. Keep `running`, `pending`, `paused`, and `finished` separate.
- Keep the effect target and `KeyframeEffect.pseudoElement`, so `::before`, `::after`, and other pseudo targets are recorded.
- Inspect keyframe property names. `background-*`, `mask-*`, and custom properties count; a custom property may drive a background through `var()`.
- Read computed `animation-name` on elements and pseudos as a declaration fallback, including paused CSS declarations that do not have a useful active instance.
- Record visible video playback separately. `video.paused === false` is a declaration of activity, not proof that its displayed frames change.
- Count declarations on the hero scope and descendants. Keep out-of-scope declarations as diagnostics only.
- Include open shadow roots when walking the DOM. Closed shadow roots and cross-origin iframe internals cannot be inspected; pixel changes in their visible area can still be detected if the containing hero is scoped.

Eligible visual evidence targets are visible, sufficiently large `video`, `canvas`, `img`, `svg`, `[role=img]`, element backgrounds, and large pseudo-element backgrounds. This includes `.sp-hero-media img` and a broad `.sp-hero-banner::before` gradient or image. A small animated `div`, icon, caret, or pseudo-element is not itself an eligible target.

For a generic animated wrapper, allow the wrapper’s declaration to be associated with a contained eligible visual surface. Compare pixels in that surface’s region, not in the wrapper’s whole hero rectangle. Text-only moving elements such as marquees are incidental by default. A future generator contract can mark an intended target explicitly, but the area and pixel rules still apply.

The default meaning is **visible hero composition moves**. A large hero background drift can therefore count even when a video layered over it is static. If a particular video must move, the page needs an explicit target contract; heuristics cannot infer that semantic requirement reliably.

## Region and pixel policy

The diff region comes from the selected hero scope, never from the union of animated elements. The target regions come from eligible visual surfaces inside that scope.

- Use CSS pixel coordinates from `getBoundingClientRect()`.
- Clip the selected scope to the viewport, inflate it by `clamp(0.015 × min(viewportWidth, viewportHeight), 8px, 24px)`, then clip to the viewport again.
- Require the clipped scope to be at least `min(160px, viewportWidth)` wide, `min(90px, viewportHeight)` high, and at least 4% of viewport area.
- If it is smaller, return `inconclusive-small-scope`. Do not substitute the whole viewport.
- Compare each eligible target independently. Mask visible text-only overlays and controls that overlap a target, so a moving headline or button cannot create evidence for a frozen image beneath it.
- The broad scope region is useful for review and diagnosis. Only a target-region diff can prove movement.

Suggested initial sampling schedule is `0, 730, 1680, 3010, 4890` ms. It gives slow 26-second drift a useful observation window and avoids the most obvious periodic sampling aliases. Compare each of the four adjacent frame pairs. A pair is changed when pixels with maximum RGB channel delta of at least 4/255 cover at least `max(256 pixels, 0.5% of target area)` and occupy at least four 16×16 tiles. Require two changed pairs for a target to count as moving.

These thresholds should be checked against shadow data before enforcement. The tile and area requirements suppress isolated blink pixels and tiny moving dots; target selection and masks handle larger incidental elements.

## Result states and fail-closed behavior

Return one of these outcomes after combining the plan with pixel observations:

- **`moving`**: High or medium confidence, eligible target, and target-region pixel rule passes.
- **`static`**: High or medium confidence, no required motion, and no eligible moving declaration or visible change. This is a valid result for a static hero, including a static canvas illustration.
- **`unverified`**: A qualifying target has an active declaration or playing video, but no visible change passes the pixel rule. In strict required-motion mode, this fails.
- **`inconclusive`**: Ambiguous scope, low-confidence viewport fallback, unstable scope, inaccessible target details, or region below minimum.
- **`failed`**: Motion is explicitly required and no eligible target shows visible motion.

In automatic mode, a visible active animation on an eligible target or a playing visible video makes motion expected. A page with no such source and no visible change is `static`. When `prefers-reduced-motion: reduce` is active, hidden animation sources are ignored; the page is treated as not requiring motion unless an explicit test policy overrides that behavior.

“Fail closed” means an inconclusive result cannot become a motion pass. Keep `inconclusive` distinct from `failed` in reports so a missing scope does not get mislabeled as a frozen hero.

## Self-contained in-page pseudocode

This function returns a JSON-serializable plan. It uses browser DOM APIs only and can be passed to either service’s page evaluation call. The host captures the frames, applies the pixel rule above, and combines the result with this plan.

```js
function heroMotionProbePlan(options = {}) {
  const W = window.innerWidth;
  const H = window.innerHeight;
  const viewport = { x: 0, y: 0, width: W, height: H };
  const viewportArea = W * H;
  const reduceMotion =
    window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;

  const MIN_WIDTH = Math.min(160, W);
  const MIN_HEIGHT = Math.min(90, H);
  const MIN_AREA = 0.04 * viewportArea;
  const padding = Math.max(8, Math.min(24, 0.015 * Math.min(W, H)));

  function intersect(a, b) {
    const x1 = Math.max(a.x, b.x);
    const y1 = Math.max(a.y, b.y);
    const x2 = Math.min(a.x + a.width, b.x + b.width);
    const y2 = Math.min(a.y + a.height, b.y + b.height);
    if (x2 <= x1 || y2 <= y1) return null;
    return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
  }

  function inflate(r, p) {
    return {
      x: r.x - p,
      y: r.y - p,
      width: r.width + 2 * p,
      height: r.height + 2 * p
    };
  }

  function rawRect(el) {
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  }

  function visibleRect(el) {
    if (!el || el.nodeType !== 1) return null;

    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (
        s.display === "none" ||
        s.visibility === "hidden" ||
        Number(s.opacity) < 0.05 ||
        s.contentVisibility === "hidden"
      ) return null;
    }

    let r = rawRect(el);
    if (r.width <= 0 || r.height <= 0) return null;
    r = intersect(r, viewport);
    if (!r) return null;

    // Apply clipping ancestors conservatively.
    for (let n = el.parentElement; n && n.nodeType === 1; n = n.parentElement) {
      const s = getComputedStyle(n);
      const clipsX = /^(hidden|clip|scroll|auto)$/.test(s.overflowX);
      const clipsY = /^(hidden|clip|scroll|auto)$/.test(s.overflowY);
      if (!clipsX && !clipsY) continue;

      const a = rawRect(n);
      const clip = {
        x: clipsX ? a.x : r.x,
        y: clipsY ? a.y : r.y,
        width: clipsX ? a.width : r.width,
        height: clipsY ? a.height : r.height
      };
      r = intersect(r, clip);
      if (!r) return null;
    }
    return r;
  }

  function area(r) {
    return r ? r.width * r.height : 0;
  }

  function walkOpenRoots(root) {
    const out = [];
    function visit(currentRoot) {
      for (const el of currentRoot.querySelectorAll("*")) {
        out.push(el);
        if (el.shadowRoot) visit(el.shadowRoot);
      }
    }
    visit(root);
    return out;
  }

  const all = walkOpenRoots(document);
  const allWithDocument = [document.documentElement, ...all];

  function keyFor(el) {
    const parts = [];
    let n = el;
    while (n && n.nodeType === 1 && n !== document.documentElement) {
      const parent = n.parentElement;
      if (!parent) break;
      const index = Array.prototype.indexOf.call(parent.children, n);
      parts.push(`${n.tagName.toLowerCase()}:${index}`);
      n = parent;
    }
    return parts.reverse().join("/");
  }

  function outermostUnique(nodes) {
    const unique = [...new Set(nodes)];
    return unique.filter(
      n => !unique.some(other => other !== n && other.contains(n))
    );
  }

  function visible(nodes) {
    return nodes.filter(n => visibleRect(n));
  }

  function isUiOrPageChrome(el) {
    const tag = el.tagName.toLowerCase();
    const role = (el.getAttribute("role") || "").toLowerCase();
    const position = getComputedStyle(el).position;
    return (
      /^(header|nav|footer|aside)$/.test(tag) ||
      /^(banner|navigation|contentinfo)$/.test(role) ||
      position === "fixed" ||
      position === "sticky"
    );
  }

  function pseudoInfo(el, pseudo) {
    const s = getComputedStyle(el, pseudo);
    if (!s || s.display === "none" || s.content === "none" || s.content === "normal") {
      return null;
    }

    // Pseudo-element geometry is not exposed directly. Use the owner box for
    // auto/inset sizing and computed width/height when both are definite.
    const owner = visibleRect(el);
    if (!owner) return null;

    const width = parseFloat(s.width);
    const height = parseFloat(s.height);
    let box = owner;
    if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
      box = {
        x: owner.x + (parseFloat(s.left) || 0),
        y: owner.y + (parseFloat(s.top) || 0),
        width,
        height
      };
      box = intersect(box, owner) || box;
    }

    return {
      key: `${keyFor(el)}${pseudo}`,
      owner: el,
      pseudo,
      rect: box,
      backgroundImage: s.backgroundImage,
      content: s.content
    };
  }

  function hasBackgroundImage(el) {
    return getComputedStyle(el).backgroundImage !== "none";
  }

  function isMediaElement(el) {
    const tag = el.tagName.toLowerCase();
    return /^(video|canvas|img|svg)$/.test(tag) ||
      el.getAttribute("role") === "img" ||
      el.hasAttribute("data-hero-motion-target");
  }

  function surfacesInside(root, rootRect) {
    const candidates = [];

    for (const el of [root, ...all.filter(n => root.contains(n))]) {
      const r = visibleRect(el);
      if (!r || !intersect(r, rootRect)) continue;

      if (isMediaElement(el)) {
        candidates.push({
          key: keyFor(el),
          kind: el.tagName.toLowerCase(),
          owner: el,
          pseudo: null,
          rect: r
        });
      }

      if (hasBackgroundImage(el)) {
        candidates.push({
          key: `${keyFor(el)}::background`,
          kind: "background",
          owner: el,
          pseudo: null,
          rect: r
        });
      }

      for (const pseudo of ["::before", "::after", "::marker"]) {
        const p = pseudoInfo(el, pseudo);
        if (p && p.backgroundImage !== "none") {
          candidates.push({
            key: p.key,
            kind: "pseudo-background",
            owner: el,
            pseudo,
            rect: p.rect
          });
        }
      }
    }

    // Picture and SVG wrappers can duplicate their visible child surface.
    const largest = Math.max(0, ...candidates.map(c => area(c.rect)));
    const minTargetArea = Math.max(160 * 90, 0.05 * area(rootRect));
    return candidates
      .filter(c => area(c.rect) >= minTargetArea && area(c.rect) >= 0.70 * largest)
      .sort((a, b) => area(b.rect) - area(a.rect))
      .slice(0, 4);
  }

  function topVisibleBlocks(main) {
    const children = [...main.children].filter(el => {
      if (!visibleRect(el) || isUiOrPageChrome(el)) return false;
      return /^(section|article|div)$/.test(el.tagName.toLowerCase());
    });
    return children;
  }

  function visualAreaIn(block) {
    const r = visibleRect(block);
    if (!r) return 0;
    let largest = 0;

    for (const el of [block, ...all.filter(n => block.contains(n))]) {
      const er = visibleRect(el);
      if (!er) continue;
      if (isMediaElement(el) || hasBackgroundImage(el)) {
        largest = Math.max(largest, area(er));
      }
      for (const pseudo of ["::before", "::after"]) {
        const p = pseudoInfo(el, pseudo);
        if (p && p.backgroundImage !== "none") {
          largest = Math.max(largest, area(p.rect));
        }
      }
    }
    return largest;
  }

  function structuralChoice() {
    const mains = visible(all.filter(el => el.tagName.toLowerCase() === "main"));
    const main = mains.length === 1 ? mains[0] : null;
    if (!main) return null;

    const blocks = topVisibleBlocks(main);
    const ranked = blocks.map((el, index) => {
      const r = visibleRect(el);
      const a = area(r);
      const largeVisual = visualAreaIn(el) >= 0.06 * viewportArea;
      let score = 0;

      if (/^(section|article)$/.test(el.tagName.toLowerCase())) score += 3;
      if (index === 0) score += 2;
      if (r.width >= 0.55 * W) score += 2;
      if (a >= 0.12 * viewportArea) score += 2;
      if (r.y <= 0.40 * H) score += 2;
      if (largeVisual) score += 3;
      if (isUiOrPageChrome(el)) score -= 4;

      return { el, score, r, largeVisual };
    }).sort((a, b) => b.score - a.score);

    if (!ranked.length) return null;
    if (ranked[0].score < 7) return null;
    if (ranked[1] && ranked[0].score - ranked[1].score < 2) return null;
    return ranked[0].el;
  }

  const marked = outermostUnique(visible(all.filter(el => el.hasAttribute("data-hero"))));
  const spHero = outermostUnique(visible(all.filter(el => el.classList.contains("sp-hero"))));

  let scope = null;
  let confidence = "none";
  let reason = "no-credible-hero-scope";

  if (marked.length === 1) {
    scope = marked[0];
    confidence = "high";
    reason = "data-hero";
  } else if (marked.length > 1) {
    return {
      version: 2,
      status: "inconclusive",
      confidence: "none",
      reason: "multiple-disjoint-data-hero-scopes",
      reduceMotion
    };
  } else if (spHero.length === 1) {
    scope = spHero[0];
    confidence = "high";
    reason = "sp-hero";
  } else if (spHero.length > 1) {
    return {
      version: 2,
      status: "inconclusive",
      confidence: "none",
      reason: "multiple-disjoint-sp-hero-scopes",
      reduceMotion
    };
  } else {
    scope = structuralChoice();
    if (scope) {
      confidence = "medium";
      reason = "structural-visual-heuristic";
    }
  }

  const scopeRect = scope ? visibleRect(scope) : viewport;
  const lowConfidenceViewportFallback = !scope;
  if (!scope) {
    confidence = "low";
    reason = "first-viewport-diagnostic-fallback";
  }

  const paddedRegion = intersect(inflate(scopeRect, padding), viewport);
  const minimumSatisfied =
    paddedRegion &&
    paddedRegion.width >= MIN_WIDTH &&
    paddedRegion.height >= MIN_HEIGHT &&
    area(paddedRegion) >= MIN_AREA;

  if (!minimumSatisfied) {
    return {
      version: 2,
      status: "inconclusive",
      confidence,
      reason: "inconclusive-small-scope",
      scopeKey: scope ? keyFor(scope) : null,
      scopeRect,
      region: paddedRegion,
      reduceMotion
    };
  }

  const surfaces = scope ? surfacesInside(scope, scopeRect) : [];
  const targets = surfaces.map(s => ({
    key: s.key,
    kind: s.kind,
    pseudo: s.pseudo,
    rect: intersect(s.rect, paddedRegion)
  })).filter(t => t.rect);

  function insideScope(target) {
    if (!target || target.nodeType !== 1) return false;
    if (!scope) return !!visibleRect(target);
    return target === scope || scope.contains(target);
  }

  const animations = new Set();
  const roots = scope
    ? [scope, ...all.filter(el => scope.contains(el) && el.shadowRoot).map(el => el.shadowRoot)]
    : [document];

  for (const root of roots) {
    try {
      for (const a of root.getAnimations({ subtree: true })) animations.add(a);
    } catch (_) {
      try {
        for (const a of root.getAnimations()) animations.add(a);
      } catch (_) {}
    }
  }

  const declarations = [];
  for (const animation of animations) {
    const effect = animation.effect;
    const target = effect && effect.target;
    if (!insideScope(target)) continue;

    let properties = [];
    try {
      properties = [...new Set(
        effect.getKeyframes().flatMap(frame => Object.keys(frame))
      )];
    } catch (_) {}

    const state = animation.playState || "unknown";
    const rate = Number(animation.playbackRate || 0);
    const active = (state === "running" || state === "pending") && rate !== 0;
    const pseudo = effect && effect.pseudoElement
      ? effect.pseudoElement
      : null;
    const ctor = animation.constructor && animation.constructor.name;
    const kind =
      ctor === "CSSAnimation" ? "css-animation" :
      ctor === "CSSTransition" ? "css-transition" :
      "waapi";

    declarations.push({
      targetKey: keyFor(target),
      pseudo,
      kind,
      state,
      active,
      properties,
      backgroundRelated: properties.some(p =>
        /^(background|mask)/i.test(p) || p.startsWith("--")
      )
    });
  }

  // Computed-style fallback preserves CSS declarations that have no useful
  // Animation instance, including pseudo-element animation names.
  const declarationFallbacks = [];
  if (scope) {
    for (const el of [scope, ...all.filter(n => scope.contains(n))]) {
      for (const pseudo of [null, "::before", "::after", "::marker"]) {
        let s;
        try {
          s = getComputedStyle(el, pseudo);
        } catch (_) {
          continue;
        }
        const names = (s.animationName || "none")
          .split(",")
          .map(x => x.trim())
          .filter(x => x && x !== "none");
        for (const name of names) {
          declarationFallbacks.push({
            targetKey: keyFor(el),
            pseudo,
            kind: "computed-css-animation",
            name,
            state: s.animationPlayState || "unknown",
            duration: s.animationDuration || "0s"
          });
        }
      }
    }
  }

  const videos = [];
  if (scope) {
    for (const el of [scope, ...all.filter(n => scope.contains(n))]) {
      if (el.tagName.toLowerCase() !== "video") continue;
      if (!visibleRect(el)) continue;
      videos.push({
        key: keyFor(el),
        playing: !el.paused && !el.ended && el.playbackRate !== 0,
        currentTime: Number.isFinite(el.currentTime) ? el.currentTime : null,
        readyState: el.readyState
      });
    }
  }

  const overlayMasks = [];
  if (scope) {
    const overlays = [scope, ...all.filter(n => scope.contains(n))];
    for (const el of overlays) {
      const tag = el.tagName.toLowerCase();
      const role = (el.getAttribute("role") || "").toLowerCase();
      const ui = /^(a|button|input|select|textarea)$/.test(tag) ||
        /^(button|marquee)$/.test(role) ||
        el.isContentEditable;
      const textOverlay =
        !!el.textContent.trim() &&
        /^(absolute|fixed|sticky)$/.test(getComputedStyle(el).position);

      if (!ui && !textOverlay) continue;
      const r = visibleRect(el);
      if (!r) continue;
      for (const target of targets) {
        const overlap = intersect(r, target.rect);
        if (overlap) overlayMasks.push(overlap);
      }
    }
  }

  const qualifyingActiveDeclarations = declarations.filter(d => d.active);
  const playingVideo = videos.some(v => v.playing);
  const expectedMotion =
    options.expectedMotion === "required" ? "required" :
    options.expectedMotion === "optional" ? "optional" :
    (qualifyingActiveDeclarations.length || playingVideo) ? "auto-expected" : "optional";

  return {
    version: 2,
    status: lowConfidenceViewportFallback ? "inconclusive" : "pending-pixel-check",
    confidence,
    reason,
    scopeKey: scope ? keyFor(scope) : null,
    scopeRect,
    region: paddedRegion,
    minimumSatisfied: true,
    lowConfidenceViewportFallback,
    reduceMotion,
    targets,
    overlayMasks,
    declarations,
    declarationFallbacks,
    videos,
    expectedMotion
  };
}
```

The host should re-run the function before each capture. If the selected scope key or confidence changes, or the scope moves materially while loading, return `inconclusive-unstable-scope`. Use the returned target rectangles and masks for per-target comparisons; do not aggregate changed pixels across all targets before applying the area threshold.

## False-pass and false-fail cases

| Case | Risk | Mitigation and expected result |
|---|---|---|
| Animated header above a frozen hero | False pass under viewport-wide declaration counting | Header is outside the selected hero scope. A viewport fallback is low confidence and cannot pass enforcement. |
| Small caret, icon, or animated dot in the hero | False pass from a few changed pixels | Small elements are not eligible visual targets; pixel area and tile thresholds add a second filter. |
| Marquee moves over a frozen hero video | False pass if all hero pixels are aggregated | Text-only movement is incidental. Compare the video or other large visual targets independently and mask overlapping text/control boxes. |
| Large hero background drifts behind a frozen video | Could appear to be a false pass if the intended contract is “video must move” | Under the default composition contract, a broad visible hero background drift is valid motion. If the video itself must move, mark the video as the required target in a generator contract. |
| `.sp-hero-banner::before` has a broad gradient drift | False fail if pseudo animations are missed | Inventory `getAnimations()` targets and pseudo-element names; include large pseudo backgrounds as targets. |
| Image drifts slowly over 26 seconds, scale 1.02 to 1.09 | False fail with short or aliased samples | Sample across 4.89 seconds at irregular offsets, use low per-pixel delta, and check the image target itself. Confirm thresholds against shadow data. |
| Subtle gradient changes only a few color values | False fail with a large color-delta threshold | Use delta 4/255 across a meaningful area and require two changed intervals. Broad low-amplitude drift can pass. |
| Static canvas illustration | False fail if the probe assumes every canvas is animated | A stable canvas with no required motion returns `static`. A canvas that redraws visibly can pass via pixel evidence without CSS declarations. |
| Reduced-motion CSS hides a video and shows a static fallback | False fail if hidden video playback is counted | Exclude non-visible elements and report `reduceMotion`; hidden video is not an expected source. |
| Video is playing but repeats an identical frame | False pass from `paused === false` | Playback is declaration telemetry only. The video target must also pass the pixel rule. |
| GIF or JS-driven canvas has no CSS/WAAPI declarations | False fail if declarations are required | Pixel evidence on an eligible image or canvas target is sufficient. Declarations explain the result but do not gate it. |
| Scope is unknown or multiple hero candidates are visible | False pass from selecting the first animated thing | Return `inconclusive`; first viewport is diagnostic-only. |
| A page intentionally adds a full-size animated gradient to fool the probe | Possible semantic false pass | A DOM and pixel probe cannot determine author intent. Treat broad hero-surface motion as valid composition motion, or require a generator-defined target when a specific media layer must move. |

## Migration and enforcement

Run the legacy and new rules in shadow mode on the **same captured frames**. That makes differences attributable to scope and evidence rules instead of timing differences between runs.

Record these metrics by site, viewport, and reduced-motion setting:

- Legacy result versus new result, including the disagreement category.
- Scope source, confidence, and selected scope area as a percentage of viewport.
- Target types and areas; active, paused, pending, and finished declarations; pseudo/background counts; visible video playback.
- Changed-pixel coverage and changed tile count per target and interval.
- Counts for `moving`, `static`, `unverified`, and `inconclusive`, with reasons.
- Manually adjudicated false passes and false fails among disagreements.

Enforce in stages:

1. **Shadow:** No gating. Review a representative set of disagreements, including slow drift, pseudo backgrounds, static canvases, reduced-motion pages, and hero videos with overlays.
2. **High confidence:** Enforce unique `[data-hero]` and `.sp-hero` scopes. `static` passes when motion is optional; `unverified` fails only when motion is required or a qualifying active target made it expected.
3. **Medium confidence:** Enforce the structural heuristic after disagreement review shows acceptable false-fail rates. Keep low-confidence viewport results diagnostic-only.
4. **Generator contract:** Add `[data-hero]` for scope and, where necessary, `[data-hero-motion-target]` plus an explicit required/optional motion setting. Keep size and pixel checks so a marker on a dot cannot establish motion by itself.

A practical rollout gate is: all known design cases above have an adjudicated result, at least two consecutive releases of shadow data have been reviewed, and the remaining high/medium-confidence disagreements are explained. If the generator’s output still frequently lands in the low-confidence fallback, fix the heuristic or add the scope marker before enabling broad enforcement.