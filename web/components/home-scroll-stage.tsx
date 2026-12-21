"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import {
  motion,
  useMotionValue,
  useMotionValueEvent,
  useScroll,
  useTransform,
  type MotionValue,
} from "motion/react";
import { cubicBezier } from "motion";
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  Pause,
  Play,
} from "lucide-react";

import { cn } from "@/lib/utils";

const COMPACT_QUERY =
  "(max-width: 767px), (orientation: portrait)";

const DEMO_URL = "https://lanfeng.atcode.asia/";

const HERO_DESCRIPTION =
  "上传材料，AI 生成可预览的网站；预览不等于上线，首次公开发布前需开通托管服务。";

const HERO_POINTS = [
  "开通托管后发布",
  "不编造事实",
  "自带后台 + AI 助手",
] as const;

const SECTION_EASE = cubicBezier(0.22, 1, 0.36, 1);

type LayoutMode = "static" | "desktop" | "mobile";

type InteractionPhase =
  | "hero"
  | "video"
  | "workbench"
  | "collage"
  | "demo";

type ViewportMetrics = {
  height: number;
  maxScroll: number;
};

type HomeMotionState = {
  mode: LayoutMode;
  pageY: MotionValue<number>;
  viewport: MotionValue<ViewportMetrics>;
};

type StageProps = {
  animated: boolean;
  headerRef: RefObject<HTMLDivElement | null>;
  children: ReactNode;
};

type SceneProps = {
  mode: LayoutMode;
  progress: MotionValue<number>;
  phase: InteractionPhase;
};

export type RevealRange = readonly [
  start: number,
  end: number,
  distance: number,
  initialScale?: number,
];

type RevealProps = {
  children: ReactNode;
  range?: RevealRange;
  mobile?: RevealRange;
  className?: string;
  innerClassName?: string;
};

const HomeMotionContext = createContext<HomeMotionState | null>(null);

const RevealProgressContext =
  createContext<MotionValue<number> | null>(null);

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function linear(value: number, start: number, end: number): number {
  return clamp01((value - start) / (end - start));
}

function smoothstep(value: number, start: number, end: number): number {
  const t = linear(value, start, end);
  return t * t * (3 - 2 * t);
}

function mix(from: number, to: number, amount: number): number {
  return from + (to - from) * amount;
}

function getInteractionPhase(value: number): InteractionPhase {
  if (value < 0.108) return "hero";
  if (value < 0.25) return "video";
  if (value < 0.4) return "workbench";
  if (value < 0.95) return "collage";
  return "demo";
}

function useInteractionPhase(
  progress: MotionValue<number>,
): InteractionPhase {
  const subscribe = useCallback(
    (notify: () => void) => progress.on("change", notify),
    [progress],
  );

  const getSnapshot = useCallback(
    () => getInteractionPhase(progress.get()),
    [progress],
  );

  return useSyncExternalStore(
    subscribe,
    getSnapshot,
    () => getInteractionPhase(0),
  );
}

function useHomeMotion(): HomeMotionState {
  const context = useContext(HomeMotionContext);

  if (!context) {
    throw new Error("SectionReveal must be inside HomeScrollStage.");
  }

  return context;
}

/**
 * 外层保持正常布局，内层仅动画 transform 和 opacity。
 * 嵌套的 SectionReveal 继承父级 q，适合平台格和入口预览。
 */
export function SectionReveal({
  children,
  range = [0, 0.55, 16],
  mobile,
  className,
  innerClassName,
}: RevealProps) {
  const { mode, pageY, viewport } = useHomeMotion();
  const inheritedProgress = useContext(RevealProgressContext);

  const anchorRef = useRef<HTMLDivElement>(null);
  const anchorTop = useMotionValue(0);

  const enabled = mode !== "static";

  const [start, end, distance, initialScale = 1] =
    mode === "mobile" && mobile ? mobile : range;

  useLayoutEffect(() => {
    if (!enabled || inheritedProgress) return;

    const anchor = anchorRef.current;
    if (!anchor) return;

    function measure() {
      if (!anchor) return;

      anchorTop.set(
        anchor.getBoundingClientRect().top + window.scrollY,
      );
    }

    measure();

    return viewport.on("change", measure);
  }, [anchorTop, enabled, inheritedProgress, viewport]);

  const localProgress = useTransform(() => {
    const y = pageY.get();
    const top = anchorTop.get();
    const { height, maxScroll } = viewport.get();

    if (!enabled || height <= 0 || maxScroll <= 0) return 1;

    // 正常区间为元素顶部从视口 92% 移至 50%。
    // 页面末尾空间不足时，以最大可滚动位置作为完成点。
    const finish = Math.min(top - height * 0.5, maxScroll);
    const begin = Math.min(top - height * 0.92, finish - 1);

    return linear(y, begin, finish);
  });

  const q = inheritedProgress ?? localProgress;

  const amount = useTransform(q, (value) => {
    if (!enabled) return 1;
    return SECTION_EASE(linear(value, start, end));
  });

  const transform = useTransform(amount, (value) => {
    if (!enabled || value >= 0.99999) return "none";

    const y = distance * (1 - value);
    const scale = mix(initialScale, 1, value);

    return `translateY(${y}px) scale(${scale})`;
  });

  return (
    <div
      ref={anchorRef}
      className={cn("min-w-0", className)}
    >
      <motion.div
        className={cn("sa-reveal", innerClassName)}
        style={{
          opacity: amount,
          transform,
        }}
      >
        <RevealProgressContext.Provider value={q}>
          {children}
        </RevealProgressContext.Provider>
      </motion.div>
    </div>
  );
}

type ScrollDriverProps = {
  progress: MotionValue<number>;
  pageY: MotionValue<number>;
  viewport: MotionValue<ViewportMetrics>;
  rootRef: RefObject<HTMLDivElement | null>;
  restoredRef: RefObject<boolean>;
};

/**
 * 独立测量轨道与 sticky 同起点。
 *
 * offset 为 start start / end end。
 * 测量轨道高度 = 外层高度 - 100svh + 布局视口高度。
 * 因此浏览器工具栏改变布局视口时，固定滚动距离仍为
 * 桌面 250svh、移动 150svh。
 */
function ScrollDriver({
  progress,
  pageY,
  viewport,
  rootRef,
  restoredRef,
}: ScrollDriverProps) {
  const targetRef = useRef<HTMLDivElement>(null);

  const { scrollY, scrollYProgress } = useScroll({
    target: targetRef,
    offset: ["start start", "end end"],
  });

  useMotionValueEvent(scrollYProgress, "change", (value) => {
    progress.set(clamp01(value));
  });

  useMotionValueEvent(scrollY, "change", (value) => {
    pageY.set(value);
  });

  useLayoutEffect(() => {
    const target = targetRef.current;
    const root = rootRef.current;

    if (!target || !root) return;

    let frame = 0;
    let disposed = false;

    function measure() {
      if (disposed || !target) return;

      const height = document.documentElement.clientHeight;
      const targetHeight = `calc(100% - 100svh + ${height}px)`;

      if (target.style.height !== targetHeight) {
        target.style.height = targetHeight;
      }

      const bounds = target.getBoundingClientRect();
      const travel = Math.max(1, bounds.height - height);

      progress.set(clamp01(-bounds.top / travel));
      pageY.set(window.scrollY);

      viewport.set({
        height,
        maxScroll: Math.max(
          0,
          document.documentElement.scrollHeight - height,
        ),
      });
    }

    function scheduleMeasure() {
      if (disposed) return;

      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(measure);
    }

    function restore() {
      measure();
      scheduleMeasure();
    }

    measure();

    if (!restoredRef.current) {
      restoredRef.current = true;

      const hash = window.location.hash.slice(1);
      const navigation = performance.getEntriesByType(
        "navigation",
      )[0] as PerformanceNavigationTiming | undefined;

      if (
        hash &&
        (window.scrollY === 0 || navigation?.type === "navigate")
      ) {
        const destination = document.getElementById(hash);

        if (destination && root.contains(destination)) {
          destination.scrollIntoView({
            block: "start",
            behavior: "instant",
          });

          measure();
        }
      }
    }

    scheduleMeasure();

    const observer = new ResizeObserver(scheduleMeasure);

    observer.observe(root);
    observer.observe(document.body);

    if (target.parentElement) {
      observer.observe(target.parentElement);
    }

    window.addEventListener("resize", scheduleMeasure);
    window.addEventListener("pageshow", restore);
    window.addEventListener("hashchange", scheduleMeasure);
    window.addEventListener("load", scheduleMeasure);

    void document.fonts.ready.then(() => {
      if (!disposed) scheduleMeasure();
    });

    return () => {
      disposed = true;

      window.cancelAnimationFrame(frame);
      observer.disconnect();

      window.removeEventListener("resize", scheduleMeasure);
      window.removeEventListener("pageshow", restore);
      window.removeEventListener("hashchange", scheduleMeasure);
      window.removeEventListener("load", scheduleMeasure);
    };
  }, [pageY, progress, restoredRef, rootRef, viewport]);

  return (
    <div
      ref={targetRef}
      aria-hidden="true"
      className="sa-scroll-target"
    />
  );
}

