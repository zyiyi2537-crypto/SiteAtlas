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
  FileText,
  Image as ImageIcon,
  LayoutGrid,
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
  "CMS 后台 + AI 助手",
] as const;

const SECTION_EASE = cubicBezier(0.22, 1, 0.36, 1);

type LayoutMode = "static" | "desktop" | "mobile";

type InteractionPhase = "hero" | "collage";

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
  return value < 0.42 ? "hero" : "collage";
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
 * 桌面 140svh、移动 100svh。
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

/**
 * 简约灰白色液态背景：手写 WebGL 片元着色器，域扭曲 fbm 噪声。
 * 整页 fixed 背景层（z-index 1：hero 背景/视频帧之上、文案 z10 与
 * 内容段/纯白卡/导航之下，multiply 混合），下滑全程
 * 可见；液态乘在视频帧近白底色上，首屏中间与两侧连成一片，
 * 细网格仍只在首屏。
 * 配色只在近白与浅灰之间起伏，无蓝色饱和、无深色块；multiply 混合
 * 压在页面底色上。低分辨率 + 30fps 上限渲染，页面不可见时暂停；
 * reduced-motion 只画一帧静态纹理；WebGL 不可用时回退灰白渐变。
 * 浓度分段：首屏全浓度，滚过首屏后平滑降到 0.7，不干扰阅读。
 * 移动端（COMPACT_QUERY）浓度/速度/纹理尺度加强一档（用户真机反馈
 * 手机上动态看不出、颜色淡）；桌面参数保持用户已认可的强一档不变。
 * 滚动驱动：scroll 速度经阻尼平滑注入相位，下滑流得快、停下衰减回
 * 基础慢速，上滑反向；reduced-motion 不响应滚动。
 * 指针扰动：鼠标/触摸移动在指针附近搅动液面（涡旋+沿运动方向拖拽，
 * 高斯衰减半径），移动越快扰动越强，停下平滑衰减；canvas 保持
 * pointer-events none，reduced-motion 不响应（2027-01-01 用户要求）。
 */
