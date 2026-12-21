#!/usr/bin/env python3
import argparse
import math
from pathlib import Path
from time import perf_counter

import numpy as np
from PIL import Image


# 成片规格。240 帧采样 [0, 10) 秒。
WIDTH, HEIGHT = 1280, 720
FPS, PERIOD_SECONDS = 24, 10
FRAME_COUNT = FPS * PERIOD_SECONDS
POSTER_FRAME = 36
PNG_COMPRESSION = 1          # PNG 无损。低压缩级别缩短逐帧写盘时间。
POSTER_QUALITY = 94

# sRGB 配色。光晕和线条在画布上做普通 alpha 混合。
PAGE_RGB = np.array((245, 245, 247), dtype=np.float32)       # #f5f5f7
COPY_PAPER_RGB = np.array((252, 253, 254), dtype=np.float32) # 标题区的冷白纸面
WASH_RGB = np.array((184, 216, 248), dtype=np.float32)        # 宽幅浅蓝色带
LINE_RGB = np.array((68, 140, 213), dtype=np.float32)        # #448cd5
NODE_RGB = np.array((0, 113, 227), dtype=np.float32)         # #0071e3

# 文字区。坐标以画布宽高为 1，过渡带用 smoothstep 羽化。
COPY_HALF_WIDTH = 0.31
COPY_SIDE_FEATHER = 0.14
COPY_TOP, COPY_BOTTOM = 0.23, 0.70
COPY_TOP_FEATHER, COPY_BOTTOM_FEATHER = 0.12, 0.13
COPY_WASH_REDUCTION = 0.95    # 文字区保留 5% 的色带强度
COPY_LINE_ALPHA = 0.056
COPY_LINE_WIDTH_PX = 1.35

# 线场。基准线数决定平均线距，负斜率使线向右上抬升。
BASE_LINE_COUNT = 21.6
DIAGONAL_SLOPE = -0.34
VERTICAL_SWAY = 0.033
SWAY_PHASE = 0.45
LINE_ALPHA = 0.32
LINE_WIDTH_PX = 1.65
MAJOR_SPACING = 5             # 每五条线有一条略清晰的主线
MAJOR_EXTRA_ALPHA = 0.048      # 外侧主线峰值 alpha 为 0.46
MAJOR_EXTRA_WIDTH_PX = 0.55

# 每组参数为（振幅，横向频率，时间倍频，初相位）。
# 时间倍频均为整数。负值让次级形变沿相反方向推进。
BEND_WAVES = (
    (0.078, 0.87, 1, 0.36),
    (0.022, 1.72, -2, -0.52),
    (0.010, 2.40, 1, 0.94),
)
DENSITY_WAVES = (
    (0.220, 0.82, 1, 2.58),   # 主线束从左向右收紧，约第 4 秒过中轴
    (0.065, 1.70, -2, -1.10),
)

# 色带参数为（中心 x、中心 y、横纵标准差、横纵漂移幅度、初相位、峰值 alpha）。
WASHES = (
    (0.20, 0.30, 0.205, 0.187, 0.155, 0.090, 0.45, 0.38),
    (0.78, 0.64, 0.224, 0.191, 0.160, 0.110, 2.44, 0.41),
    (0.50, 0.155, 0.180, 0.119, 0.000, 0.055, 0.9424777961, 0.39),
    (0.48, 0.795, 0.186, 0.145, 0.119, 0.084, 4.10, 0.40),
)

# 节点参数为（中心 x、横移幅度、初相位、等高线编号、点芯标准差 px）。
# 节点的 y 由同一条等高线解出，随该线实时形变。
NODES = (
    (0.500, 0.020, -0.6283185307, -7, 1.81),
    (0.57, 0.085, 2.10, 8, 1.55),
    (0.22, 0.100, 1.60, -6, 1.30),
    (0.78, 0.085, 4.60, 6, 1.40),
    (0.52, 0.072, -1.10, 10, 1.25),
)
NODE_CORE_ALPHA = 0.56
NODE_HALO_ALPHA = 0.085
NODE_HALO_SCALE = 2.25

# 所有帧共用同一张低幅度纸纹。
GRAIN_SEED = 104
GRAIN_SIGMA = 0.48
GRAIN_LIMIT = 1.10

