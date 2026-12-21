import { useEffect, useRef } from "react";
import type { CSSProperties } from "react";

export type GalleryImage = {
  src: string;
  alt: string;
  kind?: "image" | "virtual";
};

export type GalleryCollageHeroProps = {
  eyebrow?: string;
  title: string;
  description?: string;
  primaryLabel: string;
  primaryHref: string;
  secondaryLabel: string;
  secondaryHref: string;
  virtualLabel: string;
  images?: GalleryImage[];
};

type GalleryTileStyle = CSSProperties & {
  "--gx": string;
  "--gy": string;
  "--gr": string;
  "--gs": string;
};

const scatter = [
  { gx: "-108px", gy: "68px", gr: "-9deg", gs: "0.58" },
  { gx: "112px", gy: "72px", gr: "12deg", gs: "0.76" },
  { gx: "88px", gy: "-96px", gr: "-11deg", gs: "0.74" },
  { gx: "-98px", gy: "-80px", gr: "9deg", gs: "0.77" },
  { gx: "106px", gy: "-54px", gr: "-8deg", gs: "0.75" },
];

export default function GalleryCollageHero({
  eyebrow = "GALLERY",
  title,
  description,
  primaryLabel,
  primaryHref,
  secondaryLabel,
  secondaryHref,
  virtualLabel,
  images = [],
}: GalleryCollageHeroProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const usableImages = images.filter((image) => image.src).slice(0, 5);
  const usesCollage = usableImages.length >= 3;

  useEffect(() => {
    const stage = stageRef.current;
    if (!usesCollage || !stage || typeof window === "undefined") return;

    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sticky = stage.querySelector<HTMLElement>(".sp-gallery-sticky");
    const tiles = Array.from(
      stage.querySelectorAll<HTMLElement>("[data-sp-gallery-tile]")
    );

    if (!sticky || tiles.length < 3 || media.matches) return;

    let frame = 0;
    let enabled = true;

    const clamp = (value: number, min: number, max: number) =>
      Math.max(min, Math.min(max, value));
    const mix = (from: number, to: number, amount: number) =>
      from + (to - from) * amount;
    const ease = (value: number) => {
      const t = clamp(value, 0, 1);
      return t * t * (3 - 2 * t);
    };

    const values = tiles.map((tile) => ({
      element: tile,
      x: parseFloat(getComputedStyle(tile).getPropertyValue("--gx")) || 0,
      y: parseFloat(getComputedStyle(tile).getPropertyValue("--gy")) || 0,
      rotation: parseFloat(getComputedStyle(tile).getPropertyValue("--gr")) || 0,
      scale: parseFloat(getComputedStyle(tile).getPropertyValue("--gs")) || 1,
      lead: tile.classList.contains("sp-gallery-card--lead"),
    }));

    const update = () => {
      frame = 0;
      if (!enabled) return;

      const distance = Math.max(0, stage.offsetHeight - sticky.offsetHeight);
      const top = parseFloat(getComputedStyle(sticky).top) || 0;
      const travelled = clamp(top - stage.getBoundingClientRect().top, 0, distance);
      const progress = distance > 0 ? travelled / distance : 1;
      const gather = ease((progress - 0.22) / 0.5);
      const expand = ease((progress - 0.68) / 0.32);

      values.forEach((tile) => {
        const x = tile.x * (1 - gather);
        const y = tile.y * (1 - gather);
        const rotation = tile.rotation * (1 - gather);
        const scale = tile.lead
          ? mix(mix(tile.scale, 0.62, gather), 1, expand)
          : mix(tile.scale, 1, gather);

        tile.element.style.transform =
          `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) rotate(${rotation.toFixed(2)}deg) scale(${scale.toFixed(4)})`;
      });
    };

    const requestUpdate = () => {
      if (!enabled || frame) return;
      frame = window.requestAnimationFrame(update);
    };

    stage.classList.add("sp-gallery-ready");
    update();
    window.addEventListener("scroll", requestUpdate, { passive: true });
    window.addEventListener("resize", requestUpdate, { passive: true });

    const onPreferenceChange = (event: MediaQueryListEvent) => {
      enabled = !event.matches;
      if (enabled) {
        stage.classList.add("sp-gallery-ready");
        update();
      } else {
        stage.classList.remove("sp-gallery-ready");
        values.forEach((tile) => tile.element.style.removeProperty("transform"));
      }
    };

    media.addEventListener?.("change", onPreferenceChange);

    return () => {
      enabled = false;
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", requestUpdate);
      window.removeEventListener("resize", requestUpdate);
      media.removeEventListener?.("change", onPreferenceChange);
      stage.classList.remove("sp-gallery-ready");
      values.forEach((tile) => tile.element.style.removeProperty("transform"));
    };
  }, [usesCollage]);

  const copy = (
    <div className="sp-gallery-copy">
      <p className="sp-gallery-eyebrow">{eyebrow}</p>
      <h1 className="sp-gallery-title">{title}</h1>
      {description ? (
        <p className="sp-gallery-description">{description}</p>
      ) : null}
      <div className="sp-gallery-actions">
        <a className="sp-gallery-button" href={primaryHref}>
          {primaryLabel}
        </a>
        <a
          className="sp-gallery-button sp-gallery-button--secondary"
          href={secondaryHref}
        >
          {secondaryLabel}
        </a>
      </div>
    </div>
  );

  const renderImage = (image: GalleryImage, index: number, animated: boolean) => {
    const vars = scatter[index] || scatter[0];
    const style: GalleryTileStyle | undefined = animated
      ? {
          "--gx": vars.gx,
          "--gy": vars.gy,
          "--gr": vars.gr,
          "--gs": vars.gs,
        }
      : undefined;
    const tileClass =
      index === 0 ? "sp-gallery-card--lead" : `sp-gallery-card--tile-${index + 1}`;

    return (
      <figure
        className={`sp-gallery-card ${tileClass}`}
        data-sp-gallery-tile={animated ? "" : undefined}
        key={`${image.src}-${index}`}
        style={style}
      >
        <img
          src={image.src}
          alt={image.alt}
          loading={index === 0 ? "eager" : "lazy"}
          decoding="async"
          fetchPriority={index === 0 ? "high" : "auto"}
        />
        {image.kind === "virtual" ? (
          <span className="sp-gallery-virtual-label">{virtualLabel}</span>
        ) : null}
      </figure>
    );
  };

  if (usesCollage) {
    return (
      <section className="sp-gallery-hero">
        <div className="sp-gallery-stage" data-sp-gallery-stage="" ref={stageRef}>
          <div className="sp-gallery-sticky">
            {copy}
            <div className="sp-gallery-board">
              {usableImages.map((image, index) =>
                renderImage(image, index, true)
              )}
            </div>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="sp-gallery-hero sp-gallery-hero--static">
      {copy}
      {usableImages.length ? (
        <div
          className={`sp-gallery-static sp-gallery-static--${usableImages.length}`}
        >
          {usableImages.map((image, index) =>
            renderImage(image, index, false)
          )}
        </div>
      ) : null}
    </section>
  );
}
