/* SiteAtlas 官网交互:风格卡渲染 / hero 控制台动画 / 跑马灯 / 滚动显现 / 咨询表单 */
(function () {
  "use strict";
  var reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------- 年份 ---------- */
  var yearEl = document.getElementById("year");
  if (yearEl) yearEl.textContent = String(new Date().getFullYear());

  /* ---------- 风格预设:7 张卡,迷你预览由 JS 渲染 ---------- */
  var PRESETS = [
    { name: "现代商务", desc: "干净利落的企业站气质,信息层级一眼分明。", fit: "适合:贸易 / 服务 / 科技公司",
      bg: "#ffffff", nav: "#f5f5f7", ink: "#1d1d1f", accent: "#0071e3", heroBg: "linear-gradient(120deg,#e8f1fd,#f5f5f7)", card: "#fbfbfd" },
    { name: "简约清爽", desc: "大量留白、浅色打底,像呼吸一样轻。", fit: "适合:工作室 / 咨询 / 个人品牌",
      bg: "#fdfefe", nav: "#ffffff", ink: "#23404a", accent: "#0e9594", heroBg: "linear-gradient(120deg,#e3f6f3,#ffffff)", card: "#ffffff" },
    { name: "工业专业", desc: "深灰与钢蓝,参数、产能、产线都镇得住。", fit: "适合:制造 / 设备 / 零部件",
      bg: "#f2f3f5", nav: "#23272e", ink: "#23272e", accent: "#2f6db3", heroBg: "linear-gradient(120deg,#dbe4ee,#eef1f5)", card: "#ffffff", navInk: "#ffffff" },
    { name: "经典稳重", desc: "墨绿配米白,老牌企业的从容感。", fit: "适合:集团子公司 / 传统行业",
      bg: "#faf7f0", nav: "#173f35", ink: "#173f35", accent: "#b08a3c", heroBg: "linear-gradient(120deg,#e9e2cf,#faf7f0)", card: "#fffdf7", navInk: "#f3ead3" },
    { name: "活力零售", desc: "明亮撞色、圆角大按钮,逛起来想下单。", fit: "适合:零售 / 餐饮 / 消费品牌",
      bg: "#fffaf4", nav: "#ffffff", ink: "#3a2314", accent: "#f26430", heroBg: "linear-gradient(120deg,#ffe3c2,#fff3e4)", card: "#ffffff" },
    { name: "深色科技", desc: "深底霓虹光,产品发布会既视感。", fit: "适合:软件 / AI / 硬件新品",
      bg: "#0b0e17", nav: "#12172a", ink: "#e8ecf8", accent: "#4da3ff", heroBg: "linear-gradient(120deg,#16224d,#0b0e17)", card: "#151b30", navInk: "#e8ecf8", dark: true },
    { name: "集团动态", desc: "动态横幅 + 新闻流,大集团官网的排面与更新感。", fit: "适合:集团 / 上市公司 / 多业务线",
      bg: "#ffffff", nav: "#0a2a5e", ink: "#0a2a5e", accent: "#c8102e", heroBg: "linear-gradient(115deg,#0a2a5e 0%,#1450b4 55%,#2e7fe0 100%)", card: "#f7f9fc", navInk: "#ffffff", heroInk: "#ffffff", wide: true }
  ];

  function miniPreview(p) {
    var navInk = p.navInk || p.ink;
    var heroInk = p.heroInk || p.ink;
    var orb = p.dark || p.wide
      ? '<span class="orb" style="width:120px;height:120px;right:-30px;top:-40px;background:' + p.accent + '"></span>'
      : "";
    return '<div class="mini" style="background:' + p.bg + '" aria-hidden="true">' +
      '<div class="mini-nav" style="background:' + p.nav + '">' +
        '<i style="background:' + p.accent + '"></i>' +
        '<i style="width:34px;height:6px;border-radius:3px;background:' + navInk + ';opacity:.85"></i>' +
        '<b><i style="background:' + navInk + '"></i><i style="background:' + navInk + '"></i><i style="background:' + navInk + '"></i></b>' +
      "</div>" +
      '<div class="mini-hero" style="background:' + p.heroBg + '">' + orb +
        '<span class="t1" style="background:' + heroInk + '"></span>' +
        '<span class="t2" style="background:' + heroInk + '"></span>' +
        '<span class="cta" style="background:' + p.accent + '"></span>' +
      "</div>" +
      '<div class="mini-cards"><i style="background:' + p.card + '"></i><i style="background:' + p.card + '"></i><i style="background:' + p.card + '"></i></div>' +
    "</div>";
  }

  var grid = document.getElementById("styleGrid");
  if (grid) {
    grid.innerHTML = PRESETS.map(function (p) {
      return '<article class="card style-card reveal">' + miniPreview(p) +
        '<div class="style-meta"><h3>' + p.name + "</h3><p>" + p.desc + "</p>" +
        '<span class="style-fit">' + p.fit + "</span></div></article>";
    }).join("");
  }

  /* ---------- 跑马灯:复制一份内容实现无缝循环 ---------- */
  var track = document.getElementById("marqueeTrack");
  if (track && !reduced) track.innerHTML += track.innerHTML;

  /* ---------- hero 控制台:5 步循环动画 ---------- */
  var steps = Array.prototype.slice.call(document.querySelectorAll("#mockSteps li"));
  var bar = document.getElementById("mockBar");
  var status = document.getElementById("mockStatus");
  var publish = document.getElementById("mockPublish");
  var STATUS = ["正在创建项目…", "正在读取你上传的材料…", "AI 正在生成网站…", "生成完成,请预览确认", "已发布,网站上线"];
  function renderStep(active) {
    steps.forEach(function (li, i) {
      li.classList.toggle("is-done", i < active || active >= steps.length);
      li.classList.toggle("is-active", i === active);
    });
    if (bar) bar.style.width = Math.min(100, (active / steps.length) * 100 + (active < steps.length ? 10 : 0)) + "%";
    if (status) status.textContent = STATUS[Math.min(active, STATUS.length - 1)];
    if (publish) publish.classList.toggle("is-ready", active >= 3);
  }
  if (steps.length) {
    if (reduced) {
      renderStep(steps.length);
    } else {
      var cur = 0;
      renderStep(0);
      setInterval(function () {
        cur = cur >= steps.length + 1 ? 0 : cur + 1; // 末步多停一拍再重播
        renderStep(Math.min(cur, steps.length));
      }, 1500);
    }
  }

  /* ---------- 滚动显现 ---------- */
  var revealEls = document.querySelectorAll(".reveal");
  if (reduced || !("IntersectionObserver" in window)) {
    revealEls.forEach(function (el) { el.classList.add("is-in"); });
  } else {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { e.target.classList.add("is-in"); io.unobserve(e.target); }
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -40px 0px" });
    revealEls.forEach(function (el) { io.observe(el); });
  }

  /* ---------- 咨询表单:POST /api/inquiry ---------- */
  var form = document.getElementById("inquiryForm");
  if (form) {
    var submitBtn = document.getElementById("inquirySubmit");
    var statusEl = document.getElementById("inquiryStatus");
    function setStatus(text, kind) {
      statusEl.textContent = text;
      statusEl.className = "form-status" + (kind ? " is-" + kind : "");
    }
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var fd = new FormData(form);
      var payload = {
        company: String(fd.get("company") || "").trim(),
        contactPerson: String(fd.get("contactPerson") || "").trim(),
        contact: String(fd.get("contact") || "").trim(),
        need: String(fd.get("need") || ""),
        message: String(fd.get("message") || "").trim(),
        websiteUrl: String(fd.get("websiteUrl") || ""),
        consent: fd.get("consent") === "on"
      };
      if (!payload.company) return setStatus("请填写公司名称。", "err");
      if (!payload.contactPerson) return setStatus("请填写联系人。", "err");
      if (!payload.contact) return setStatus("请填写手机号或邮箱。", "err");
      if (!payload.need) return setStatus("请选择你需要什么。", "err");
      if (!payload.consent) return setStatus("请勾选同意我们联系你。", "err");

      submitBtn.disabled = true;
      submitBtn.textContent = "提交中…";
      setStatus("", "");
      fetch("/api/inquiry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      }).then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (!res.ok) throw new Error(data.error || "提交失败,请稍后再试。");
          form.reset();
          setStatus("已收到你的留言,我们会尽快联系你。想直接开始,也可以去控制台自助建站。", "ok");
        });
      }).catch(function (err) {
        setStatus(err.message || "网络似乎有问题,请稍后再试。", "err");
      }).then(function () {
        submitBtn.disabled = false;
        submitBtn.textContent = "提交留言";
      });
    });
  }
})();


/* LIGHT V3: header scroll state + hero video (poster fallback, reduced-motion pause) */
(function(){
  var header=document.querySelector('.site-header');
  function onScroll(){ if(header) header.classList.toggle('is-scrolled', window.scrollY>24); }
  window.addEventListener('scroll',onScroll,{passive:true}); onScroll();
  var video=document.getElementById('heroVideo');
  if(video && window.matchMedia('(prefers-reduced-motion: reduce)').matches){ video.removeAttribute('autoplay'); video.pause(); }
})();
