/* 品牌配置：衡图 SiteAtlas */
window.BRAND = { name: "衡图", en: "SiteAtlas", mark: "衡", slogan: "衡图 SiteAtlas · 给材料，AI 建站，你确认上线。" };
document.addEventListener("DOMContentLoaded", () => {
  document.querySelectorAll("[data-brand-name]").forEach(e => e.textContent = window.BRAND.name);
  document.querySelectorAll("[data-brand-mark]").forEach(e => e.textContent = window.BRAND.mark);
  document.querySelectorAll("[data-brand-slogan]").forEach(e => e.textContent = window.BRAND.slogan);
});