function HeroBackground({
  mode,
  progress,
  phase,
}: SceneProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const manuallyPaused = useRef(false);
  const withinVideoRange = useRef(true);

  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);

  const animated = mode !== "static";
  const mobile = mode === "mobile";
  const mounted = animated && !failed;

  const canControl =
    mounted && (phase === "hero" || phase === "video");

  const backgroundOpacity = useTransform(progress, (value) => {
    if (!animated) return 1;
    return 1 - linear(value, 0.16, 0.38);
  });

  const backgroundTransform = useTransform(progress, (value) => {
    if (!animated) return "none";

    const t = smoothstep(value, 0.05, 0.38);
    const scale = mix(1, mobile ? 1.035 : 1.055, t);

    return `translateY(${-1.8 * t}svh) scale(${scale})`;
  });

  const controlOpacity = useTransform(progress, (value) => {
    return 1 - linear(value, 0.24, 0.32);
  });

  const syncPlayback = useCallback(() => {
    const video = videoRef.current;
    const value = progress.get();

    if (value >= 0.3) {
      withinVideoRange.current = false;
    } else if (value <= 0.25) {
      withinVideoRange.current = true;
    }

    if (!video) return;

    const shouldPlay =
      mounted &&
      withinVideoRange.current &&
      !manuallyPaused.current &&
      !document.hidden;

    if (!shouldPlay) {
      if (!video.paused) video.pause();
      return;
    }

    if (video.paused) {
      void video.play().catch(() => {
        // 自动播放受限时保留海报与手动播放入口。
        if (videoRef.current === video && video.paused) {
          setPlaying(false);
        }
      });
    }
  }, [mounted, progress]);

  useMotionValueEvent(progress, "change", (value) => {
    if (
      (value >= 0.3 && withinVideoRange.current) ||
      (value <= 0.25 && !withinVideoRange.current)
    ) {
      syncPlayback();
    }
  });

  useEffect(() => {
    if (!mounted) return;

    const video = videoRef.current;

    syncPlayback();

    document.addEventListener("visibilitychange", syncPlayback);
    window.addEventListener("pageshow", syncPlayback);

    function pauseForPageHide() {
      video?.pause();
    }

    window.addEventListener("pagehide", pauseForPageHide);

    return () => {
      document.removeEventListener(
        "visibilitychange",
        syncPlayback,
      );

      window.removeEventListener("pageshow", syncPlayback);
      window.removeEventListener("pagehide", pauseForPageHide);

      video?.pause();
    };
  }, [mounted, syncPlayback]);

  function togglePlayback() {
    const video = videoRef.current;

    if (!video || !canControl) return;

    manuallyPaused.current = !video.paused;
    syncPlayback();
  }

  const controlLabel = playing
    ? "暂停背景视频"
    : "播放背景视频";

  return (
    <>
      <motion.div
        aria-hidden="true"
        className="sa-environment"
        style={{ opacity: backgroundOpacity }}
      >
        <motion.div
          className="sa-film"
          style={{ transform: backgroundTransform }}
        >
          {mounted && (
            <video
              ref={videoRef}
              muted
              loop
              playsInline
              preload="metadata"
              poster={mobile ? "/hero-poster-portrait.jpg" : "/hero-poster.jpg"}
              src={mobile ? "/hero-portrait.mp4" : "/hero.mp4"}
              tabIndex={-1}
              onPlaying={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onError={() => {
                setPlaying(false);
                setFailed(true);
              }}
              className="absolute inset-0 h-full w-full object-cover object-center"
            />
          )}
        </motion.div>

        <div className="sa-film-mask" />
      </motion.div>

      {mounted && (
        <motion.button
          type="button"
          aria-label={controlLabel}
          title={controlLabel}
          disabled={!canControl}
          tabIndex={canControl ? 0 : -1}
          onClick={togglePlayback}
          className="sa-video-control"
          style={{
            opacity: controlOpacity,
            pointerEvents: canControl ? "auto" : "none",
          }}
        >
          {playing ? (
            <Pause
              aria-hidden="true"
              className="size-4 fill-current"
              strokeWidth={1.5}
            />
          ) : (
            <Play
              aria-hidden="true"
              className="ml-0.5 size-4 fill-current"
              strokeWidth={1.5}
            />
          )}
        </motion.button>
      )}
    </>
  );
}

type HeroProps = SceneProps & {
  heroRef: RefObject<HTMLDivElement | null>;
};

function Hero({
  mode,
  progress,
  phase,
  heroRef,
}: HeroProps) {
  const animated = mode !== "static";
  const mobile = mode === "mobile";

  const interactive = !animated || phase === "hero";

  const transform = useTransform(progress, (value) => {
    if (!animated) return "none";

    const t = smoothstep(value, 0.16, 0.3);
    const y = (mobile ? -23 : -28) * t;
    const scale = mix(1, mobile ? 0.98 : 0.965, t);

    return `translateY(${y}svh) scale(${scale})`;
  });

  const eyebrowOpacity = useTransform(progress, (value) => {
    return animated ? smoothstep(value, 0.05, 0.115) * (1 - linear(value, 0.205, 0.27)) : 1;
  });

  const titleOpacity = useTransform(progress, (value) => {
    return animated ? smoothstep(value, 0.055, 0.125) * (1 - linear(value, 0.21, 0.28)) : 1;
  });

  const descriptionOpacity = useTransform(progress, (value) => {
    return animated ? smoothstep(value, 0.07, 0.14) * (1 - linear(value, 0.205, 0.27)) : 1;
  });

  const actionsOpacity = useTransform(progress, (value) => {
    return animated ? smoothstep(value, 0.085, 0.155) * (1 - linear(value, 0.2, 0.265)) : 1;
  });

  return (
    <div ref={heroRef} className="sa-hero">
      <HeroBackground
        mode={mode}
        progress={progress}
        phase={phase}
      />

      <motion.div
        className="sa-copy"
        style={{ transform }}
      >
        <motion.p
          className="sa-eyebrow"
          style={{ opacity: eyebrowOpacity }}
        >
          全自动托管建站
        </motion.p>

        <motion.h1
          id="hero-title"
          className="sa-hero-title"
          style={{ opacity: titleOpacity }}
        >
          给材料，AI 建站，<br />
          你确认<span>上线</span>。
        </motion.h1>

        <motion.p
          className="sa-hero-description"
          style={{ opacity: descriptionOpacity }}
        >
          {HERO_DESCRIPTION}
        </motion.p>

        <motion.div
          className="sa-hero-actions"
          style={{
            opacity: actionsOpacity,
            pointerEvents: interactive ? "auto" : "none",
          }}
        >
          <div
            className="sa-action-row"
            inert={!interactive}
          >
            <a
              href="/console"
              className="sa-primary"
            >
              开始建站
            </a>

            <a
              href="#process"
              className="sa-secondary"
            >
              了解运作方式
              <ChevronRight
                aria-hidden="true"
                className="size-4 shrink-0"
                strokeWidth={1.9}
              />
            </a>
          </div>

          <ul
            aria-label="建站服务要点"
            className="sa-points"
          >
            {HERO_POINTS.map((point) => (
              <li key={point}>
                <Check
                  aria-hidden="true"
                  className="size-4 shrink-0 text-[#5ea9ff]"
                  strokeWidth={2}
                />
                {point}
              </li>
            ))}
          </ul>

          <a
            href="/packages/"
            className="sa-packages"
            inert={!interactive}
            tabIndex={interactive ? 0 : -1}
          >
            查看服务包
            <ChevronRight
              aria-hidden="true"
              className="size-3.5"
              strokeWidth={1.8}
            />
          </a>
        </motion.div>
      </motion.div>
    </div>
  );
}

