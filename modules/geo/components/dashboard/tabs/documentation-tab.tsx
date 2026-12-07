"use client";

import { useState } from "react";

type DocSection = {
  id: string;
  title: string;
  icon: string;
  content: string[];
};

const sections: DocSection[] = [
  {
    id: "overview",
    title: "概览",
    icon: "📖",
    content: [
      "GEO/AEO Tracker 是一个本地优先的开源情报仪表盘，用于监测品牌在 DeepSeek、豆包、元宝、文心一言和千问 等 AI 模型中的呈现情况。",
      "所有数据都保存在浏览器中（localStorage + IndexedDB）。仅在你通过已配置的 API 主动发起抓取或分析时，数据才会离开本机。",
      "主要功能：多模型品牌跟踪、可见度评分、情感分析、引用发现、竞品分析和 AEO 网站审计。",
    ],
  },
  {
    id: "project-settings",
    title: "项目设置",
    icon: "⚙️",
    content: [
      "配置品牌信息：名称、别名、网站 URL、行业、目标关键词和简短描述。",
      "这些背景信息会注入每条 AI 提示词，使分析始终贴合你的业务。",
      "品牌别名用于跟踪缩写或非正式名称（例如用“示例品牌”指代“示例品牌科技有限公司”）。",
      "需要重新开始时，可以在此标签页重置所有数据。",
    ],
  },
  {
    id: "prompt-hub",
    title: "监测问题",
    icon: "💬",
    content: [
      "新增希望持续监测的完整问题，选择行业问或品牌问，并配置监测平台。",
      "通过问题列表管理监测开关、问题分组和平台范围，计划按每日频率执行。",
      "问题与分组按品牌隔离，支持搜索、筛选、批量启停及 Excel 导出。",
      "每日计划积分根据当前平台价格和截图存证选项预估，实际以有效采集记录为准。",
    ],
  },
  {
    id: "responses",
    title: "模型回答",
    icon: "📝",
    content: [
      "按提示词分组浏览已收集的全部 AI 模型回答。",
      "每条回答显示：服务商徽标、可见度得分（0–100）、情感标签、品牌与竞品高亮以及引用来源。",
      "可按模型或情感筛选，也可按日期或得分排序。",
      "顶部洞察栏展示汇总统计：平均得分、品牌提及率、情感分布和各模型平均分。",
      "展开回答卡片即可阅读完整 AI 回答，其中品牌词以蓝色高亮，竞品词以橙色高亮。",
    ],
  },
  {
    id: "visibility-analytics",
    title: "可见度分析",
    icon: "📊",
    content: [
      "通过趋势折线图跟踪品牌平均可见度得分随时间的变化。",
      "图表展示所有提示词和模型的每日平均可见度百分比。",
      "摘要卡片显示总体平均可见度和情感分布（正面、中性、负面、褒贬不一、未提及）。",
      "可将全部运行数据或趋势数据导出为 CSV，供外部分析使用。",
    ],
  },
  {
    id: "citations",
    title: "引用",
    icon: "🔗",
    content: [
      "分析 AI 模型在回答中最常引用哪些 URL 和域名。",
      "浏览高频引用域名排行榜，按 URL 或域名搜索，并按引用数、页面数、提示词数或字母顺序排序。",
      "可在域名视图和 URL 视图之间切换。",
      "按最低引用次数筛选，并将完整表格导出为 CSV。",
      "你的网站会显示“你的网站”标记，方便快速查看自己的域名是否被引用。",
      "引用机会指标：统计未提及品牌的回答中被引用的独立域名数量，这些域名可作为外联目标。",
    ],
  },
  {
    id: "battlecards",
    title: "竞品分析",
    icon: "🏆",
    content: [
      "在项目设置登记品牌官网，在“自有文章”维护已发布文章；在竞品分析填写竞品名称、别名与官网。",
      "在监测问题运行监测。只要同题同轮有一个平台同时提及品牌并引用登记文章，这一组有效回答就会收录。",
      "运行官网对比后，点击检查项可复核来源，也可导出中文 HTML 报告或 CSV 明细。",
    ],
  },
  {
    id: "aeo-audit",
    title: "AEO 审计",
    icon: "✅",
    content: [
      "输入任意 URL，运行答案引擎优化（AEO）审计。",
      "检查项包括：是否存在 llms.txt、Schema/结构化数据信号、BLUF（结论先行）内容清晰度和技术就绪度。",
      "每个检查项按可发现性、结构、内容、技术和渲染分类，并显示通过状态和详细说明。",
      "总分（0–100）反映页面在 AI 生成的回答中被展示的准备程度。",
    ],
  },
  {
    id: "sro-analysis",
    title: "SRO 分析",
    icon: "📡",
    content: [
      "搜索结果优化（SRO）针对任意 URL + 关键词组合运行分析流程，综合平台引用、搜索结果、页面内容和网站背景生成建议。搜索溯源在此处显示为已跳过。",
      "阶段 1 — 跨平台引用：通过 GEO 服务采集 DeepSeek、豆包、元宝、文心一言和千问的回答，检查哪些平台引用了你的 URL。",
      "阶段 2 — 搜索结果数据：获取真实的自然搜索结果，确定你的排名和主要竞品。",
      "阶段 3 — 页面抓取：抓取目标页面及排名靠前的竞品页面，用于内容比较。",
      "阶段 4 — 网站背景：从首页提取关键信息，生成符合网站背景的建议。",
      "阶段 5 — 大语言模型分析：综合所有收集到的数据，生成 SRO 得分（0–100）、可执行建议、内容缺口和竞品洞察。",
      "结果包括：总分环形图、平台引用网格、搜索结果排名表、按优先级排列的建议及行动项、内容缺口和竞品洞察。",
      "SRO 标签页会在后台保持挂载，分析运行期间可切换到其他标签页，进度会持续保留。",
      "注意：真实平台采集任务可能耗时数分钟，请以 GEO 服务返回的任务状态和完成结果为准。",
    ],
  },
  {
    id: "rank-signal",
    title: "排名信号",
    icon: "🧪",
    content: [
      "排名信号在分析运行后显示于 SRO 标签页中，与 SRO 得分的实时溯源占比并列，作为成对偏好的代理指标。方法参考 DEJAN AI 的 Rank Signal（dejan.ai/optimizer-sample）。",
      "文本段落来自你的页面和前 3 个竞品；若不足 40 段，则继续抓取搜索结果前 10 名中的其余页面，将样本池补充至 60 段。每次试验将一段文本编辑成仅有一个文本特征差异的两个版本（包含/不含）。评判模型查看问题和两个版本，不接收 URL，并从中选择一个。选择包含该特征的版本即视为胜出。",
      "胜出次数采用 Jeffreys 后验分布 Beta(wins + 0.5, losses + 0.5) 和 95% 区间评分。规则：区间高于 50% 表示正向效果，低于 50% 表示负向效果；其余情况下，n 至少为 40 时表示无明确效果，试验少于 20 次时表示结论不确定。",
      "仅在 n = 20、30 和 40 时读取结论（每次运行最多 40 次试验）。当特征没有真实效果时，这可将错误结论的比例维持在约 8%。",
      "统计功效有限：n = 40 时，真实胜率为 70% 的效果约有 74% 的概率被确认，真实胜率为 65% 的效果约有一半概率被确认。“无明确效果”不等于“没有效果”。“全部运行”视图会汇总多次运行的试验，但仅用于描述性统计。",
      "S00 是安慰剂对照：在保持事实和长度相近的前提下改写已有句子，内容实质保持一致。其区间反映评判模型对任意编辑的反应程度；由大语言模型构建、且区间与其重叠的信号会标记为“处于编辑偏差范围内”。",
      "费用：使用默认模型且 n = 40 时，每个大语言模型构建的信号约 $0.28，每个代码构建的信号约 $0.07；完整运行费用低于默认 $5 上限。服务端还实施每小时费用上限（RANK_SIGNAL_MAX_USD_PER_HOUR，默认 $10）和模型白名单。每次运行补充小样本池需要调用一次 Bright Data SERP，并发起最多 10 次 Web Unlocker 请求（缓存 30 分钟，供后续信号复用）。",
    ],
  },
  {
    id: "workspaces",
    title: "多品牌工作区",
    icon: "🏢",
    content: [
      "为每个需要跟踪的品牌或客户创建独立工作区。",
      "各工作区拥有独立的设置、提示词、运行记录和数据，彼此完全隔离。",
      "通过侧边栏品牌选择器即时切换工作区。",
      "所有工作区数据均保存在本地浏览器中。",
    ],
  },
  {
    id: "scoring",
    title: "可见度评分",
    icon: "🎯",
    content: [
      "真实监测结果由 GEO 服务的 AI 判定提供品牌提及、引用、竞品和情感信息。指数仅按 AI 判定的品牌提及计 50 分、已引用计 50 分，不使用正则匹配或品牌排名打分。",
      "情感支持正面、中性、负面、褒贬不一和未提及。",
      "可见度得分用于比较同一品牌在不同提示词、平台和时间的表现；演示数据中的得分仅用于展示界面。",
      "判定结果以服务端返回为准，原始回答与引用来源可在“模型回答”中核对。",
    ],
  },
  {
    id: "models",
    title: "支持的 AI 模型",
    icon: "🤖",
    content: [
      "通过 GEO 服务采集真实平台回答，跟踪器支持 5 个 AI 平台：",
      "• DeepSeek — 深度求索 AI 助手",
      "• 豆包 — 字节跳动 AI 助手",
      "• 元宝 — 腾讯 AI 助手",
      "• 文心一言 — 百度 AI 助手",
      "• 千问 — 阿里巴巴 AI 助手",
      "在工具栏中启用或停用模型，可同时在任意模型组合上运行提示词。",
    ],
  },
  {
    id: "data-privacy",
    title: "数据与隐私",
    icon: "🔒",
    content: [
      "所有数据通过 localStorage 和 IndexedDB 保存在本地浏览器中。",
      "运行品牌监测时，提示词和品牌配置会发送至 GEO 服务；运行分析时，相关数据会发送至已配置的大语言模型 API。",
      "可从“可见度分析”标签页将全部数据导出为 CSV。",
      "使用“项目设置”中的“重置数据”按钮，永久删除当前工作区的全部已存储数据。",
      "采用 BYOK（自备密钥）架构，由你提供自己的 API 密钥。",
    ],
  },
  {
    id: "api-routes",
    title: "API 路由",
    icon: "🛰️",
    content: [
      "除 GEO 品牌监测任务外，跟踪器还提供以下分析和存储接口：",
      "品牌监测通过 GEO 服务创建并轮询采集任务，返回真实平台回答、引用来源和 AI 判定结果；具体接口以当前服务配置为准。",
      "• POST /api/analyze — 通过 OpenRouter 执行大语言模型推理，用于历史文本分析流程。在 Node.js 运行时中执行。",
      "• POST /api/audit — AEO 网站审计。抓取 URL，检查 llms.txt、Schema.org、BLUF 密度、标题结构等。",
      "• POST /api/sro-analyze — SRO 最终分析。接收收集到的全部数据（溯源信息、平台、搜索结果、抓取页面、网站背景），返回 SRO 总分和建议。",
      "• POST /api/serp — 通过 Bright Data SERP API 获取指定关键词的自然搜索结果。",
      "• POST /api/site-context — 抓取首页，提取元信息、标题和关键短语等核心背景，用于 SRO 分析。",
      "• POST /api/unlocker — 通过 Bright Data Web Unlocker 抓取一个或多个 URL。支持单个 url 或批量 urls 模式。",
      "SRO 跨平台引用复用 GEO 采集结果，检查 DeepSeek、豆包、元宝、文心一言和千问中的品牌引用情况。",
      "• POST /api/bulk-sro — SSE 流式端点，用于同时对多个关键词运行 SRO 分析。",
      "• POST /api/rank-signal — 排名信号的 SSE 流式端点。在抓取的页面上运行单个信号的成对 A/B 试验，流式返回进度、检查点和结果。GET 返回信号列表和允许使用的评判模型。",
      "• GET/PUT/DELETE /api/state：通过你自己的 Supabase 项目提供可选云同步。需要 STATE_SYNC_SECRET 和 x-sync-secret 请求头；未配置云同步时返回 503。",
      "所有路由均包含输入验证和错误处理。多数路由使用内存缓存，以降低 API 费用。",
    ],
  },
  {
    id: "environment",
    title: "环境配置",
    icon: "🔑",
    content: [
      "品牌监测使用服务端配置的 GEO 服务，采集平台为 DeepSeek、豆包、元宝、文心一言和千问。连接地址及采集登录状态由服务端管理。",
      "• OPENROUTER_KEY — OpenRouter API 密钥，用于大语言模型推理（SRO 最终分析、网站背景提取）。",
      "品牌监测无需配置旧 AI Scraper 数据集 ID。",
      "独立的搜索结果、页面抓取和排名信号功能仍按各自服务端配置运行；请参考部署环境说明。",
      "• RANK_SIGNAL_JUDGE_MODEL — 排名信号评判模型（默认：google/gemini-3.6-flash）。",
      "• RANK_SIGNAL_REWRITE_MODEL — 构建包含/不含特征版本对的模型（默认使用 OPENROUTER_MODEL，其次为 google/gemini-3.5-flash）。",
      "• RANK_SIGNAL_ALLOWED_MODELS — 排名信号可使用的模型列表，以英文逗号分隔（默认为上述两个模型）。每个模型还需在价格表中有对应条目。",
      "• RANK_SIGNAL_MAX_USD_PER_HOUR — 服务端排名信号每小时费用上限（默认：10）。按实例保存在内存中，可限制突发调用，但不构成全局限制。",
      "将 .env.example 复制为 .env 并填入密钥，即可开始使用。",
    ],
  },
];