function LiquidGrayWhite({ animated }: { animated: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const gl = canvas.getContext("webgl", {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "low-power",
    }) as WebGLRenderingContext | null;

    if (!gl) {
      setFailed(true);
      return;
    }

    const vertexSource = `
      attribute vec2 a_pos;
      void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
    `;
    const fragmentSource = `
      precision mediump float;
      uniform vec2 u_res;
      uniform float u_time;
      uniform vec3 u_gray;
      uniform float u_scale;
      uniform float u_band;
      uniform vec2 u_shade;
      uniform float u_strength;
      uniform vec2 u_pointer; // 指针位置（p 坐标系，与 p 同尺度）
      uniform vec2 u_pointer_vel; // 指针速度（p 单位/秒，已平滑钳制）
      uniform float u_pointer_strength; // 扰动包络 0..1

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }
      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.55;
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p = p * 2.03 + vec2(17.3, 9.1);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec2 uv = gl_FragCoord.xy / u_res;
        vec2 p = uv;
        p.x *= u_res.x / u_res.y;
        p *= u_scale;

        // 指针搅动：指针附近的采样坐标被涡旋扭转 + 沿运动方向拖拽，
        // 高斯衰减（半径约 0.55 个 p 单位 ≈ 屏高四分之一），像手指
        // 划过水面；强度包络由 JS 按指针速度驱动，停下衰减。
        float pointerFall = 0.0;
        if (u_pointer_strength > 0.001) {
          vec2 d = p - u_pointer;
          float dist2 = dot(d, d);
          pointerFall = exp(-dist2 / (2.0 * 0.55 * 0.55));
          float ang = u_pointer_strength * pointerFall * 1.15;
          float ca = cos(ang);
          float sa = sin(ang);
          p = u_pointer + mat2(ca, -sa, sa, ca) * d;
          p -= u_pointer_vel * pointerFall * 0.055;
        }

        // u_time 已在 JS 侧按基础速度积分并叠加滚动相位
        float t = u_time;
        vec2 q = vec2(fbm(p + vec2(0.0, t)), fbm(p + vec2(5.2, 1.3) - t));
        vec2 r = vec2(
          fbm(p + 1.6 * q + vec2(1.7, 9.2) + 0.6 * t),
          fbm(p + 1.6 * q + vec2(8.3, 2.8) - 0.5 * t)
        );
        float n = fbm(p + 1.8 * r);

        // 灰白起伏：纯白到灰峰值 u_gray，仅一丝冷灰。桌面 #bcc4cf
        // （用户已认可），移动端 #a8b2c0 再深一档。
        // canvas 用 multiply 混合：白色区不影响下层，灰色区只压暗，
        // 方块视频颜色不被洗白，纹理在近白底上看得见。
        float shade = smoothstep(u_shade.x, u_shade.y, n);
        vec3 col = mix(vec3(1.0), u_gray, shade);
        // 液面等高线：纹理中段一线略深，强化液态流动的轮廓
        float band = pow(max(0.0, 1.0 - abs(n - 0.52) * 3.2), 8.0);
        col -= band * u_band;
        // 指针处轻微压暗，让搅动中心看得见但不抢文字
        col -= pointerFall * u_pointer_strength * 0.035;
        // 整页浓度分段：首屏 1.0，首屏以下降到 0.7（JS 按 scrollY 平滑）
        float strength = u_strength;
        // 不做帧矩形抑制：canvas 抬到 hero 背景（视频帧）之上、
        // 文案之下 multiply，帧内近白底色乘出液态，中间与两侧连成
        // 一片；帧外同浓度，无硬边（2027-01-01 用户反馈桌面首屏
        // 只有两侧有液态）。
        col = mix(vec3(1.0), col, strength);

        gl_FragColor = vec4(col, 1.0);
      }
    `;

    function compile(type: number, source: string) {
      const shader = gl!.createShader(type);
      if (!shader) return null;
      gl!.shaderSource(shader, source);
      gl!.compileShader(shader);
      if (!gl!.getShaderParameter(shader, gl!.COMPILE_STATUS)) {
        gl!.deleteShader(shader);
        return null;
      }
      return shader;
    }

    const vs = compile(gl.VERTEX_SHADER, vertexSource);
    const fs = compile(gl.FRAGMENT_SHADER, fragmentSource);
    const program = gl.createProgram();
    if (!vs || !fs || !program) {
      setFailed(true);
      return;
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      setFailed(true);
      return;
    }
    gl.useProgram(program);

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW,
    );
    const posLoc = gl.getAttribLocation(program, "a_pos");
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
    const resLoc = gl.getUniformLocation(program, "u_res");
    const timeLoc = gl.getUniformLocation(program, "u_time");
    const grayLoc = gl.getUniformLocation(program, "u_gray");
    const scaleLoc = gl.getUniformLocation(program, "u_scale");
    const bandLoc = gl.getUniformLocation(program, "u_band");
    const shadeLoc = gl.getUniformLocation(program, "u_shade");
    const strengthLoc = gl.getUniformLocation(program, "u_strength");
    const pointerLoc = gl.getUniformLocation(program, "u_pointer");
    const pointerVelLoc = gl.getUniformLocation(program, "u_pointer_vel");
    const pointerStrengthLoc = gl.getUniformLocation(
      program,
      "u_pointer_strength",
    );
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const compact = window.matchMedia(COMPACT_QUERY);
    // 桌面参数 = 用户已认可的强一档，不动；移动端加强一档
    const DESKTOP = {
      gray: [0.737, 0.769, 0.812], // #bcc4cf
      speed: 0.045,
      scale: 2.0,
      band: 0.055,
      shade: [0.3, 0.9],
    };
    const MOBILE = {
      gray: [0.659, 0.698, 0.753], // #a8b2c0
      speed: 0.08, // 约 1.8 倍
      scale: 2.6, // 纹理略小，小屏看得出形态变化
      band: 0.08,
      shade: [0.26, 0.88],
    };
    let raf = 0;
    let lastDraw = 0;
    // shader 时间在 JS 侧积分：基础速度 + 滚动相位，切换断点不跳变
    let shaderTime = 0;
    let flowPhase = 0;
    let flowVel = 0; // 滚动注入的相位速度（相位/秒）
    let lastScrollY = window.scrollY;
    let lastFrame = performance.now();
    // 指针扰动状态：位置/速度在 client px，draw 时换算到 p 坐标系。
    // 位置平滑跟随（lerp），速度事件侧估算 + draw 侧衰减，
    // 强度包络按速度攻击、停下以约 0.8s 时间常数衰减。
    let pointerSeen = false;
    let pointerX = -9999;
    let pointerY = -9999;
    let pointerTX = -9999;
    let pointerTY = -9999;
    let pointerVelX = 0; // px/s
    let pointerVelY = 0;
    let pointerStrength = 0;
    let lastPointerT = 0;

    function onPointerMove(event: PointerEvent) {
      if (reduced.matches || !animated) return;
      const now = event.timeStamp || performance.now();
      if (!pointerSeen) {
        pointerSeen = true;
        pointerX = pointerTX = event.clientX;
        pointerY = pointerTY = event.clientY;
        lastPointerT = now;
        return;
      }
      const dt = (now - lastPointerT) / 1000;
      lastPointerT = now;
      if (dt > 0.001 && dt < 0.5) {
        const vx = (event.clientX - pointerTX) / dt;
        const vy = (event.clientY - pointerTY) / dt;
        // 速度平滑，避免单个事件抖动把扰动打满
        pointerVelX += (vx - pointerVelX) * 0.45;
        pointerVelY += (vy - pointerVelY) * 0.45;
      }
      pointerTX = event.clientX;
      pointerTY = event.clientY;
    }

    function resize() {
      const rect = canvas!.getBoundingClientRect();
      // 低分辨率渲染：DPR 上限 1.25 再乘 0.55，液态纹理不需要锐利像素
      const scale = Math.min(window.devicePixelRatio || 1, 1.25) * 0.55;
      const w = Math.max(2, Math.min(1100, Math.round(rect.width * scale)));
      const h = Math.max(2, Math.min(1100, Math.round(rect.height * scale)));
      if (canvas!.width !== w || canvas!.height !== h) {
        canvas!.width = w;
        canvas!.height = h;
      }
      gl!.viewport(0, 0, canvas!.width, canvas!.height);
    }

    function draw(now: number) {
      resize();
      const params = compact.matches ? MOBILE : DESKTOP;
      const dt = Math.min(0.1, Math.max(0, (now - lastFrame) / 1000));
      lastFrame = now;
      if (reduced.matches || !animated) {
        // 静态帧取固定时刻（原 14s × 0.045），不响应滚动
        shaderTime = 0.63;
        flowPhase = 0;
        flowVel = 0;
        pointerStrength = 0;
        pointerVelX = 0;
        pointerVelY = 0;
        lastScrollY = window.scrollY;
      } else {
        // 滚动驱动：scroll 速度 → 相位速度，阻尼平滑。
        // 增益 0.00022 相位/(px/s)：1000px/s 滑动 ≈ 0.22 相位/秒，
        // 约基础速度的 3–5 倍；停下后以约 0.6s 时间常数衰减回慢速。
        const scrollY = window.scrollY;
        const instVel =
          dt > 0 ? (scrollY - lastScrollY) / dt : 0;
        lastScrollY = scrollY;
        const target =
          Math.max(-2500, Math.min(2500, instVel)) * 0.00022;
        if (Math.abs(target) > Math.abs(flowVel)) {
          // 加速跟手：快速 lerp
          flowVel += (target - flowVel) * Math.min(1, dt * 12);
        } else {
          // 衰减平滑：指数衰减，tau≈0.6s
          flowVel += (target - flowVel) * (1 - Math.exp(-dt / 0.6));
        }
        flowPhase += flowVel * dt;
        shaderTime += dt * params.speed;
        // 指针扰动：位置平滑跟随，速度衰减，强度包络攻击快、释放慢。
        // 1000px/s 移动 ≈ 满强度；停下后速度 tau≈0.35s、强度
        // tau≈0.8s 衰减，液面平滑恢复，不跳变。
        if (pointerSeen) {
          const follow = Math.min(1, dt * 10);
          pointerX += (pointerTX - pointerX) * follow;
          pointerY += (pointerTY - pointerY) * follow;
          const velDecay = Math.exp(-dt / 0.35);
          pointerVelX *= velDecay;
          pointerVelY *= velDecay;
          const speed = Math.hypot(pointerVelX, pointerVelY);
          const targetStrength = Math.min(1, speed / 1000);
          if (targetStrength > pointerStrength) {
            pointerStrength +=
              (targetStrength - pointerStrength) * Math.min(1, dt * 10);
          } else {
            pointerStrength +=
              (targetStrength - pointerStrength) *
              (1 - Math.exp(-dt / 0.8));
          }
        }
      }
      gl!.uniform2f(resLoc, canvas!.width, canvas!.height);
      gl!.uniform1f(timeLoc, shaderTime + flowPhase);
      gl!.uniform3f(grayLoc, params.gray[0], params.gray[1], params.gray[2]);
      gl!.uniform1f(scaleLoc, params.scale);
      gl!.uniform1f(bandLoc, params.band);
      gl!.uniform2f(shadeLoc, params.shade[0], params.shade[1]);
      // 浓度分段：滚过约 0.55–1.35 屏时 1.0 → 0.7 平滑过渡
      const vh = Math.max(1, window.innerHeight);
      const fadeT = Math.min(
        1,
        Math.max(0, (window.scrollY / vh - 0.55) / 0.8),
      );
      const fade = fadeT * fadeT * (3 - 2 * fadeT);
      gl!.uniform1f(strengthLoc, 1 - 0.3 * fade);
      // 指针换算到 p 坐标系：p = uv，x 乘宽高比，再乘 u_scale；
      // gl_FragCoord 原点在左下，clientY 要翻转。
      const aspect = canvas!.width / Math.max(1, canvas!.height);
      const ih = Math.max(1, window.innerHeight);
      const iw = Math.max(1, window.innerWidth);
      gl!.uniform2f(
        pointerLoc,
        (pointerX / iw) * aspect * params.scale,
        (1 - pointerY / ih) * params.scale,
      );
      // 速度 px/s → p 单位/s，钳制模长 2.5 防极端甩动撕裂纹理
      let pvx = (pointerVelX / ih) * params.scale;
      let pvy = (-pointerVelY / ih) * params.scale;
      const pvMag = Math.hypot(pvx, pvy);
      if (pvMag > 2.5) {
        pvx *= 2.5 / pvMag;
        pvy *= 2.5 / pvMag;
      }
      gl!.uniform2f(pointerVelLoc, pvx, pvy);
      gl!.uniform1f(pointerStrengthLoc, pointerStrength);
      gl!.clearColor(0, 0, 0, 0);
      gl!.clear(gl!.COLOR_BUFFER_BIT);
      gl!.drawArrays(gl!.TRIANGLE_STRIP, 0, 4);
    }

    function loop(now: number) {
      raf = requestAnimationFrame(loop);
      if (document.hidden) {
        // 暂停期间同步 scroll 基线，回来不跳变
        lastScrollY = window.scrollY;
        lastFrame = now;
        flowVel = 0;
        pointerStrength = 0;
        pointerVelX = 0;
        pointerVelY = 0;
        return;
      }
      if (now - lastDraw < 1000 / 30) return; // 30fps 上限
      lastDraw = now;
      draw(now);
    }

    function startLoop() {
      cancelAnimationFrame(raf);
      if (reduced.matches || !animated) {
        draw(performance.now());
        return;
      }
      raf = requestAnimationFrame(loop);
    }

    const onResize = () => {
      if (reduced.matches || !animated) draw(performance.now());
    };
    window.addEventListener("resize", onResize);
    // passive 监听不阻塞滚动；触摸滑动同样触发 pointermove，
    // 与滚动驱动叠加。canvas 本身 pointer-events none，不挡点击。
    window.addEventListener("pointermove", onPointerMove, {
      passive: true,
    });
    window.addEventListener("pointerdown", onPointerMove, {
      passive: true,
    });
    reduced.addEventListener("change", startLoop);
    compact.addEventListener("change", onResize);
    startLoop();

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerdown", onPointerMove);
      reduced.removeEventListener("change", startLoop);
      compact.removeEventListener("change", onResize);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
  }, [animated]);

  if (failed) return <div className="sa-hero-veil" />;
  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="sa-hero-liquid"
    />
  );
}