# 验收取样区域。手机采用与 CSS 一致的居中 object-cover。
MOBILE_WIDTH, MOBILE_HEIGHT = 390, 760
TITLE_BOX = (0.225, 0.30, 0.775, 0.58)


def smooth01(value):
    value = np.clip(value, 0.0, 1.0)
    return value * value * (3.0 - 2.0 * value)


def copy_weight(u, v):
    horizontal = 1.0 - smooth01(
        (np.abs(u - 0.5) - COPY_HALF_WIDTH) / COPY_SIDE_FEATHER
    )
    top = smooth01((v - COPY_TOP + COPY_TOP_FEATHER) / COPY_TOP_FEATHER)
    bottom = 1.0 - smooth01((v - COPY_BOTTOM) / COPY_BOTTOM_FEATHER)
    return (top * bottom)[:, None] * horizontal[None, :]


def contour_geometry(u, angle):
    x = u - 0.5
    bend = DIAGONAL_SLOPE * x + VERTICAL_SWAY * math.cos(angle + SWAY_PHASE)
    density = np.full_like(u, BASE_LINE_COUNT)

    for amplitude, frequency, harmonic, offset in BEND_WAVES:
        bend += amplitude * np.sin(math.tau * frequency * x - harmonic * angle + offset)
    for amplitude, frequency, harmonic, offset in DENSITY_WAVES:
        wave = np.cos(math.tau * frequency * x - harmonic * angle + offset)
        density += BASE_LINE_COUNT * amplitude * wave

    return bend, density


def draw_nodes(rgb, u, bend, density, quiet, angle):
    for anchor, travel, offset, level, sigma in NODES:
        node_u = anchor + travel * math.sin(angle + offset)
        node_bend = np.interp(node_u, u, bend)
        node_density = np.interp(node_u, u, density)
        node_v = 0.5 + node_bend + level / node_density

        cx, cy = node_u * WIDTH, node_v * HEIGHT
        halo_sigma = sigma * NODE_HALO_SCALE
        pad = math.ceil(4.0 * halo_sigma)
        x0, x1 = max(0, math.floor(cx - pad)), min(WIDTH, math.ceil(cx + pad))
        y0, y1 = max(0, math.floor(cy - pad)), min(HEIGHT, math.ceil(cy + pad))
        if x0 >= x1 or y0 >= y1:
            continue

        dx = np.arange(x0, x1, dtype=np.float32) + 0.5 - cx
        dy = np.arange(y0, y1, dtype=np.float32) + 0.5 - cy
        radius_sq = dy[:, None] ** 2 + dx[None, :] ** 2
        core = np.exp(-0.5 * radius_sq / sigma**2)
        halo = np.exp(-0.5 * radius_sq / halo_sigma**2)
        alpha = NODE_CORE_ALPHA * core + NODE_HALO_ALPHA * halo
        alpha *= (1.0 - quiet[y0:y1, x0:x1]) ** 2

        patch = rgb[y0:y1, x0:x1]
        patch += alpha[..., None] * (NODE_RGB - patch)