export function DocumentationTab() {
  const [activeSection, setActiveSection] = useState("overview");
  const [search, setSearch] = useState("");

  const filteredSections = search.trim()
    ? sections.filter(
        (s) =>
          s.title.toLowerCase().includes(search.toLowerCase()) ||
          s.content.some((line) =>
            line.toLowerCase().includes(search.toLowerCase()),
          ),
      )
    : sections;

  const current = sections.find((s) => s.id === activeSection);

  return (
    <div className="flex flex-col gap-4 md:flex-row">
      {/* Sidebar TOC */}
      <div className="w-full md:w-52 md:shrink-0">
        <div className="mb-3">
          <input
            type="text"
            placeholder="搜索文档…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="bd-input w-full rounded-lg px-3 py-2 text-sm"
          />
        </div>
        <nav className="flex gap-1 overflow-x-auto md:block md:max-h-[65vh] md:space-y-0.5 md:overflow-x-visible md:overflow-y-auto">
          {filteredSections.map((section) => (
            <button
              key={section.id}
              onClick={() => {
                setActiveSection(section.id);
                setSearch("");
              }}
              className={`flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors md:w-full ${
                activeSection === section.id
                  ? "bg-th-accent-soft text-th-text-accent font-medium"
                  : "text-th-text-secondary hover:bg-th-card-hover hover:text-th-text"
              }`}
            >
              <span className="text-sm">{section.icon}</span>
              <span className="truncate">{section.title}</span>
            </button>
          ))}
        </nav>
      </div>

      {/* Content */}
      <div className="min-w-0 flex-1">
        {current ? (
          <div>
            <div className="mb-4 flex items-center gap-3">
              <span className="text-2xl">{current.icon}</span>
              <h2 className="text-lg font-semibold text-th-text">
                {current.title}
              </h2>
            </div>
            <div className="space-y-3">
              {current.content.map((line, i) => {
                if (line.startsWith("• ")) {
                  return (
                    <div
                      key={i}
                      className="ml-4 flex items-start gap-2 text-sm text-th-text-secondary leading-relaxed"
                    >
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-th-accent" />
                      <span>{line.slice(2)}</span>
                    </div>
                  );
                }
                return (
                  <p
                    key={i}
                    className="text-sm leading-relaxed text-th-text-secondary"
                  >
                    {line}
                  </p>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="py-8 text-center text-sm text-th-text-muted">
            {search
              ? `没有与“${search}”匹配的文档。`
              : "请从侧边栏选择章节。"}
          </div>
        )}

        {/* Quick nav */}
        {current && (
          <div className="mt-6 flex items-center gap-2 border-t border-th-border pt-4">
            {(() => {
              const idx = sections.findIndex((s) => s.id === current.id);
              const prev = idx > 0 ? sections[idx - 1] : null;
              const next = idx < sections.length - 1 ? sections[idx + 1] : null;
              return (
                <>
                  {prev && (
                    <button
                      onClick={() => setActiveSection(prev.id)}
                      className="flex items-center gap-1.5 rounded-lg border border-th-border px-3 py-1.5 text-xs text-th-text-secondary hover:bg-th-card-hover transition-colors"
                    >
                      ← {prev.title}
                    </button>
                  )}
                  <div className="flex-1" />
                  {next && (
                    <button
                      onClick={() => setActiveSection(next.id)}
                      className="flex items-center gap-1.5 rounded-lg border border-th-border px-3 py-1.5 text-xs text-th-text-secondary hover:bg-th-card-hover transition-colors"
                    >
                      {next.title} →
                    </button>
                  )}
                </>
              );
            })()}
          </div>
        )}
      </div>
    </div>
  );
}