function HeroBackground({
  mode,
  progress,
  phase,
}: SceneProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const withinVideoRange = useRef(true);

  const [failed, setFailed] = useState(false);

  const animated = mode !== "static";
  const mobile = mode === "mobile";
  const mounted = animated && !failed;

  const backgroundOpacity = useTransform(progress, (value) => {
    if (!animated) return 1;
    return 1 - linear(value, 0.44, 0.82);
  });

  const backgroundTransform = useTransform(progress, (value) => {
    if (!animated) return "none";

    const t = smoothstep(value, 0.05, 0.85);
    const scale = mix(1, 1.015, t);

    return `translateY(${-1.2 * t}svh) scale(${scale})`;
  });

  const syncPlayback = useCallback(() => {
    const video = videoRef.current;
    const value = progress.get();

    if (value >= 0.92) {
      withinVideoRange.current = false;
    } else if (value <= 0.84) {
      withinVideoRange.current = true;
    }

    if (!video) return;

    // 俄罗斯方块拼装节奏按原速播放。
    video.playbackRate = 1;

    const shouldPlay =
      mounted && withinVideoRange.current && !document.hidden;

    if (!shouldPlay) {
      if (!video.paused) video.pause();
      return;
    }

    if (video.paused) {
      // 自动播放受限时保留海报兜底（首屏不设播放按钮）。
      void video.play().catch(() => {});
    }
  }, [mounted, progress]);

  useMotionValueEvent(progress, "change", (value) => {
    if (
      (value >= 0.92 && withinVideoRange.current) ||
      (value <= 0.84 && !withinVideoRange.current)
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
              onError={() => setFailed(true)}
              className="absolute inset-0 h-full w-full object-center"
              style={{
                // contain 全帧可见不裁切：拼装区完整落在首屏内，
                // 每块下落全程可见；帧底色与页面底色一致，无黑边感
                objectFit: "contain",
              }}
            />
          )}
        </motion.div>

        <div className="sa-film-mask" />
        <div className="sa-grid-lines" />
      </motion.div>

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

    const t = smoothstep(value, 0.34, 0.56);
    const y = (mobile ? -19 : -22) * t;
    const scale = mix(1, mobile ? 0.98 : 0.965, t);

    return `translateY(${y}svh) scale(${scale})`;
  });

  const eyebrowOpacity = useTransform(progress, (value) => {
    return animated ? 1 - linear(value, 0.36, 0.5) : 1;
  });

  const titleOpacity = useTransform(progress, (value) => {
    return animated ? 1 - linear(value, 0.38, 0.52) : 1;
  });

  const descriptionOpacity = useTransform(progress, (value) => {
    return animated ? 1 - linear(value, 0.35, 0.49) : 1;
  });

  const actionsOpacity = useTransform(progress, (value) => {
    return animated ? 1 - linear(value, 0.34, 0.48) : 1;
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
                  className="size-4 shrink-0 text-[#0071e3]"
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

      <motion.div
        aria-hidden="true"
        className="sa-mascot"
        style={{ opacity: actionsOpacity }}
      >
        <svg viewBox="0 0 260 248" className="sa-mascot-svg">
          <ellipse className="sa-mascot-shadow" cx="144" cy="236" rx="52" ry="9" fill="#1d1d1f" opacity="0.14" />
          <g className="sa-mascot-body">
            <ellipse cx="112" cy="222" rx="24" ry="9" fill="#1d1d1f" />
            <ellipse cx="176" cy="222" rx="24" ry="9" fill="#1d1d1f" />
            <path d="M92 152 Q64 160 54 146" stroke="#1d1d1f" strokeWidth="17" strokeLinecap="round" fill="none" />
            <g className="sa-mascot-arm">
              <path d="M194 138 Q226 118 232 84" stroke="#1d1d1f" strokeWidth="17" strokeLinecap="round" fill="none" />
              <circle cx="234" cy="78" r="11" fill="#1d1d1f" />
            </g>
            <rect x="78" y="66" width="132" height="146" rx="38" fill="#1d1d1f" />
            <g transform="rotate(-11 176 52)">
              <rect x="132" y="18" width="88" height="66" rx="20" fill="#0071e3" />
              <rect x="132" y="58" width="88" height="26" rx="13" fill="#005bb8" opacity="0.55" />
            </g>
            <circle cx="122" cy="136" r="7" fill="#ffffff" />
            <circle cx="166" cy="136" r="7" fill="#ffffff" />
            <path d="M132 156 Q144 167 156 156" stroke="#ffffff" strokeWidth="5.5" strokeLinecap="round" fill="none" />
            <circle cx="104" cy="154" r="8" fill="#0071e3" opacity="0.35" />
            <circle cx="184" cy="154" r="8" fill="#0071e3" opacity="0.35" />
          </g>
        </svg>
        <span className="sa-mascot-name">衡小匠</span>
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
      <rect width="240" height="180" fill="#ffffff" />
      <rect x="15" y="13" width="22" height="5" rx="1.5" fill="#141416" />
      <g fill="#b9bbbe">
        <rect x="156" y="14" width="18" height="2.5" rx="1" />
        <rect x="181" y="14" width="18" height="2.5" rx="1" />
        <rect x="206" y="14" width="18" height="2.5" rx="1" />
      </g>
      <path d="M14 26H226" stroke="#d8d9d6" strokeWidth=".9" />
      <rect x="15" y="36" width="100" height="62" rx="4" fill="#e3e1d8" />
      <circle cx="65" cy="67" r="17" fill="none" stroke="#a5854f" strokeWidth="1.4" />
      <circle cx="65" cy="67" r="3" fill="#a5854f" />
      <path d="M65 50V84M48 67H82" stroke="#a5854f" strokeOpacity=".5" />
      <rect x="127" y="36" width="98" height="28" rx="4" fill="#f3f1ea" />
      <rect x="137" y="45" width="52" height="4" rx="1.5" fill="#3c3f45" />
      <rect x="137" y="54" width="70" height="2.5" rx="1" fill="#b9bbbe" />
      <rect x="127" y="70" width="98" height="28" rx="4" fill="#efeee9" />
      <rect x="137" y="79" width="44" height="4" rx="1.5" fill="#3c3f45" />
      <rect x="137" y="88" width="62" height="2.5" rx="1" fill="#b9bbbe" />
      <g>
        <rect x="15" y="108" width="64" height="52" rx="4" fill="#e9e7df" />
        <path d="M15 146L38 122L54 138L68 126L79 136V160H15Z" fill="#8a8d94" />
        <rect x="88" y="108" width="64" height="52" rx="4" fill="#f3f1ea" />
        <circle cx="120" cy="130" r="12" fill="#cbb27f" />
        <rect x="104" y="148" width="32" height="2.5" rx="1" fill="#b9bbbe" />
        <rect x="161" y="108" width="64" height="52" rx="4" fill="#e9e7df" />
        <path d="M168 150C182 124 204 122 218 134" fill="none" stroke="#a5854f" strokeWidth="1.3" />
        <circle cx="204" cy="128" r="3" fill="#a5854f" />
      </g>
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

      <rect x="144" y="20" width="21" height="1.5" rx=".75" fill="#141416" />

      <path
        d="M14 26H226M14 57H133M14 79H133M14 101H133M14 123H133"
        fill="none"
        stroke="#c4c8ce"
        strokeWidth=".9"
      />

      <rect x="14" y="35" width="119" height="20" rx="3" fill="#f3f1ea" />
      <rect x="19" y="43" width="59" height="3.5" rx="1.5" fill="#141416" />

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
        <path d="M122 42L125 45L122 48" stroke="#141416" />
        <path d="M122 64L125 67L122 70" />
        <path d="M122 86L125 89L122 92" />
        <path d="M122 108L125 111L122 114" />
      </g>

      <rect x="144" y="35" width="82" height="88" rx="3" fill="#efeee9" />

      <path
        d="M151 109L175 65L191 86L208 54L220 75V116H151Z"
        fill="#c9c6bb"
      />
      <path
        d="M151 112L172 94L190 102L211 78L220 88V116H151Z"
        fill="#55534c"
      />

      <circle cx="164" cy="53" r="6" fill="#ffffff" />

      <rect x="144" y="130" width="47" height="2.5" rx="1" fill="#9da7b4" />
    </svg>
  );
}