def render_frame(index, u, v, quiet, paper, grain):
    angle = math.tau * (index % FRAME_COUNT) / FRAME_COUNT
    bend, density = contour_geometry(u, angle)

    # 分离高斯。每帧只分别计算一条横剖面和一条纵剖面，再广播相乘。
    remaining = np.ones_like(quiet)
    for x, y, sx, sy, travel_x, travel_y, offset, strength in WASHES:
        cx = x + travel_x * math.sin(angle + offset)
        cy = y + travel_y * math.cos(angle + offset)
        gx = np.exp(-0.5 * ((u - cx) / sx) ** 2)
        gy = np.exp(-0.5 * ((v - cy) / sy) ** 2)
        remaining *= 1.0 - strength * gy[:, None] * gx[None, :]

    wash = (1.0 - remaining) * (1.0 - COPY_WASH_REDUCTION * quiet)
    rgb = paper + wash[..., None] * (WASH_RGB - paper)

    # 整数相位等高线。用相位梯度将相位差换算成像素距离，
    # 再在一像素宽的边缘上平滑覆盖率。斜线和弧线都保持细腻。
    relative_y = v[:, None] - 0.5 - bend[None, :]
    field = relative_y * density[None, :]
    nearest = np.rint(field)
    field_dx = (
        relative_y * np.gradient(density)[None, :]
        - (density * np.gradient(bend))[None, :]
    )
    field_dy = density[None, :] / HEIGHT
    distance = np.abs(field - nearest) / np.hypot(field_dx, field_dy)

    major = (np.remainder(nearest, MAJOR_SPACING) == 0).astype(np.float32)
    open_area = 1.0 - quiet
    width = COPY_LINE_WIDTH_PX + open_area * (
        LINE_WIDTH_PX - COPY_LINE_WIDTH_PX + MAJOR_EXTRA_WIDTH_PX * major
    )
    peak_alpha = COPY_LINE_ALPHA + open_area * (
        LINE_ALPHA - COPY_LINE_ALPHA + MAJOR_EXTRA_ALPHA * major
    )
    coverage = smooth01(0.5 + 0.5 * width - distance)
    rgb += (peak_alpha * coverage)[..., None] * (LINE_RGB - rgb)

    draw_nodes(rgb, u, bend, density, quiet, angle)
    rgb += grain[..., None]
    return np.clip(np.rint(rgb), 0.0, 255.0).astype(np.uint8)


def absolute_difference(a, b):
    return np.abs(a.astype(np.int16) - b.astype(np.int16))


def print_metrics(samples):
    diff = absolute_difference(samples[0], samples[FRAME_COUNT // 2])

    crop_width = round(HEIGHT * MOBILE_WIDTH / MOBILE_HEIGHT)
    crop_left = (WIDTH - crop_width) // 2
    mobile = diff[:, crop_left : crop_left + crop_width]

    x0, y0, x1, y1 = TITLE_BOX
    title = diff[
        round(y0 * HEIGHT) : round(y1 * HEIGHT),
        round(x0 * WIDTH) : round(x1 * WIDTH),
    ]

    last = FRAME_COUNT - 1
    seam = absolute_difference(samples[last], samples[0]).mean()
    adjacent = 0.5 * (
        absolute_difference(samples[last - 1], samples[last]).mean()
        + absolute_difference(samples[0], samples[1]).mean()
    )

    print(f"0 s / 5 s 全幅帧差 {diff.mean():.2f} / 255")
    print(f"0 s / 5 s 手机中心裁切帧差 {mobile.mean():.2f} / 255")
    print(f"0 s / 5 s 标题区帧差 {title.mean():.2f} / 255")
    print(f"循环接缝帧差 {seam:.2f}，接缝两侧相邻帧均值 {adjacent:.2f}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, default=Path("siteatlas-film"))
    out = parser.parse_args().out
    out.mkdir(parents=True, exist_ok=True)
    start = perf_counter()

    u = (np.arange(WIDTH, dtype=np.float32) + 0.5) / WIDTH
    v = (np.arange(HEIGHT, dtype=np.float32) + 0.5) / HEIGHT
    quiet = copy_weight(u, v)
    paper = PAGE_RGB + quiet[..., None] * (COPY_PAPER_RGB - PAGE_RGB)

    rng = np.random.default_rng(GRAIN_SEED)
    grain = rng.standard_normal((HEIGHT, WIDTH), dtype=np.float32) * GRAIN_SIGMA
    np.clip(grain, -GRAIN_LIMIT, GRAIN_LIMIT, out=grain)

    sample_indices = {0, 1, FRAME_COUNT // 2, FRAME_COUNT - 2, FRAME_COUNT - 1}
    samples = {}

    for index in range(FRAME_COUNT):
        pixels = render_frame(index, u, v, quiet, paper, grain)
        image = Image.fromarray(pixels)
        image.save(out / f"frame_{index:03d}.png", compress_level=PNG_COMPRESSION)

        if index == POSTER_FRAME:
            image.save(
                out / "poster.jpg",
                quality=POSTER_QUALITY,
                subsampling=0,
                optimize=True,
            )
        if index in sample_indices:
            samples[index] = pixels

    print_metrics(samples)
    print(f"已写入 {FRAME_COUNT} 帧和 poster.jpg，耗时 {perf_counter() - start:.1f} 秒")


if __name__ == "__main__":
    main()