/**
 * 三张原创几何风格预览。
 * 全部使用抽象图形与排版线条，不引入企业名称或业务数据。
 */
function AlbumArtwork() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 240 180"
      preserveAspectRatio="xMidYMid slice"
      className="sa-artwork"
    >
      <rect width="240" height="180" fill="#f8f6f0" />

      <path
        d="M13 16H227M13 165H227M158 16V165"
        fill="none"
        stroke="#30342f"
        strokeOpacity=".27"
        strokeWidth=".8"
      />

      <rect x="17" y="23" width="134" height="134" fill="#e7e2d8" />

      <circle cx="92" cy="70" r="34" fill="#f8f6f0" />

      <path
        d="M17 119C37 111 39 75 67 74C91 73 90 104 113 97C132 91 133 74 151 67V157H17Z"
        fill="#aab4a7"
      />

      <path
        d="M17 141C42 131 53 110 77 116C98 121 106 99 124 94C136 91 145 94 151 92V157H17Z"
        fill="#54685d"
      />

      <path
        d="M17 146C36 130 59 133 85 139C117 146 131 118 151 116V157H17Z"
        fill="#283b35"
      />

      <g
        fill="none"
        stroke="#fffef7"
        strokeWidth=".85"
        strokeOpacity=".8"
      >
        <path d="M24 124C44 114 44 91 67 89C86 88 95 115 116 107C130 101 137 89 146 85" />
        <path d="M24 132C45 121 46 101 67 99C84 98 96 123 117 115C131 109 137 98 146 94" />
        <path d="M24 140C45 130 50 111 68 110C86 109 96 132 119 123C131 119 137 108 146 103" />
      </g>

      <rect x="168" y="25" width="45" height="4" rx="1" fill="#2a302b" />
      <rect x="168" y="34" width="30" height="4" rx="1" fill="#2a302b" />

      <g fill="#aaa99e">
        <rect x="168" y="50" width="52" height="1.4" rx=".7" />
        <rect x="168" y="56" width="47" height="1.4" rx=".7" />
        <rect x="168" y="62" width="51" height="1.4" rx=".7" />
        <rect x="168" y="68" width="36" height="1.4" rx=".7" />
      </g>

      <rect x="168" y="84" width="53" height="54" fill="#dedbd1" />
      <path
        d="M168 123L191 96L204 112L221 103V138H168Z"
        fill="#879383"
      />
      <path
        d="M168 134L195 117L207 125L221 116V138H168Z"
        fill="#42594d"
      />

      <path
        d="M168 149H219"
        stroke="#83857b"
        strokeWidth=".9"
      />
    </svg>
  );
}

function GridArtwork() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 240 180"
      preserveAspectRatio="xMidYMid slice"
      className="sa-artwork"
    >
      <rect width="240" height="180" fill="#fafbfc" />

      <rect x="15" y="13" width="22" height="5" rx="1.5" fill="#1d1d1f" />

      <g fill="#a2a8b2">
        <rect x="156" y="14" width="18" height="2.5" rx="1" />
        <rect x="181" y="14" width="18" height="2.5" rx="1" />
        <rect x="206" y="14" width="18" height="2.5" rx="1" />
      </g>

      <path
        d="M14 26H226M120 32V166M14 99H226"
        fill="none"
        stroke="#cdd3dc"
        strokeWidth=".8"
      />

      <rect x="15" y="33" width="98" height="59" rx="3" fill="#dceafb" />

      <circle cx="64" cy="62.5" r="24" fill="#0071e3" />

      <g
        fill="none"
        stroke="#ffffff"
        strokeOpacity=".9"
        strokeWidth="1.2"
      >
        <circle cx="64" cy="62.5" r="17" />
        <circle cx="64" cy="62.5" r="11" />
        <circle cx="64" cy="62.5" r="5" />
      </g>

      <path d="M64 38.5V86.5M40 62.5H88" stroke="#fff" strokeOpacity=".55" />

      <rect x="127" y="33" width="98" height="59" rx="3" fill="#edf0f4" />

      <path
        d="M141 78V58L160 47L179 58V78L160 89Z"
        fill="#253852"
      />
      <path
        d="M141 58L160 47L179 58L160 69Z"
        fill="#6f8db4"
      />
      <path
        d="M160 69L179 58V78L160 89Z"
        fill="#445f83"
      />
      <path
        d="M174 65L192 54L210 65L192 76Z"
        fill="#0071e3"
      />
      <path
        d="M174 65L192 76V86L174 75Z"
        fill="#135caa"
      />
      <path
        d="M192 76L210 65V75L192 86Z"
        fill="#559de8"
      />

      <rect x="15" y="106" width="98" height="59" rx="3" fill="#e8ecf1" />

      <path
        d="M21 151L42 120L63 151L84 120L106 151"
        stroke="#8aa0bd"
        strokeWidth="8"
        strokeLinejoin="round"
        fill="none"
      />

      <rect x="127" y="106" width="98" height="59" rx="3" fill="#1d293b" />

      <g fill="none" stroke="#8fc4ff" strokeWidth="1.1">
        <path d="M135 149C151 108 184 110 216 132" />
        <path d="M135 155C154 116 186 119 216 139" />
        <path d="M135 161C158 126 189 128 216 146" />
      </g>

      <circle cx="194" cy="122" r="5" fill="#f5f5f7" />
    </svg>
  );
}

function CatalogueArtwork() {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 240 150"
      preserveAspectRatio="xMidYMid slice"
      className="sa-artwork"
    >
      <rect width="240" height="150" fill="#ffffff" />

      <rect x="14" y="13" width="23" height="5" rx="1.5" fill="#1d1d1f" />

      <g fill="#a0a6b0">
        <rect x="113" y="14" width="21" height="2.5" rx="1" />
        <rect x="144" y="14" width="21" height="2.5" rx="1" />
        <rect x="175" y="14" width="21" height="2.5" rx="1" />
        <rect x="206" y="14" width="20" height="2.5" rx="1" />
      </g>

      <rect x="144" y="20" width="21" height="1.5" rx=".75" fill="#0071e3" />

      <path
        d="M14 26H226M14 57H133M14 79H133M14 101H133M14 123H133"
        fill="none"
        stroke="#dce1e7"
        strokeWidth=".9"
      />

      <rect x="14" y="35" width="119" height="20" rx="3" fill="#eaf3fd" />
      <rect x="19" y="43" width="59" height="3.5" rx="1.5" fill="#0071e3" />

      <g fill="#737d8b">
        <rect x="19" y="65" width="47" height="3" rx="1.5" />
        <rect x="19" y="87" width="67" height="3" rx="1.5" />
        <rect x="19" y="109" width="53" height="3" rx="1.5" />
      </g>

      <g
        fill="none"
        stroke="#8d98a6"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M122 42L125 45L122 48" stroke="#0071e3" />
        <path d="M122 64L125 67L122 70" />
        <path d="M122 86L125 89L122 92" />
        <path d="M122 108L125 111L122 114" />
      </g>

      <rect x="144" y="35" width="82" height="88" rx="3" fill="#e7edf5" />

      <path
        d="M151 109L175 65L191 86L208 54L220 75V116H151Z"
        fill="#b0c4da"
      />
      <path
        d="M151 112L172 94L190 102L211 78L220 88V116H151Z"
        fill="#6085b3"
      />

      <circle cx="164" cy="53" r="6" fill="#ffffff" />

      <rect x="144" y="130" width="47" height="2.5" rx="1" fill="#9da7b4" />
    </svg>
  );
}

