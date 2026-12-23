// 衡图品牌标：四圆角方块拼装，右上蓝块（Concept A 衡方块，2026-12-23 定版）
// 矢量资产同源于 web/public/brand/{logo,logo-mono,logo-reversed,mark*}.svg
export function BrandMark({
  className = "size-9",
  variant = "color",
}: {
  className?: string;
  variant?: "color" | "mono" | "reversed";
}) {
  const ink =
    variant === "reversed" ? "#ffffff" : "#1d1d1f";
  const accent = variant === "mono" ? ink : "#0071e3";
  const cells: Array<[number, number, string]> = [
    [0, 0, ink],
    [54, 0, accent],
    [0, 54, ink],
    [54, 54, ink],
  ];
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 96 96"
      className={`${className} shrink-0`}
      role="presentation"
    >
      {cells.map(([x, y, fill]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width="42" height="42" rx="13" fill={fill} />
      ))}
    </svg>
  );
}

export function BrandLockup({
  markClassName = "size-9",
  nameClassName = "text-[17px] leading-5",
}: {
  markClassName?: string;
  nameClassName?: string;
}) {
  return (
    <>
      <BrandMark className={markClassName} />
      <span aria-hidden="true" className="flex flex-col gap-0.5">
        <span className={`${nameClassName} font-semibold tracking-[0.04em]`}>
          衡图
        </span>
        <span className="text-[10px] leading-3 font-medium tracking-[0.16em] text-muted-foreground">
          SITEATLAS
        </span>
      </span>
    </>
  );
}
