# 首页全屏视频候选：开源视觉源调研（2026-12-21）

背景：现线上浅色等高线全屏视频被用户否（「大白板上面几道波纹」）。要求：首页一整个视频占满、零汉字、简约但有真实视觉冲击（马斯克/苹果级），先出 3 候选选定再部署。本次只做候选，未改线上。

## 开源源（逐个核 LICENSE，只用 MIT/Apache/BSD）

| 项目 | 许可证 | 用途 | 结论 |
|---|---|---|---|
| mrdoob/three.js | MIT | WebGL 引擎、Points 粒子、ShaderMaterial | ✅ 可用 |
| tengbao/vanta | MIT | WAVES/FOG/BIRDS/NET 动态背景（three.js/p5） | ✅ 可用（p5 依赖为 LGPL，只用 three 路径） |
| PavelDoGreat/WebGL-Fluid-Simulation | MIT | GPU 流体（curl/bloom/sunrays） | ✅ 可用，B 候选流体色带手法来源 |
| stegu/webgl-noise（ashima） | MIT | simplex/Perlin GLSL 噪声 | ✅ 可用，三支的 fbm 噪声骨架 |
| AleBrito124356/threejs-hero-collection | MIT | particles / aurora(fbm 域扭曲) / terrain(wireframe 滚动) 单文件 hero | ✅ 可用，三支方向对应参考 |
| CK42BB/procedural-landscapes-threejs | MIT | fbm/ridged 地形、坡度材质 | ✅ 参考（C 地形塑形） |
| Shadertoy 单作 | 默认保留权利 | — | ❌ 只参考手法、重写，不抄代码 |
| Codrops demo | 逐个不一 | — | ⚠️ 未逐个核前不用 |

台账说明：本次候选为 numpy 程序化原创渲染，借鉴上述 MIT 项目的通用技术手法（fbm 域扭曲、粒子流场、流体色带、地形投影），未复制其代码。选定后若改真 WebGL 接入，须保留相应 MIT 版权声明并记入 library/SOURCES.md。

## 三候选

- A 深空星云流场（SpaceX/xAI 气质）：深蓝黑星云 + 粒子旋涡流场
- B 极光液态玻璃（苹果质感）：深靛底 + 饱满极光色带 + 玻璃扫光
- C 地形飞行穿越：发光线框山地峡谷向地平线日出推进

产物目录：`~/workspace/goals/sitepilot-no-code-platform-development/hidden_files/hero-candidates-20261221/`
（每支横版/竖版 mp4 + 桌面/移动代表帧 + render_candidates.py）

## 候选 A 精修上线（2026-12-21 晚，用户点赞批准）

- 方向：深空星云粒子环流精修。gpt-6.3-astra+max 主导规格与逐轮评审（relay 日志
  `hidden_files/next-migration/relay63.log`），numpy 程序化原创渲染（手法借鉴上表 MIT
  项目，未复制代码；library/SOURCES.md 为组件库生成台账，不适用本视频）。
- 精修要点：中心青蓝雾团压暗收细为极淡薄纱+细丝、环心留暗承接白色标语；粒子三层
  景深（远虚/中/近锐+辉光）、8% 粒子流光拖尾、环流光波+克制摆动（无缝循环）；
  两道发丝轨道弧强化秩序感；橙金收至右下窄弧；移动端环倾角加大、顶弧硬遮罩断口
  去传送门感。标语/导航改浅色字适配深色首屏，深→浅过渡沿用滚动淡出+底部渐变遮罩。
- 评审：原候选 7.6 → 桌面 8.6（v17 锁版）/ 移动 8.6（v26），均过 8.5 门槛。
- 成片：横版 1440×810、竖版 720×1280，12s/24fps/H.264 CRF23 无缝循环零文字；
  体积横版 1.97MB（≤2.5MB 目标）、竖版 1.41MB。poster 同步更新。
  sha256 横 `23524f49…` 竖 `4412aa76…`。