type CardId = "A" | "B" | "C" | "D" | "E" | "F";

type CardGeometry = readonly [
  x: number,
  y: number,
  width: number,
  angle: number,
  finalWidth: number,
];

type CardTiming = {
  enter: number;
  settled: number;
  visible: number;
  gather: number;
  gathered: number;
  z: number;
  label: string;
};

const DESKTOP_GEOMETRY: Record<CardId, CardGeometry> = {
  A: [-31.5, -26, 26, -7, 20],
  B: [0, -34, 18, 4, 12],
  C: [32, -25, 21, 8, 15],
  D: [-33, 24, 20, 6, 15],
  E: [-4, 34, 18, -5, 14],
  F: [31.5, 25.5, 27, -6, 84],
};

const MOBILE_GEOMETRY: Partial<Record<CardId, CardGeometry>> = {
  A: [-24.5, -29, 39, -5, 32],
  B: [24, -27, 40, 4, 28],
  D: [-24.5, 27, 40, 4, 30],
  F: [24.5, 29, 39, -5, 100],
};

const CARD_TIMINGS: Record<CardId, CardTiming> = {
  A: {
    enter: 0.36,
    settled: 0.54,
    visible: 0,
    gather: 0.675,
    gathered: 0.865,
    z: 5,
    label: "建站工作台",
  },
  B: {
    enter: 0.4,
    settled: 0.52,
    visible: 0.445,
    gather: 0.635,
    gathered: 0.825,
    z: 1,
    label: "等高线素材",
  },
  C: {
    enter: 0.42,
    settled: 0.54,
    visible: 0.465,
    gather: 0.655,
    gathered: 0.845,
    z: 3,
    label: "画册 · 风格示例",
  },
  D: {
    enter: 0.41,
    settled: 0.53,
    visible: 0.455,
    gather: 0.665,
    gathered: 0.855,
    z: 2,
    label: "网格 · 风格示例",
  },
  E: {
    enter: 0.43,
    settled: 0.55,
    visible: 0.475,
    gather: 0.645,
    gathered: 0.835,
    z: 4,
    label: "目录 · 风格示例",
  },
  F: {
    enter: 0.44,
    settled: 0.56,
    visible: 0.485,
    gather: 0.68,
    gathered: 0.88,
    z: 6,
    label: "岚峰演示站",
  },
};

type CardPose = {
  x: number;
  y: number;
  lift: number;
  scale: number;
  angle: number;
  gathered: number;
};

function getBaseWidth(
  id: CardId,
  geometry: CardGeometry,
  mobile: boolean,
): number {
  if (id === "A") return mobile ? 100 : 86;
  if (id === "F") return geometry[4];
  return geometry[2];
}

function getCardPose(
  id: CardId,
  value: number,
  mobile: boolean,
  geometry: CardGeometry,
): CardPose {
  const [x, y, width, angle, finalWidth] = geometry;
  const timing = CARD_TIMINGS[id];

  const baseWidth = getBaseWidth(id, geometry, mobile);

  const arrived = smoothstep(
    value,
    timing.enter,
    timing.settled,
  );

  const gathered = smoothstep(
    value,
    timing.gather,
    timing.gathered,
  );

  if (id === "A") {
    const risen = smoothstep(value, 0.17, 0.44);
    const initialScale = mobile ? 0.94 : 0.92;

    const expandedScale = mix(initialScale, 1, risen);

    const scatteredScale = mix(
      expandedScale,
      width / baseWidth,
      arrived,
    );

    return {
      x: x * arrived * (1 - gathered),
      y: y * arrived * (1 - gathered),
      lift: 1 - risen,
      scale: mix(
        scatteredScale,
        finalWidth / baseWidth,
        gathered,
      ),
      angle: angle * arrived * (1 - gathered),
      gathered,
    };
  }

  const outside = mix(mobile ? 1.06 : 1.1, 1, arrived);

  const initialAngle =
    angle + Math.sign(angle) * (mobile ? 1 : 2);

  const enteredAngle = mix(initialAngle, angle, arrived);
  const enteredWidth = mix(width * 0.9, width, arrived);

  const rotationProgress =
    id === "F"
      ? smoothstep(value, 0.68, 0.86)
      : gathered;

  const scaleProgress =
    id === "F"
      ? smoothstep(value, 0.745, 0.95)
      : gathered;

  return {
    x: x * outside * (1 - gathered),
    y: y * outside * (1 - gathered),
    lift: 0,
    scale:
      mix(enteredWidth, finalWidth, scaleProgress) /
      baseWidth,
    angle: enteredAngle * (1 - rotationProgress),
    gathered,
  };
}

function getCardOpacity(id: CardId, value: number): number {
  const timing = CARD_TIMINGS[id];

  const enter =
    id === "A"
      ? smoothstep(value, 0.17, 0.27)
      : linear(value, timing.enter, timing.visible);

  const leave =
    id === "F"
      ? 1
      : 1 - linear(value, 0.88, 0.91);

  return enter * leave;
}

function DecorativeArtwork({ id }: { id: CardId }) {
  switch (id) {
    case "B":
      return (
        <img
          src="/hero-poster.jpg"
          alt=""
          loading="eager"
          decoding="async"
          fetchPriority="high"
          className="sa-artwork object-cover object-center"
        />
      );

    case "C":
      return <AlbumArtwork />;

    case "D":
      return <GridArtwork />;

    case "E":
      return <CatalogueArtwork />;

    default:
      return null;
  }
}

type StoryCardProps = SceneProps & {
  id: CardId;
};

function StoryCard({
  id,
  mode,
  progress,
  phase,
}: StoryCardProps) {
  const animated = mode !== "static";
  const mobile = mode === "mobile";

  const geometry =
    mobile
      ? MOBILE_GEOMETRY[id] ?? DESKTOP_GEOMETRY[id]
      : DESKTOP_GEOMETRY[id];

  const timing = CARD_TIMINGS[id];
  const baseWidth = getBaseWidth(id, geometry, mobile);

  const productImage = id === "A" || id === "F";

  const canOpen =
    !animated ||
    (id === "A" && phase === "workbench") ||
    (id === "F" && phase === "demo");

  const pose = useTransform(
    progress,
    (value): CardPose =>
      getCardPose(id, value, mobile, geometry),
  );

  const translation = useTransform(pose, (state) => {
    if (!animated) return "none";

    const translate = `translate(${state.x}%, ${state.y}%)`;
    const demoShift =
      mobile && id === "F"
        ? ` translateY(calc(var(--sa-demo-shift) * ${state.gathered}))`
        : "";

    if (id !== "A" || state.lift <= 0) {
      return `${translate}${demoShift}`;
    }

    return `${translate} translateY(calc(var(--sa-lift) * ${state.lift}))${demoShift}`;
  });

  const rotationAndScale = useTransform(pose, (state) => {
    if (!animated) return "none";

    return `rotate(${state.angle}deg) scale(${state.scale})`;
  });

  const opacity = useTransform(progress, (value) => {
    return animated ? getCardOpacity(id, value) : 1;
  });

  const imageTagOpacity = useTransform(progress, (value) => {
    if (!animated) return 0;

    const enter = linear(value, 0.48, 0.54);
    const leave = 1 - linear(value, 0.68, 0.745);

    return enter * leave;
  });

  const workbench = id === "A";

  const url = workbench
    ? "/workbench-shot.webp"
    : DEMO_URL;

  const imageSource = workbench
    ? "/workbench-shot.webp"
    : "/lanfeng-shot.webp";

  const imageAlt = workbench
    ? "衡图控制台工作台截图，展示演示站的项目和内容管理界面"
    : "岚峰虚构演示站首页截图";

  const linkLabel = workbench
    ? "在新标签页查看控制台工作台示意原图"
    : "在新标签页打开岚峰虚构演示站";

  return (
    <motion.div
      data-card={id}
      aria-hidden={productImage ? undefined : true}
      className="sa-layer"
      style={{
        zIndex: timing.z,
        transform: translation,
        opacity,
      }}
    >
      <motion.div
        className="sa-card"
        style={{
          width: animated ? `${baseWidth}%` : undefined,
          transform: rotationAndScale,
        }}
      >
        {productImage ? (
          <a
            href={canOpen ? url : undefined}
            target={canOpen ? "_blank" : undefined}
            rel={canOpen ? "noopener noreferrer" : undefined}
            aria-label={canOpen ? linkLabel : undefined}
            tabIndex={canOpen ? 0 : -1}
            className="sa-shot"
            style={{
              pointerEvents: canOpen ? "auto" : "none",
            }}
          >
            <img
              src={imageSource}
              alt={imageAlt}
              aria-describedby={
                workbench ? "workbench-note" : "lanfeng-note"
              }
              loading="eager"
              decoding="async"
              fetchPriority={workbench ? "high" : "auto"}
              className="sa-shot-image"
            />

            <motion.span
              aria-hidden="true"
              className="sa-card-label sa-shot-label"
              style={{ opacity: imageTagOpacity }}
            >
              {timing.label}
            </motion.span>
          </a>
        ) : (
          <>
            <DecorativeArtwork id={id} />

            <span className="sa-card-label">
              {timing.label}
            </span>
          </>
        )}
      </motion.div>
    </motion.div>
  );
}