type GatherProps = {
  children: ReactNode;
  className?: string;
  fromX?: number;
  fromY?: number;
  fromScale?: number;
  range?: readonly [number, number];
};

/**
 * 星轨收拢：卡片从规整网格外缘沿水平/垂直方向落入 Bento。
 * 只动画 transform/opacity；static（含 reduced-motion）直出终态。
 */
function Gather({
  children,
  className,
  fromX = 0,
  fromY = 24,
  fromScale = 1,
  range = [0, 0.72],
}: GatherProps) {
  const { mode, pageY, viewport } = useHomeMotion();
  const anchorRef = useRef<HTMLDivElement>(null);
  const anchorTop = useMotionValue(0);
  const enabled = mode !== "static";
  const mobile = mode === "mobile";

  useLayoutEffect(() => {
    if (!enabled) return;
    const anchor = anchorRef.current;
    if (!anchor) return;
    function measure() {
      if (!anchor) return;
      anchorTop.set(anchor.getBoundingClientRect().top + window.scrollY);
    }
    measure();
    return viewport.on("change", measure);
  }, [anchorTop, enabled, viewport]);

  const amount = useTransform(() => {
    if (!enabled) return 1;
    const { height, maxScroll } = viewport.get();
    if (height <= 0 || maxScroll <= 0) return 1;
    const top = anchorTop.get();
    const finish = Math.min(top - height * 0.52, maxScroll);
    const begin = Math.min(top - height * 0.94, finish - 1);
    const q = linear(pageY.get(), begin, finish);
    return SECTION_EASE(linear(q, range[0], range[1]));
  });

  const transform = useTransform(amount, (value) => {
    if (!enabled || value >= 0.99999) return "none";
    const rest = 1 - value;
    const x = (mobile ? 0 : fromX) * rest;
    const y = fromY * rest;
    const scale = mix(fromScale, 1, value);
    return `translate(${x}px, ${y}px) scale(${scale})`;
  });

  return (
    <div ref={anchorRef} className={cn("min-w-0", className)}>
      <motion.div
        className="sa-gather"
        style={{ opacity: amount, transform }}
      >
        {children}
      </motion.div>
    </div>
  );
}

const MATERIAL_SLIPS = [
  { icon: FileText, label: "公司介绍", note: "文档资料" },
  { icon: LayoutGrid, label: "产品资料", note: "条目与参数" },
  { icon: ImageIcon, label: "品牌图片", note: "照片与素材" },
] as const;

const STYLE_SAMPLES = [
  { name: "画册", note: "大图留白", artwork: <AlbumArtwork />, selected: true },
  { name: "网格", note: "秩序栅格", artwork: <GridArtwork />, selected: false },
  { name: "目录", note: "条目索引", artwork: <CatalogueArtwork />, selected: false },
] as const;

const WORKBENCH_STEPS = [
  {
    title: "材料已导入",
    description: "公司介绍与产品资料已整理。",
    status: "已确认",
    done: true,
  },
  {
    title: "版式气质已选定",
    description: "按所选风格编排栏目与图文。",
    status: "已确认",
    done: true,
  },
  {
    title: "内容预览已检查",
    description: "逐页查看文案与图片，可微调。",
    status: "已确认",
    done: true,
  },
  {
    title: "发布前确认",
    description: "确认无误后，由你一键发布。",
    status: "待你确认",
    done: false,
  },
] as const;

