"use client";

/**
 * ShineBorder — adapted from Magic UI (MIT License, Copyright (c) Magic UI)
 * Source: https://github.com/magicuidesign/magicui/blob/main/apps/www/registry/magicui/shine-border.tsx
 * Provenance recorded in /SOURCES.md.
 *
 * Adaptation for 衡图 official site: upstream runs a permanent looping shine;
 * here the sweep only plays once while the parent `.group` is hovered/focused
 * (see `.sa-shine-border` in app/globals.css), single restrained blue-white
 * highlight, and it is fully disabled under prefers-reduced-motion.
 * Place inside a `relative` rounded container; it overlays the border only.
 */
export function ShineBorder({
  borderWidth = 1,
  shineColor = ["#7cc0ff", "#ffffff", "#0071e3"],
  className = "",
}: {
  borderWidth?: number;
  shineColor?: string | string[];
  className?: string;
}) {
  const colors = Array.isArray(shineColor) ? shineColor.join(",") : shineColor;
  return (
    <span
      aria-hidden="true"
      className={`sa-shine-border pointer-events-none absolute inset-0 rounded-[inherit] ${className}`}
      style={{
        padding: borderWidth,
        backgroundImage: `radial-gradient(transparent,transparent, ${colors},transparent,transparent)`,
        backgroundSize: "240% 240%",
        backgroundPosition: "0% 0%",
        mask: "linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)",
        maskComposite: "exclude",
        WebkitMask:
          "linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)",
        WebkitMaskComposite: "xor",
      }}
    />
  );
}