function CollageHeading({
  mode,
  progress,
}: Pick<SceneProps, "mode" | "progress">) {
  const animated = mode !== "static";
  const mobile = mode === "mobile";

  const opacity = useTransform(progress, (value) => {
    if (!animated) return 1;

    return (
      linear(value, 0.52, 0.535) *
      (1 - linear(value, 0.62, 0.675))
    );
  });

  const transform = useTransform(progress, (value) => {
    if (!animated) return "none";

    const enter = smoothstep(value, 0.52, 0.565);
    const leave = smoothstep(value, 0.62, 0.675);

    const y =
      (mobile ? 8 : 12) * (1 - enter) -
      (mobile ? 6 : 10) * leave;

    const scale = mix(0.98, 1, enter) - 0.035 * leave;

    return `translateY(${y}px) scale(${scale})`;
  });

  return (
    <div className="sa-collage-heading">
      <motion.h2
        id="collage-title"
        style={{ opacity, transform }}
      >
        从零散材料，<br />
        到网站初稿。
      </motion.h2>
    </div>
  );
}

function StoryCanvas({
  mode,
  progress,
  phase,
}: SceneProps) {
  const animated = mode !== "static";

  const workbenchNoteOpacity = useTransform(
    progress,
    (value) => {
      if (!animated) return 1;

      return (
        linear(value, 0.285, 0.32) *
        (1 - linear(value, 0.36, 0.405))
      );
    },
  );

  const demoNoteOpacity = useTransform(progress, (value) => {
    return animated ? linear(value, 0.42, 0.44) : 1;
  });

  const scene = { mode, progress, phase };

  return (
    <div className="sa-canvas">
      <StoryCard id="A" {...scene} />

      <motion.p
        id="workbench-note"
        className="sa-canvas-note sa-workbench-note"
        style={{ opacity: workbenchNoteOpacity }}
      >
        控制台工作台
        <span aria-hidden="true"> · </span>
        示意界面 / 演示站数据
      </motion.p>

      <CollageHeading
        mode={mode}
        progress={progress}
      />

      <StoryCard id="B" {...scene} />

      {mode !== "mobile" && (
        <StoryCard id="C" {...scene} />
      )}

      <StoryCard id="D" {...scene} />

      {mode !== "mobile" && (
        <StoryCard id="E" {...scene} />
      )}

      <StoryCard id="F" {...scene} />

      <motion.p
        id="lanfeng-note"
        className="sa-canvas-note sa-demo-note"
        style={{ opacity: demoNoteOpacity }}
      >
        岚峰 · 虚构演示站
      </motion.p>
    </div>
  );
}