function CollageSection() {
  return (
    <section aria-labelledby="collage-title" className="sa-collage">
      <div className="sa-collage-inner">
        <Gather fromY={28} range={[0.7, 1]}>
          <div className="sa-collage-head">
            <span aria-hidden="true" className="sa-star-line">
              <span className="sa-star-node" />
            </span>
            <p className="sa-collage-eyebrow">从材料，到网站</p>
            <h2 id="collage-title" className="sa-collage-title">
              <span className="sa-nowrap">你给材料，</span>
              <span className="sa-nowrap">衡图落成一座站</span>
            </h2>
            <p className="sa-collage-sub">
              <span className="sa-nowrap">导入文档与产品资料，</span>
              <span className="sa-nowrap">选定版式气质，</span>
              <br className="sa-mobile-br" />
              <span className="sa-nowrap">在工作台预览微调——</span>
              <span className="sa-nowrap">确认无误，</span>
              <br className="sa-mobile-br" />
              <span className="sa-nowrap">再由你一键发布。</span>
            </p>
          </div>
        </Gather>

        <Gather fromY={36} fromScale={0.92} range={[0.3, 0.95]} className="sa-window-wrap">
          <figure className="sa-window-figure">
            <div className="sa-window">
              <div aria-hidden="true" className="sa-window-bar">
                <span className="sa-window-dots">
                  <i />
                  <i />
                  <i />
                </span>
                <span className="sa-window-url">lanfeng.atcode.asia</span>
                <span className="sa-window-bar-spacer" />
              </div>
              <a
                href={DEMO_URL}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="在新标签页打开岚峰虚构演示站"
                className="sa-window-shot"
              >
                <img
                  src="/lanfeng-shot.webp"
                  alt="岚峰虚构演示站首页截图"
                  loading="lazy"
                  decoding="async"
                  className="sa-window-image"
                />
              </a>
            </div>
            <figcaption className="sa-window-caption">
              <span id="lanfeng-note">岚峰 · 虚构演示站，非客户案例</span>
              <a
                href={DEMO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="sa-window-link"
              >
                打开演示站
                <ArrowUpRight aria-hidden="true" className="size-4" strokeWidth={1.8} />
                <span className="sr-only">（在新标签页打开）</span>
              </a>
            </figcaption>
          </figure>
        </Gather>

        <div className="sa-bento">
          <span aria-hidden="true" className="sa-track-line">
            <i className="sa-track-node sa-track-node-left" />
            <i className="sa-track-node sa-track-node-right" />
          </span>

          <Gather fromX={-48} fromY={20} range={[0.08, 0.82]}>
            <article aria-labelledby="materials-title" className="sa-bento-card sa-materials">
              <div>
                <h3 id="materials-title" className="sa-card-title">材料与风格</h3>
                <p className="sa-card-desc">
                  导入文档与产品资料，选一种版式气质。
                </p>
              </div>

              <ul aria-label="可导入的材料" className="sa-slips">
                {MATERIAL_SLIPS.map((slip) => (
                  <li key={slip.label} className="sa-slip">
                    <slip.icon aria-hidden="true" className="sa-slip-icon" strokeWidth={1.7} />
                    <span className="sa-slip-text">
                      <strong>{slip.label}</strong>
                      <small>{slip.note}</small>
                    </span>
                  </li>
                ))}
              </ul>

              <p aria-hidden="true" className="sa-materials-flow">
                <span className="sa-flow-line" />
                <span className="sa-flow-node" />
                <span>AI 依据材料组织栏目与图文</span>
                <span className="sa-flow-line" />
              </p>

              <ul aria-label="风格示例" className="sa-samples">
                {STYLE_SAMPLES.map((sample) => (
                  <li
                    key={sample.name}
                    className={cn("sa-sample", sample.selected && "sa-sample-selected")}
                  >
                    <span className="sa-sample-art">{sample.artwork}</span>
                    <span className="sa-sample-meta">
                      <strong>{sample.name}</strong>
                      <small>{sample.selected ? "已选定" : sample.note}</small>
                      {sample.selected && (
                        <Check aria-hidden="true" className="sa-sample-check" strokeWidth={2.4} />
                      )}
                    </span>
                  </li>
                ))}
              </ul>
              <span aria-hidden="true" className="sa-samples-hint">
                <i className="sa-hint-active" />
                <i />
                <i />
              </span>
            </article>
          </Gather>

          <Gather fromX={48} fromY={20} range={[0.14, 0.88]}>
            <article aria-labelledby="workbench-title" className="sa-bento-card sa-workbench">
              <div className="sa-workbench-head">
                <div>
                  <h3 id="workbench-title" className="sa-card-title">工作台 · 发布前确认</h3>
                  <p className="sa-card-desc">
                    预览可微调，发布前逐项确认。
                  </p>
                </div>
                <span className="sa-demo-chip">界面示意</span>
              </div>

              <ol className="sa-steps">
                {WORKBENCH_STEPS.map((step) => (
                  <li key={step.title} className="sa-step">
                    <span
                      aria-hidden="true"
                      className={cn("sa-step-mark", step.done ? "sa-step-done" : "sa-step-current")}
                    >
                      {step.done ? (
                        <Check className="size-3.5" strokeWidth={2.6} />
                      ) : (
                        <i className="sa-step-dot" />
                      )}
                    </span>
                    <span className="sa-step-text">
                      <strong>{step.title}</strong>
                      <small>{step.description}</small>
                    </span>
                    {step.done ? (
                      <span className="sr-only">{step.status}</span>
                    ) : (
                      <span className="sa-step-status sa-step-status-current">
                        {step.status}
                      </span>
                    )}
                  </li>
                ))}
              </ol>

              <div className="sa-workbench-foot">
                <p>预览不等于上线；首次公开发布前需开通托管服务。</p>
                <a href="/console" className="sa-confirm-button">
                  确认发布
                </a>
              </div>
            </article>
          </Gather>
        </div>
      </div>
    </section>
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
  --sa-surface: #f6f6f4;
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
  height: 185svh;
}

.sa-home[data-mode="mobile"] .sa-track {
  height: 165svh;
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
  /* 不设 isolation：液态 canvas（fixed z1）要能排在 hero 背景 z0 与
     文案 z10 之间，隔离会把文案困在 screen 的层叠上下文里 */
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
  align-items: flex-start;
  justify-content: center;
  padding: calc(var(--sa-nav) + 1.2svh) 64px 28px;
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
  background: transparent;
}

.sa-film {
  position: absolute;
  inset: 0;
  will-change: transform, opacity;
  background-color: transparent;
  /* 视频/海报帧边缘渐隐，融入整页液态底，不露帧矩形边 */
  -webkit-mask-image: radial-gradient(ellipse 105% 92% at 50% 40%, black 55%, transparent 92%);
  mask-image: radial-gradient(ellipse 105% 92% at 50% 40%, black 55%, transparent 92%);
  background-image: url("/hero-poster.jpg");
  background-position: center;
  background-size: contain;
  background-repeat: no-repeat;
  transform-origin: center;
}

.sa-film::after {
  content: "";
  position: absolute;
  inset: 0;
  opacity: .045;
  mix-blend-mode: overlay;
  pointer-events: none;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2'/%3E%3C/filter%3E%3Crect width='160' height='160' filter='url(%23n)'/%3E%3C/svg%3E");
}

/* 简约灰白色液态背景 canvas：整页 fixed，z-index 1 排在 hero 背景
   （.sa-environment z0，含不透明视频帧）之上、文案 z10/吉祥物 z9
   之下，multiply 让液态透过帧的近白底色，首屏中间与两侧连成一片；
   内容段同为 z1 但 DOM 在 canvas 之后故排在其上，collage z30、
   导航 z50，纯白卡与导航不被染色 */
.sa-hero-liquid {
  position: fixed;
  inset: 0;
  z-index: 1;
  width: 100%;
  height: 100%;
  pointer-events: none;
  mix-blend-mode: multiply;
}

/* sa-story 不抬 z-index：其内部 hero 背景 z0 < 液态 canvas z1 <
   文案 z10 的层序要能在同一层叠上下文里成立 */
.sa-home > section[id],
.sa-home > div:not(.sa-height-probe):not(.sa-hero-veil) {
  position: relative;
  z-index: 1;
}

/* 页脚与整页同底：液态透出（仅首页有 .sa-home） */
body:has(.sa-home) footer {
  position: relative;
  z-index: 1;
  background: transparent;
}

/* WebGL 不可用时的回退：灰白径向渐变，不用大面积 filter blur；
   动画只动 transform/opacity，mask 双写 */
.sa-hero-veil {
  position: fixed;
  inset: 0;
  z-index: 1;
  pointer-events: none;
  background:
    radial-gradient(60% 55% at 30% 35%, rgba(160, 166, 175, .16) 0%, rgba(160, 166, 175, 0) 60%),
    radial-gradient(55% 50% at 72% 60%, rgba(190, 195, 202, .14) 0%, rgba(190, 195, 202, 0) 62%);
  opacity: .9;
  animation: sa-veil-drift 24s ease-in-out infinite alternate;
}

@keyframes sa-veil-drift {
  from { transform: translate3d(-1.5%, -1.5%, 0) scale(1.02); opacity: .86; }
  to { transform: translate3d(1.5%, 1.5%, 0) scale(1.04); opacity: .96; }
}

.sa-film-mask {
  position: absolute;
  inset: 0;
  background:
    linear-gradient(
      180deg,
      rgba(245, 245, 247, 0) 0%,
      rgba(245, 245, 247, 0) 82%,
      rgba(245, 245, 247, .75) 94%,
      rgba(245, 245, 247, 1) 100%
    );
}

/* 背景细横竖线网格：发丝线、低对比，呼应方块拼装的网格，不抢标题 */
.sa-grid-lines {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background-image:
    linear-gradient(to right, rgba(29, 29, 31, .055) 1px, transparent 1px),
    linear-gradient(to bottom, rgba(29, 29, 31, .055) 1px, transparent 1px);
  background-size: 72px 72px;
  background-position: center top;
  -webkit-mask-image: radial-gradient(ellipse 90% 80% at 50% 38%, black 30%, transparent 78%);
  mask-image: radial-gradient(ellipse 90% 80% at 50% 38%, black 30%, transparent 78%);
}

.sa-home[data-mode="static"] .sa-environment::after {
  content: "";
  position: absolute;
  inset: auto 0 0;
  height: 24%;
  background: linear-gradient(to bottom, transparent, #f6f6f4);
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

.sa-mascot {
  position: absolute;
  z-index: 9;
  right: clamp(16px, 4.5vw, 72px);
  bottom: 11svh;
  width: clamp(76px, 8.5vw, 118px);
  pointer-events: none;
  text-align: center;
}
.sa-mascot-svg { display: block; width: 100%; height: auto; overflow: visible; }
.sa-mascot-name {
  display: inline-block;
  margin-top: 2px;
  padding: 2px 10px;
  border-radius: 999px;
  background: rgba(255,255,255,.82);
  color: #424245;
  font-size: 12px;
  font-weight: 550;
  backdrop-filter: blur(8px);
}
.sa-mascot-body {
  transform-origin: 144px 224px;
  animation: sa-mascot-hop 1.6s cubic-bezier(.45,0,.55,1) infinite;
}
.sa-mascot-shadow {
  transform-origin: 144px 236px;
  animation: sa-mascot-shadow 1.6s cubic-bezier(.45,0,.55,1) infinite;
}
.sa-mascot-arm {
  transform-origin: 196px 140px;
  animation: sa-mascot-wave 4.8s ease-in-out infinite;
}
@keyframes sa-mascot-hop {
  0%, 100% { transform: translateY(0) scale(1.04, .94); }
  18% { transform: translateY(-4px) scale(.98, 1.02); }
  45% { transform: translateY(-26px) scale(.99, 1.03) rotate(-2deg); }
  62% { transform: translateY(-28px) scale(1, 1.02) rotate(2deg); }
  82% { transform: translateY(0) scale(1.05, .93); }
  92% { transform: translateY(-3px) scale(1, 1); }
}
@keyframes sa-mascot-shadow {
  0%, 82%, 100% { transform: scaleX(1); opacity: .16; }
  45%, 62% { transform: scaleX(.62); opacity: .07; }
}
@keyframes sa-mascot-wave {
  0%, 62%, 100% { transform: rotate(0deg); }
  70% { transform: rotate(-16deg); }
  78% { transform: rotate(10deg); }
  86% { transform: rotate(-14deg); }
  94% { transform: rotate(6deg); }
}
@media (max-width: 767px) {
  .sa-mascot { right: 10px; bottom: 8svh; width: 68px; }
  .sa-mascot-name { font-size: 11px; padding: 1px 8px; }
}
@media (prefers-reduced-motion: reduce) {
  .sa-mascot-body, .sa-mascot-shadow, .sa-mascot-arm { animation: none; }
}

.sa-eyebrow {
  margin: 0 0 10px;
  color: #0071e3;
  font-size: 15px;
  font-weight: 550;
  line-height: 1.5;
  letter-spacing: .045em;
}

.sa-hero-title {
  margin: 0;
  color: #1d1d1f;
  font-size: clamp(44px, min(5.2vw, 7.6svh), 68px);
  font-weight: 680;
  line-height: 1.12;
  letter-spacing: -.03em;
  text-wrap: balance;
}

.sa-hero-title span {
  color: #0071e3;
  white-space: nowrap;
}

.sa-hero-description {
  max-width: 900px;
  margin: 16px auto 0;
  color: #6e6e73;
  font-size: 17px;
  font-weight: 400;
  line-height: 1.55;
  letter-spacing: -.01em;
  text-wrap: balance;
}

.sa-hero-actions {
  margin-top: 20px;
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
  background: #141416;
  color: #fff;
  /* transition 写常态：按下与松手都有过渡；:active 不设 hover 门槛，触摸端同样生效 */
  transition: transform 180ms cubic-bezier(.22, 1, .36, 1),
    background-color 180ms cubic-bezier(.22, 1, .36, 1);
}

.sa-primary:hover {
  background: #2c2c30;
}

.sa-primary:active {
  background: #141416;
  transform: scale(.97);
}

.sa-secondary {
  gap: 3px;
  padding-inline: 8px;
  border-radius: 5px;
  color: #2b2926;
  transition: transform 180ms cubic-bezier(.22, 1, .36, 1);
}

.sa-secondary:hover,
.sa-packages:hover {
  text-decoration: underline;
  text-underline-offset: 4px;
}

.sa-secondary:active,
.sa-packages:active {
  transform: scale(.97);
}

.sa-points {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 8px 28px;
  width: fit-content;
  max-width: 100%;
  margin: 14px auto 0;
  padding: 8px 18px;
  border: 1px solid rgba(29, 29, 31, .06);
  border-radius: 999px;
  background: rgba(245, 245, 247, .78);
  -webkit-backdrop-filter: blur(10px) saturate(1.4);
  backdrop-filter: blur(10px) saturate(1.4);
  color: rgba(43, 41, 38, .78);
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
  transition: transform 180ms cubic-bezier(.22, 1, .36, 1);
}

/* 观星落卷：零倾斜 Bento，宣纸冷灰底 + 纯白卡 */
.sa-collage {
  position: relative;
  z-index: 30;
  margin-top: -88svh;
  background: transparent;
  color: #141416;
}

.sa-home[data-mode="mobile"] .sa-collage {
  margin-top: -68svh;
}

.sa-home[data-mode="static"] .sa-collage {
  margin-top: 0;
  background: transparent;
}

.sa-collage-inner {
  width: 100%;
  max-width: 1200px;
  margin-inline: auto;
  padding: 7svh 48px 128px;
}

.sa-gather {
  height: 100%;
  min-width: 0;
}

.sa-collage-head {
  max-width: 800px;
  margin-inline: auto;
  text-align: center;
}

.sa-star-line {
  position: relative;
  display: block;
  width: 1px;
  height: 72px;
  margin: 0 auto 28px;
  background: linear-gradient(to bottom, rgba(20, 20, 22, 0), rgba(20, 20, 22, .22));
}

.sa-star-node {
  position: absolute;
  bottom: -2px;
  left: 50%;
  width: 4px;
  height: 4px;
  border-radius: 999px;
  background: #b89b5e;
  transform: translateX(-50%);
}

.sa-nowrap {
  display: inline-block;
  white-space: nowrap;
}

.sa-mobile-br {
  display: none;
}

.sa-collage-eyebrow {
  margin: 0;
  color: #5a5c62;
  font-size: 13px;
  font-weight: 550;
  line-height: 1.5;
  letter-spacing: .14em;
}

.sa-collage-title {
  margin: 14px 0 0;
  color: #141416;
  font-size: clamp(32px, 3.6vw, 48px);
  font-weight: 600;
  line-height: 1.18;
  letter-spacing: -.03em;
  text-wrap: balance;
}

.sa-collage-sub {
  max-width: 640px;
  margin: 18px auto 0;
  color: #5a5c62;
  font-size: 17px;
  line-height: 1.6;
  text-wrap: balance;
}

.sa-window-wrap {
  margin-top: 56px;
}

.sa-window-figure {
  max-width: 1080px;
  margin: 0 auto;
}

.sa-window {
  overflow: hidden;
  border: 1px solid rgba(20, 20, 22, .06);
  border-radius: 20px;
  background: #fff;
  box-shadow: 0 24px 64px rgba(20, 20, 22, .08), 0 4px 16px rgba(20, 20, 22, .04);
}

.sa-window-bar {
  display: flex;
  align-items: center;
  gap: 16px;
  height: 44px;
  padding-inline: 18px;
  border-bottom: 1px solid rgba(20, 20, 22, .06);
  background: #fff;
}

.sa-window-dots {
  display: inline-flex;
  gap: 7px;
  flex: none;
}

.sa-window-dots i {
  width: 10px;
  height: 10px;
  border-radius: 999px;
  background: #e3e3df;
}

.sa-window-url {
  flex: 1;
  max-width: 360px;
  margin-inline: auto;
  padding: 5px 14px;
  border-radius: 999px;
  background: #f6f6f4;
  color: #5a5c62;
  font-size: 12.5px;
  line-height: 1.4;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.sa-window-bar-spacer {
  flex: none;
  width: 44px;
}

.sa-window-shot {
  display: block;
  background: #fff;
  /* 整图大面积链接不缩放（会露边），按压只微降 opacity */
  transition: opacity 180ms cubic-bezier(.22, 1, .36, 1);
}

.sa-window-shot:active {
  opacity: .92;
}

.sa-window-image {
  display: block;
  width: 100%;
  height: auto;
  aspect-ratio: 1080 / 558;
  object-fit: cover;
  object-position: 50% 0%;
}

.sa-window-caption {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-top: 14px;
  padding-inline: 4px;
  color: #5a5c62;
  font-size: 13.5px;
  font-weight: 500;
  line-height: 1.5;
}

.sa-window-link {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: 3px;
  min-height: 32px;
  color: #141416;
  font-weight: 550;
  text-decoration: none;
  transition: transform 180ms cubic-bezier(.22, 1, .36, 1);
}

.sa-window-link:hover {
  text-decoration: underline;
  text-underline-offset: 4px;
}

.sa-window-link:active {
  transform: scale(.97);
}

.sa-bento {
  position: relative;
  display: grid;
  grid-template-columns: 5fr 7fr;
  gap: 24px;
  margin-top: 24px;
}

.sa-track-line {
  position: absolute;
  top: -13px;
  right: 6%;
  left: 6%;
  height: 1px;
  background: rgba(20, 20, 22, .16);
  pointer-events: none;
}

.sa-track-node {
  position: absolute;
  top: 50%;
  width: 4px;
  height: 4px;
  border-radius: 999px;
  background: #b89b5e;
  transform: translate(-50%, -50%);
}

.sa-track-node-left { left: 21%; }
.sa-track-node-right { left: 71%; }

.sa-bento-card {
  display: flex;
  height: 100%;
  flex-direction: column;
  padding: 32px;
  border: 1px solid rgba(20, 20, 22, .06);
  border-radius: 20px;
  background: #fff;
  box-shadow: 0 8px 28px rgba(20, 20, 22, .04);
}

.sa-card-title {
  margin: 0;
  color: #141416;
  font-size: 20px;
  font-weight: 600;
  line-height: 1.35;
  letter-spacing: -.02em;
}

.sa-card-desc {
  margin: 8px 0 0;
  color: #5a5c62;
  font-size: 14px;
  line-height: 1.55;
}

.sa-materials {
  justify-content: space-between;
  gap: 24px;
}

.sa-slips {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.sa-slip {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  padding: 14px;
  border: 1px solid rgba(20, 20, 22, .06);
  border-radius: 12px;
  background: #f7f6f3;
}

.sa-slip-icon {
  flex: none;
  width: 20px;
  height: 20px;
  color: #5a5c62;
}

.sa-slip-text {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 1px;
}

.sa-slip-text strong {
  color: #141416;
  font-size: 14px;
  font-weight: 550;
  line-height: 1.4;
  white-space: nowrap;
}

.sa-slip-text small {
  color: #7a7d84;
  font-size: 12px;
  line-height: 1.4;
  white-space: nowrap;
}

.sa-materials-flow {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 0;
  color: #5a5c62;
  font-size: 13px;
  line-height: 1.5;
  white-space: nowrap;
}

.sa-flow-line {
  flex: 1;
  height: 1px;
  background: rgba(20, 20, 22, .1);
}

.sa-flow-node {
  flex: none;
  width: 4px;
  height: 4px;
  border-radius: 999px;
  background: #b89b5e;
}

.sa-samples {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.sa-sample {
  overflow: hidden;
  border: 1px solid rgba(20, 20, 22, .08);
  border-radius: 12px;
  background: #fff;
}

.sa-sample-selected {
  border-color: #141416;
  box-shadow: inset 0 0 0 1px #141416;
}

.sa-sample-art {
  position: relative;
  display: block;
  aspect-ratio: 1 / 0.86;
  overflow: hidden;
  border-bottom: 1px solid rgba(20, 20, 22, .06);
  background: #fff;
}

.sa-sample-art .sa-artwork {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
}

.sa-sample-meta {
  display: flex;
  align-items: baseline;
  gap: 6px;
  padding: 10px 12px 11px;
}

.sa-sample-meta strong {
  color: #141416;
  font-size: 14px;
  font-weight: 550;
  line-height: 1.4;
}

.sa-sample-meta small {
  color: #7a7d84;
  font-size: 12px;
  line-height: 1.4;
  white-space: nowrap;
}

.sa-sample-check {
  align-self: center;
  width: 14px;
  height: 14px;
  margin-left: auto;
  color: #b89b5e;
}

.sa-samples-hint {
  display: none;
}

.sa-workbench-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}

.sa-demo-chip {
  flex: none;
  margin-top: 2px;
  padding: 4px 10px;
  border: 1px solid rgba(20, 20, 22, .12);
  border-radius: 999px;
  color: #5a5c62;
  font-size: 12px;
  font-weight: 550;
  line-height: 1.5;
  white-space: nowrap;
}

.sa-steps {
  position: relative;
  display: flex;
  flex: 1;
  flex-direction: column;
  justify-content: space-between;
  gap: 6px;
  margin: 24px 0 0;
  padding: 0;
  list-style: none;
}

.sa-steps::before {
  content: "";
  position: absolute;
  top: 18px;
  bottom: 18px;
  left: 13px;
  width: 1px;
  background: rgba(20, 20, 22, .12);
}

.sa-step {
  position: relative;
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 8px 0;
}

.sa-step-mark {
  z-index: 1;
  display: grid;
  flex: none;
  width: 27px;
  height: 27px;
  place-items: center;
  border-radius: 999px;
  background: #fff;
}

.sa-step-done {
  background: #141416;
  color: #fff;
}

.sa-step-current {
  border: 1.5px solid #b89b5e;
}

.sa-step-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: #b89b5e;
}

.sa-step-text {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 2px;
}

.sa-step-text strong {
  color: #141416;
  font-size: 15px;
  font-weight: 600;
  line-height: 1.45;
}

.sa-step-text small {
  color: #5a5c62;
  font-size: 13.5px;
  line-height: 1.55;
}

.sa-step-status {
  flex: none;
  padding: 3px 10px;
  border-radius: 999px;
  background: #f6f6f4;
  color: #7a7d84;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.5;
  white-space: nowrap;
}

.sa-step-status-current {
  background: #f7f1e3;
  color: #8a6f3c;
  font-weight: 600;
}

.sa-workbench-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  margin-top: 24px;
  padding-top: 22px;
  border-top: 1px solid rgba(20, 20, 22, .08);
}

.sa-workbench-foot p {
  margin: 0;
  color: #5a5c62;
  font-size: 13px;
  line-height: 1.6;
}

.sa-confirm-button {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding-inline: 24px;
  border-radius: 999px;
  background: #141416;
  color: #fff;
  font-size: 15px;
  font-weight: 550;
  line-height: 1.2;
  text-decoration: none;
  /* 已有 background-color 过渡与按压 transform 并入同一条声明，不互相覆盖 */
  transition: background-color 180ms cubic-bezier(.22, 1, .36, 1),
    transform 180ms cubic-bezier(.22, 1, .36, 1);
}

.sa-confirm-button:hover {
  background: #2c2c30;
}

.sa-confirm-button:active {
  transform: scale(.97);
}

@media (max-width: 1023px) {
  .sa-collage-inner {
    padding-inline: 32px;
  }

  .sa-bento {
    grid-template-columns: 1fr 1fr;
  }

  .sa-slips {
    grid-template-columns: 1fr;
  }

  .sa-samples {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

@media (max-width: 767px) {
  .sa-collage-inner {
    padding: 0 20px 88px;
  }

  .sa-star-line {
    height: 36px;
    margin-bottom: 18px;
  }

  .sa-collage-title {
    font-size: clamp(30px, 8.4vw, 36px);
  }

  .sa-collage-sub {
    font-size: 15.5px;
    line-height: 1.65;
  }

  .sa-mobile-br {
    display: block;
  }

  .sa-window-wrap {
    margin-top: 28px;
  }

  .sa-window {
    border-radius: 16px;
  }

  .sa-window-bar {
    height: 32px;
    gap: 10px;
    padding-inline: 12px;
  }

  .sa-window-dots {
    gap: 5px;
  }

  .sa-window-dots i {
    width: 8px;
    height: 8px;
  }

  .sa-window-url {
    padding: 3px 10px;
    font-size: 11.5px;
  }

  .sa-window-bar-spacer {
    width: 37px;
  }


  .sa-window-caption {
    font-size: 12.5px;
  }

  .sa-bento {
    grid-template-columns: 1fr;
    gap: 16px;
    margin-top: 20px;
  }

  .sa-track-line {
    top: -11px;
    right: 10%;
    left: 10%;
  }

  .sa-bento-card {
    padding: 22px 20px;
    border-radius: 18px;
  }

  .sa-materials {
    gap: 18px;
  }

  .sa-slips {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }

  .sa-slip {
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
    padding: 12px;
  }

  .sa-slip-text small {
    display: none;
  }

  .sa-samples {
    display: flex;
    gap: 12px;
    margin-inline: -20px;
    padding-inline: 20px;
    overflow-x: auto;
    scroll-snap-type: x mandatory;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
  }

  .sa-samples::-webkit-scrollbar {
    display: none;
  }

  .sa-sample {
    flex: 0 0 62%;
    scroll-snap-align: start;
  }

  .sa-samples-hint {
    display: flex;
    justify-content: center;
    gap: 6px;
    margin-top: -6px;
  }

  .sa-samples-hint i {
    width: 5px;
    height: 5px;
    border-radius: 999px;
    background: rgba(20, 20, 22, .34);
  }

  .sa-samples-hint .sa-hint-active {
    background: #141416;
  }

  .sa-steps {
    margin-top: 18px;
  }

  .sa-step {
    gap: 13px;
    padding: 8px 0;
  }

  .sa-step-text small {
    font-size: 13px;
  }

  .sa-workbench-foot {
    flex-direction: column;
    align-items: stretch;
    gap: 14px;
  }

  .sa-confirm-button {
    width: 100%;
  }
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
        rgba(246, 246, 244, 0) 0%,
        rgba(246, 246, 244, 0) 80%,
        rgba(246, 246, 244, .12) 88%,
        rgba(246, 246, 244, .38) 95%,
        rgba(246, 246, 244, 1) 100%
      );
  }

  .sa-eyebrow {
    margin-bottom: 14px;
    font-size: 14px;
  }

  .sa-hero-title {
    font-size: clamp(30px, 8.6vw, 38px);
    line-height: 1.12;
    letter-spacing: -.03em;
  }

  .sa-hero-description {
    max-width: 350px;
    margin-top: 12px;
    /* 移动端液态灰峰值加深到 #a8b2c0，副标题同步加深一档保对比度 */
    color: #515154;
    font-size: 15px;
    line-height: 1.55;
  }

  .sa-hero-actions {
    margin-top: 16px;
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
    margin-top: 12px;
    font-size: 12px;
  }

  .sa-points li {
    gap: 3px;
  }

  .sa-points svg {
    width: 14px;
    height: 14px;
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
    color: #2b2926;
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

  /* 上面只压时长不取消终态：按压缩放/材质漂移在 reduced-motion 下显式取消 */
  .sa-home .sa-primary:active,
  .sa-home .sa-secondary:active,
  .sa-home .sa-packages:active,
  .sa-home .sa-window-link:active,
  .sa-home .sa-confirm-button:active {
    transform: none;
  }

  .sa-home .sa-window-shot:active {
    opacity: 1;
  }

  .sa-home .sa-hero-veil {
    animation: none;
  }
}

@media print {
  .sa-environment,
  .sa-hero-liquid,
  .sa-hero-veil {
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

        {/* 整页灰白液态背景：fixed z1，hero 背景之上、文案与内容段之下 */}
        <LiquidGrayWhite animated={animated} />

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

            </div>
          </div>
        </section>

        <CollageSection />

        {children}
      </div>
    </HomeMotionContext.Provider>
  );
}