function DemoSiteDescription() {
  return (
    <div className="sa-after-stage">
      <section
        aria-labelledby="demo-title"
        className="sa-demo-description"
      >
        <SectionReveal
          range={[0, 0.55, 14]}
          mobile={[0, 0.55, 10]}
        >
          <p className="text-sm font-medium tracking-[0.035em] text-[#0071e3]">
            演示站
          </p>

          <h2
            id="demo-title"
            className="mt-3 text-[30px] font-semibold leading-[1.2] tracking-[-0.035em] text-[#1d1d1f] sm:text-[38px]"
          >
            看看上线后的网站
          </h2>

          <p className="mx-auto mt-4 max-w-[36em] text-base leading-[1.75] text-[#6e6e73] sm:text-[17px]">
            打开岚峰演示站，实际浏览首页、栏目和内容页面，看看访问者能看到什么。
          </p>

          <p className="mt-2 text-[13px] leading-[1.8] text-[#6e6e73] sm:text-sm">
            岚峰为虚构演示站，非客户案例。
          </p>

          <a
            href={DEMO_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-4 inline-flex min-h-11 items-center gap-1.5 rounded-sm text-base font-medium text-[#0071e3] hover:underline hover:underline-offset-4"
          >
            lanfeng.atcode.asia
            <ArrowUpRight
              aria-hidden="true"
              className="size-4"
              strokeWidth={1.8}
            />
            <span className="sr-only">
              （在新标签页打开）
            </span>
          </a>
        </SectionReveal>
      </section>
    </div>
  );
}

/**
 * 样式全部限定在首页，静态 HTML 默认采用自然文档流。
 * 画布尺寸使用容器宽度和 svh 计算，滚动过程中不写入布局属性。
 */
const STAGE_CSS = `
.sa-home {
  --sa-h: 100vh;
  --sa-w: 100vw;
  --sa-nav: 64px;
  --sa-bottom: max(24px, env(safe-area-inset-bottom, 0px));
  --sa-u: calc(max(640px, var(--sa-h)) - var(--sa-nav) - var(--sa-bottom) - 48px);
  --sa-f: min(1280px, calc(var(--sa-w) * .9), calc(var(--sa-u) * 16 / 9));
  --sa-s: calc(var(--sa-f) * 9 / 16);
  --sa-cy: calc(var(--sa-nav) + var(--sa-u) * .5);
  --sa-peek: calc(var(--sa-h) * .8);
  --sa-lift: calc(var(--sa-peek) - var(--sa-cy) + var(--sa-f) * .86 * .92 * 10 / 32);
  --sa-description-gap: 28px;
  --sa-surface: #f5f5f7;
  --sa-ink: #1d1d1f;
  --sa-muted: #6e6e73;
  --sa-blue: #0071e3;
  color: var(--sa-ink);
  background: var(--sa-surface);
}

@supports (height: 100svh) {
  .sa-home {
    --sa-h: 100svh;
  }
}

@supports (width: 1cqw) {
  .sa-home {
    --sa-w: 100cqw;
  }
}

.sa-home *,
.sa-home *::before,
.sa-home *::after {
  box-sizing: border-box;
}

.sa-home :where(a, button):focus-visible {
  outline: 2px solid var(--sa-blue);
  outline-offset: 5px;
}

.sa-home :where(section[id], h2[id], a, button) {
  scroll-margin-top: calc(var(--sa-nav) + 24px);
}

.sa-home #capabilities {
  scroll-margin-top: calc(var(--sa-nav) + 36px);
}

.sa-story,
.sa-track {
  position: relative;
}

.sa-track {
  width: 100%;
  overflow-anchor: none;
}

.sa-home[data-mode="desktop"] .sa-track {
  height: 430svh;
}

.sa-home[data-mode="mobile"] .sa-track {
  height: 330svh;
}

.sa-scroll-target {
  position: absolute;
  top: 0;
  left: 0;
  width: 1px;
  height: 100%;
  visibility: hidden;
  pointer-events: none;
}

.sa-height-probe {
  position: absolute;
  top: 0;
  left: 0;
  width: 1px;
  height: var(--sa-h);
  visibility: hidden;
  pointer-events: none;
}

.sa-screen {
  position: relative;
  width: 100%;
  isolation: isolate;
  overflow: hidden;
  overflow: clip;
  container-type: inline-size;
}

.sa-home[data-live="true"] .sa-screen {
  position: sticky;
  top: 0;
  height: 100svh;
}

.sa-hero {
  position: relative;
  display: flex;
  min-height: var(--sa-peek);
  align-items: center;
  justify-content: center;
  padding: calc(var(--sa-nav) + 28px) 64px 28px;
  text-align: center;
}

.sa-environment {
  position: absolute;
  z-index: 0;
  inset: 0 0 auto;
  height: calc(100% + var(--sa-h) - var(--sa-peek));
  overflow: hidden;
  overflow: clip;
  pointer-events: none;
  background: #05080f;
}

.sa-film {
  position: absolute;
  inset: 0;
  background-color: #05080f;
  background-image: url("/hero-poster.jpg");
  background-position: center;
  background-size: cover;
  background-repeat: no-repeat;
  transform-origin: center;
}

.sa-film-mask {
  position: absolute;
  inset: 0;
  background:
linear-gradient(
      180deg,
      rgba(245, 245, 247, 0) 0%,
      rgba(245, 245, 247, 0) 77%,
      rgba(245, 245, 247, .14) 86%,
      rgba(245, 245, 247, .45) 95%,
      rgba(245, 245, 247, 1) 100%
    );
}

.sa-home[data-mode="static"] .sa-environment::after {
  content: "";
  position: absolute;
  inset: auto 0 0;
  height: 24%;
  background: linear-gradient(to bottom, transparent, #f5f5f7);
}

.sa-video-control {
  position: absolute;
  z-index: 30;
  bottom: calc(20px + env(safe-area-inset-bottom));
  right: clamp(20px, 3.35vw, 64px);
  display: inline-flex;
  width: 44px;
  height: 44px;
  align-items: center;
  justify-content: center;
  border: 1px solid rgba(255, 255, 255, .22);
  border-radius: 50%;
  background: rgba(10, 16, 30, .42);
  color: rgba(255, 255, 255, .85);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  cursor: pointer;
}

.sa-video-control:hover {
  color: #fff;
}

.sa-video-control:disabled {
  cursor: default;
}

.sa-video-control:focus-visible {
  opacity: 1 !important;
}

.sa-copy {
  position: relative;
  z-index: 10;
  width: 100%;
  max-width: 1360px;
  min-width: 0;
  margin-inline: auto;
  transform-origin: center;
}

.sa-eyebrow {
  margin: 0 0 16px;
  color: rgba(235, 242, 255, .72);
  font-size: 16px;
  font-weight: 550;
  line-height: 1.5;
  letter-spacing: .045em;
}

.sa-hero-title {
  margin: 0;
  color: #f5f7fc;
  font-size: clamp(56px, min(6.875vw, 11svh), 100px);
  font-weight: 680;
  line-height: 1.12;
  letter-spacing: -.03em;
  text-wrap: balance;
}

.sa-hero-title span {
  color: #5ea9ff;
  white-space: nowrap;
}

.sa-hero-description {
  max-width: 900px;
  margin: 24px auto 0;
  color: rgba(226, 235, 250, .78);
  font-size: 19px;
  font-weight: 400;
  line-height: 1.55;
  letter-spacing: -.01em;
  text-wrap: balance;
}

.sa-hero-actions {
  margin-top: 28px;
}

.sa-hero-actions:focus-within {
  opacity: 1 !important;
}

.sa-action-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 8px 16px;
}

.sa-primary,
.sa-secondary {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  min-height: 52px;
  font-size: 17px;
  font-weight: 500;
  line-height: 1.2;
  text-decoration: none;
  white-space: nowrap;
}

.sa-primary {
  min-width: 160px;
  gap: 8px;
  padding: 0 26px;
  border: 0;
  border-radius: 14px;
  background: var(--sa-blue);
  color: #fff;
}

.sa-primary:hover {
  background: #0068d1;
}

.sa-primary:active {
  background: #005ebd;
}

.sa-secondary {
  gap: 3px;
  padding-inline: 8px;
  border-radius: 5px;
  color: #7db8ff;
}

.sa-secondary:hover,
.sa-packages:hover {
  text-decoration: underline;
  text-underline-offset: 4px;
}

.sa-points {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 8px 28px;
  margin: 20px 0 0;
  padding: 0;
  color: rgba(226, 235, 250, .72);
  font-size: 14px;
  line-height: 1.5;
  list-style: none;
}

.sa-points li {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
}

.sa-packages {
  display: none;
}

.sa-canvas {
  position: relative;
  z-index: 5;
  width: var(--sa-f);
  max-width: calc(100% - 40px);
  margin-inline: auto;
  pointer-events: none;
}

.sa-home[data-live="true"] .sa-canvas {
  position: absolute;
  top: calc(var(--sa-cy) - var(--sa-s) * .5);
  left: 50%;
  height: var(--sa-s);
  margin: 0;
  transform: translateX(-50%);
}

.sa-layer {
  position: relative;
  display: flex;
  min-width: 0;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.sa-home[data-live="true"] .sa-layer {
  position: absolute;
  inset: 0;
}

.sa-card {
  position: relative;
  flex: none;
  width: 100%;
  min-width: 0;
  overflow: hidden;
  border-radius: 14px;
  background: #fff;
  box-shadow: 0 10px 26px rgba(0, 0, 0, .08);
  transform-origin: center;
}

.sa-card::after {
  content: "";
  position: absolute;
  z-index: 3;
  inset: 0;
  border: 1px solid rgba(29, 29, 31, .08);
  border-radius: inherit;
  pointer-events: none;
}

.sa-layer[data-card="A"] .sa-card,
.sa-layer[data-card="F"] .sa-card {
  aspect-ratio: 16 / 10;
  border-radius: 22px;
  box-shadow: 0 18px 50px rgba(0, 0, 0, .09);
}

.sa-layer[data-card="A"] .sa-card::after,
.sa-layer[data-card="F"] .sa-card::after {
  border-color: rgba(0, 0, 0, .09);
}

.sa-layer[data-card="B"] .sa-card {
  aspect-ratio: 16 / 9;
}

.sa-layer[data-card="C"] .sa-card,
.sa-layer[data-card="D"] .sa-card {
  aspect-ratio: 4 / 3;
}

.sa-layer[data-card="E"] .sa-card {
  aspect-ratio: 16 / 10;
}

.sa-shot,
.sa-shot-image,
.sa-artwork {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
}

.sa-shot {
  overflow: hidden;
  border-radius: inherit;
}

.sa-shot[href] {
  cursor: zoom-in;
}

.sa-layer[data-card="F"] .sa-shot[href] {
  cursor: pointer;
}

.sa-home .sa-shot:focus-visible {
  outline: 3px solid var(--sa-blue);
  outline-offset: -5px;
}

.sa-shot-image {
  object-fit: cover;
  object-position: 50% 0%;
}

.sa-artwork {
  pointer-events: none;
}

.sa-card-label {
  position: absolute;
  z-index: 2;
  bottom: 10px;
  left: 10px;
  display: inline-block;
  max-width: calc(100% - 20px);
  padding: 4px 7px;
  border: 1px solid rgba(29, 29, 31, .07);
  border-radius: 5px;
  background: rgba(255, 255, 255, .96);
  color: #424247;
  font-size: 11px;
  font-weight: 500;
  line-height: 1.35;
  letter-spacing: .005em;
  white-space: nowrap;
  pointer-events: none;
}

.sa-shot-label {
  bottom: .85em;
  left: .85em;
  padding: .35em .6em;
  border-radius: .4em;
  font-size: 35px;
}

.sa-collage-heading {
  grid-column: 1 / -1;
  display: grid;
  place-items: center;
  text-align: center;
  pointer-events: none;
}

.sa-collage-heading h2 {
  margin: 0;
  color: #1d1d1f;
  font-size: min(56px, calc(var(--sa-f) * .044));
  font-weight: 650;
  line-height: 1.12;
  letter-spacing: -.035em;
  white-space: nowrap;
}

.sa-home[data-live="true"] .sa-collage-heading {
  position: absolute;
  z-index: 7;
  inset: 0;
}

.sa-canvas-note {
  grid-column: 1 / -1;
  width: 100%;
  margin: 0;
  padding: 0;
  color: var(--sa-muted);
  font-size: 14px;
  line-height: 20px;
  text-align: center;
  pointer-events: none;
}

.sa-home[data-live="true"] .sa-canvas-note {
  position: absolute;
  z-index: 8;
  top: calc(100% + 24px);
  left: 0;
}

.sa-after-stage {
  position: relative;
  z-index: 9;
  display: flow-root;
  width: 100%;
  padding-inline: 20px;
  container-type: inline-size;
}

.sa-demo-description {
  width: 100%;
  max-width: 760px;
  margin: var(--sa-description-gap) auto 0;
  padding-bottom: 112px;
  text-align: center;
}

.sa-home[data-live="true"] .sa-after-stage {
  padding-inline: 0;
}

.sa-home[data-live="true"] .sa-demo-description {
  width: calc(100% - 40px);
  margin-top: calc(
    var(--sa-cy) + var(--sa-s) * .5 + 44px
    + var(--sa-description-gap) - var(--sa-h)
  );
}

.sa-reveal {
  height: 100%;
  min-width: 0;
  transform-origin: center;
}

.sa-reveal:focus-within {
  opacity: 1 !important;
  transform: none !important;
}

/* 静态版保留相同的首屏探出位置，后续内容全部进入自然流。 */

.sa-home[data-mode="static"] .sa-canvas {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 20px;
  align-items: center;
}

.sa-home[data-mode="static"] .sa-layer[data-card="A"],
.sa-home[data-mode="static"] .sa-layer[data-card="F"] {
  grid-column: 1 / -1;
}

.sa-home[data-mode="static"] .sa-layer[data-card="A"] .sa-card {
  width: 79.12%;
}

.sa-home[data-mode="static"] .sa-layer[data-card="F"] {
  margin-top: 36px;
}

.sa-home[data-mode="static"] .sa-layer[data-card="F"] .sa-card {
  width: 84%;
  aspect-ratio: auto;
}

.sa-home[data-mode="static"] .sa-layer[data-card="F"] .sa-shot {
  position: relative;
  height: auto;
}

.sa-home[data-mode="static"] .sa-layer[data-card="F"] .sa-shot-image {
  position: relative;
  height: auto;
  aspect-ratio: auto 16 / 10;
  object-fit: contain;
}

.sa-home[data-mode="static"] .sa-shot-label {
  display: none;
}

.sa-home[data-mode="static"] .sa-collage-heading {
  margin: 72px auto 28px;
}

.sa-home[data-mode="static"] .sa-collage-heading h2 {
  font-size: clamp(32px, 4vw, 56px);
}

.sa-home[data-mode="static"] .sa-workbench-note,
.sa-home[data-mode="static"] .sa-demo-note {
  margin-top: 2px;
}

.sa-home[data-mode="static"] .sa-layer[data-card="B"] {
  rotate: -2deg;
}

.sa-home[data-mode="static"] .sa-layer[data-card="C"] {
  rotate: 2deg;
}

.sa-home[data-mode="static"] .sa-layer[data-card="D"] {
  rotate: -1deg;
}

.sa-home[data-mode="static"] .sa-layer[data-card="E"] {
  rotate: 2deg;
}

/* 后续能力卡仅在精确指针桌面上启用悬停位移。 */

.sa-capability {
  position: relative;
}

.sa-capability::after {
  content: "";
  position: absolute;
  inset: -1px;
  border: 1px solid rgba(29, 29, 31, .05435);
  border-radius: inherit;
  opacity: 0;
  pointer-events: none;
}

@media (hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference) {
  .sa-home[data-mode="desktop"] .sa-capability {
    transition: transform 180ms cubic-bezier(.22, 1, .36, 1);
  }

  .sa-home[data-mode="desktop"] .sa-capability::after {
    transition: opacity 180ms cubic-bezier(.22, 1, .36, 1);
  }

  .sa-home[data-mode="desktop"] .sa-capability:hover {
    transform: translateY(-3px);
  }

  .sa-home[data-mode="desktop"] .sa-capability:hover::after {
    opacity: 1;
  }
}

@media ${COMPACT_QUERY} {
  .sa-home {
    --sa-nav: 56px;
    --sa-f: min(calc(var(--sa-w) - 40px), 520px, calc(var(--sa-u) / 1.4));
    --sa-s: calc(var(--sa-f) * 1.4);
    --sa-peek: calc(var(--sa-h) * .8);
    --sa-lift: calc(var(--sa-peek) - var(--sa-cy) + var(--sa-f) * .94 * 5 / 16);
    --sa-demo-shift: calc(var(--sa-nav) + 128px + var(--sa-f) * 5 / 16 - var(--sa-cy));
    --sa-description-gap: 22px;
  }

  .sa-hero {
    padding-inline: 20px;
  }

  .sa-video-control {
    right: 16px;
    inline-size: 44px;
    block-size: 44px;
  }

  .sa-film-mask {
    background:
      radial-gradient(
        ellipse 88% 39% at 50% 46%,
        rgba(255, 255, 255, .16) 0%,
        rgba(255, 255, 255, .13) 50%,
        rgba(255, 255, 255, .05) 79%,
        rgba(255, 255, 255, 0) 100%
      ),
      linear-gradient(
        180deg,
        rgba(245, 245, 247, 0) 0%,
        rgba(245, 245, 247, 0) 80%,
        rgba(245, 245, 247, .12) 88%,
        rgba(245, 245, 247, .38) 95%,
        rgba(245, 245, 247, 1) 100%
      );
  }

  .sa-eyebrow {
    margin-bottom: 14px;
    font-size: 14px;
  }

  .sa-hero-title {
    font-size: clamp(28px, 10.2564vw, 68px);
    line-height: 1.12;
    letter-spacing: -.03em;
  }

  .sa-hero-description {
    max-width: 350px;
    margin-top: 18px;
    font-size: 16px;
    line-height: 1.55;
  }

  .sa-hero-actions {
    margin-top: 22px;
  }

  .sa-action-row {
    gap: 8px 12px;
  }

  .sa-primary,
  .sa-secondary {
    min-height: 48px;
    font-size: 16px;
  }

  .sa-primary {
    min-width: 152px;
    padding-inline: 22px;
  }

  .sa-secondary {
    padding-inline: 3px;
  }

  .sa-points {
    gap: 7px 12px;
    margin-top: 16px;
    font-size: 12px;
  }

  .sa-points li {
    gap: 3px;
  }

  .sa-points svg {
    width: 14px;
    height: 14px;
  }

  .sa-layer[data-card="C"],
  .sa-layer[data-card="E"] {
    display: none;
  }

  .sa-layer[data-card="A"] .sa-card,
  .sa-layer[data-card="F"] .sa-card {
    aspect-ratio: 16 / 10;
    border-radius: 16px;
    box-shadow: 0 10px 28px rgba(0, 0, 0, .08);
  }

  .sa-layer[data-card="B"] .sa-card {
    aspect-ratio: 16 / 10;
  }

  .sa-card {
    border-radius: 12px;
  }

  .sa-layer[data-card="A"] .sa-shot-image,
  .sa-layer[data-card="F"] .sa-shot-image {
    object-fit: contain;
    object-position: 50% 50%;
  }

  .sa-card-label {
    bottom: 7px;
    left: 7px;
    max-width: calc(100% - 14px);
    padding: 3px 5px;
    font-size: 10px;
  }

  .sa-shot-label {
    bottom: .65em;
    left: .65em;
    padding: .32em .52em;
    font-size: 27px;
  }

  .sa-collage-heading h2 {
    font-size: min(30px, calc(var(--sa-f) * .086));
    line-height: 1.14;
  }

  .sa-canvas-note {
    font-size: 13px;
  }

  .sa-demo-description {
    max-width: 350px;
    padding-bottom: 80px;
  }

  .sa-home[data-mode="static"] .sa-canvas {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 16px;
  }

  .sa-home[data-mode="static"] .sa-layer[data-card="A"] .sa-card {
    width: 94%;
  }

  .sa-home[data-mode="static"] .sa-layer[data-card="F"] .sa-card {
    width: 100%;
  }

  .sa-home[data-mode="static"] .sa-layer[data-card="F"] {
    margin-top: 24px;
  }

  .sa-home[data-mode="static"] .sa-layer[data-card] {
    rotate: 0deg;
  }

  .sa-home[data-mode="static"] .sa-collage-heading {
    margin: 48px auto 18px;
  }

  .sa-home[data-mode="static"] .sa-collage-heading h2 {
    font-size: clamp(26px, 7.7vw, 34px);
    line-height: 1.14;
  }
}

@media (max-width: 639px) {
  .sa-packages {
    display: inline-flex;
    min-height: 36px;
    align-items: center;
    justify-content: center;
    gap: 2px;
    margin-top: 5px;
    border-radius: 4px;
    color: var(--sa-blue);
    font-size: 13px;
    font-weight: 500;
    text-decoration: none;
  }
}

@media (max-width: 359px) {
  .sa-primary {
    min-width: 138px;
    padding-inline: 18px;
  }

  .sa-secondary {
    font-size: 15px;
  }

  .sa-points {
    column-gap: 14px;
  }
}

@media (max-height: 639px) {
  .sa-home[data-mode="static"] .sa-hero {
    min-height: auto;
    padding-top: calc(var(--sa-nav) + 36px);
    padding-bottom: 40px;
  }

  .sa-home[data-mode="static"] .sa-hero-title {
    font-size: clamp(30px, min(7vw, 10vh), 64px);
  }

  .sa-home[data-mode="static"] .sa-canvas {
    width: min(1100px, calc(100% - 40px));
  }
}

@media (prefers-reduced-motion: reduce) {
  .sa-home *,
  .sa-home *::before,
  .sa-home *::after {
    scroll-behavior: auto;
    transition-duration: 0s !important;
    animation-duration: 0s !important;
  }

  .sa-home .sa-reveal {
    opacity: 1 !important;
    transform: none !important;
  }

  .sa-home[data-mode="static"] .sa-layer[data-card] {
    rotate: 0deg;
  }
}

@media print {
  .sa-video-control,
  .sa-environment {
    display: none;
  }

  .sa-hero-title {
    color: var(--sa-ink);
  }

  .sa-eyebrow,
  .sa-hero-description,
  .sa-points {
    color: var(--sa-muted);
  }

  .sa-home .sa-reveal {
    opacity: 1 !important;
    transform: none !important;
  }
}
`;

export function HomeScrollStage({
  animated,
  headerRef,
  children,
}: StageProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const heroRef = useRef<HTMLDivElement>(null);
  const heightProbeRef = useRef<HTMLDivElement>(null);
  const restoredRef = useRef(false);

  const [layout, setLayout] = useState<LayoutMode>("static");

  const progress = useMotionValue(0);
  const pageY = useMotionValue(0);

  const viewport = useMotionValue<ViewportMetrics>({
    height: 0,
    maxScroll: 0,
  });

  const mode: LayoutMode = animated ? layout : "static";
  const live = mode !== "static";

  const phase = useInteractionPhase(progress);

  const motionState = useMemo<HomeMotionState>(
    () => ({
      mode,
      pageY,
      viewport,
    }),
    [mode, pageY, viewport],
  );

  useLayoutEffect(() => {
    const root = rootRef.current;
    const hero = heroRef.current;
    const probe = heightProbeRef.current;
    const headerWrapper = headerRef.current;

    if (!root || !hero || !probe) return;

    if (
      !animated ||
      typeof ResizeObserver === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      progress.set(0);
      return;
    }

    const compactQuery = window.matchMedia(COMPACT_QUERY);

    const header =
      headerWrapper?.querySelector("header") ??
      headerWrapper;

    const title = hero.querySelector("h1");
    const copy = hero.querySelector(".sa-copy");

    let frame = 0;
    let disposed = false;

    function inspectLayout() {
      if (disposed || !root || !hero || !probe) return;

      const compact = compactQuery.matches;

      const measuredHeaderHeight =
        header?.getBoundingClientRect().height ?? 0;

      if (
        measuredHeaderHeight > 0 &&
        Number.isFinite(measuredHeaderHeight)
      ) {
        const next = `${measuredHeaderHeight}px`;

        if (
          root.style.getPropertyValue("--sa-nav") !== next
        ) {
          root.style.setProperty("--sa-nav", next);
        }
      } else {
        root.style.removeProperty("--sa-nav");
      }

      const stableHeight = probe.getBoundingClientRect().height;
      const heroLimit = stableHeight * (compact ? 0.84 : 0.8);

      // Hero 自身含上下各 28px 的安全空间。
      // offsetHeight 不受滚动阶段 transform 的影响。
      const hasRoom = hero.offsetHeight <= heroLimit + 1;

      let twoLineTitle = true;

      if (title) {
        const lineHeight = Number.parseFloat(
          window.getComputedStyle(title).lineHeight,
        );

        if (Number.isFinite(lineHeight) && lineHeight > 0) {
          twoLineTitle =
            title.offsetHeight <= lineHeight * 2 + 2;
        }
      }

      const fitsWidth =
        !copy ||
        copy.scrollWidth <= copy.clientWidth + 1;

      const next: LayoutMode =
        stableHeight >= 640 &&
        hasRoom &&
        twoLineTitle &&
        fitsWidth
          ? compact
            ? "mobile"
            : "desktop"
          : "static";

      if (next === "static") {
        progress.set(0);
      }

      setLayout((previous) =>
        previous === next ? previous : next,
      );
    }

    function scheduleInspection() {
      if (disposed) return;

      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(inspectLayout);
    }

    inspectLayout();

    const observer = new ResizeObserver(scheduleInspection);

    observer.observe(hero);
    observer.observe(probe);

    if (copy) observer.observe(copy);
    if (title) observer.observe(title);
    if (header) observer.observe(header);

    compactQuery.addEventListener(
      "change",
      scheduleInspection,
    );

    window.addEventListener("resize", scheduleInspection);
    window.addEventListener("pageshow", scheduleInspection);

    void document.fonts.ready.then(() => {
      if (!disposed) scheduleInspection();
    });

    return () => {
      disposed = true;

      window.cancelAnimationFrame(frame);
      observer.disconnect();

      compactQuery.removeEventListener(
        "change",
        scheduleInspection,
      );

      window.removeEventListener("resize", scheduleInspection);
      window.removeEventListener("pageshow", scheduleInspection);
    };
  }, [animated, headerRef, progress]);

  return (
    <HomeMotionContext.Provider value={motionState}>
      <div
        ref={rootRef}
        className="sa-home"
        data-mode={mode}
        data-live={live ? "true" : "false"}
      >
        <style>{STAGE_CSS}</style>

        <div
          ref={heightProbeRef}
          aria-hidden="true"
          className="sa-height-probe"
        />

        <section
          aria-labelledby="hero-title"
          className="sa-story"
        >
          <div className="sa-track">
            {live && (
              <ScrollDriver
                progress={progress}
                pageY={pageY}
                viewport={viewport}
                rootRef={rootRef}
                restoredRef={restoredRef}
              />
            )}

            <div className="sa-screen">
              <Hero
                mode={mode}
                progress={progress}
                phase={phase}
                heroRef={heroRef}
              />

              <StoryCanvas
                mode={mode}
                progress={progress}
                phase={phase}
              />
            </div>
          </div>
        </section>

        <DemoSiteDescription />

        {children}
      </div>
    </HomeMotionContext.Provider>
  );
}
