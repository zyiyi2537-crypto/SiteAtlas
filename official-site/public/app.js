/* SiteAtlas 官网交互:风格卡渲染 / 行业标签高亮 / 滚动显现 / 咨询表单 */
(function () {
  "use strict";
  var reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (location.search.indexOf("shot") > -1) document.documentElement.classList.add("shot");

  /* ---------- 年份 ---------- */
  var yearEl = document.getElementById("year");
  if (yearEl) yearEl.textContent = String(new Date().getFullYear());

  /* ---------- 风格预设:7 张卡,迷你预览由 JS 渲染 ---------- */
  var PRESETS = [
    { name: "现代商务", desc: "干净利落的企业站气质，信息层级一眼分明。", fit: "适合：贸易 / 服务 / 科技公司",
      brand: "示例企业", head: "把产品和服务<br>讲清楚", sub: "公司介绍 · 产品中心 · 联系我们", cta: "发送询盘",
      cards: ["产品中心", "服务项目", "关于我们"],
      bg: "#ffffff", nav: "#ffffff", ink: "#1d1d1f", muted: "#6e6e73", accent: "#0071e3", heroBg: "linear-gradient(120deg,#e8f1fd,#f5f5f7)", card: "#fbfbfd" },
    { name: "简约清爽", desc: "大量留白、浅色打底，像呼吸一样轻。", fit: "适合：工作室 / 咨询 / 个人品牌",
      brand: "示例工作室", head: "少即是多，<br>专注做事", sub: "作品 · 服务 · 联系方式", cta: "预约咨询",
      cards: ["精选作品", "服务流程", "客户评价"],
      bg: "#fdfefe", nav: "#ffffff", ink: "#23404a", muted: "#5b7a82", accent: "#0e9594", heroBg: "linear-gradient(120deg,#e3f6f3,#ffffff)", card: "#ffffff" },
    { name: "工业专业", desc: "深灰与钢蓝，参数、产能、产线都镇得住。", fit: "适合：制造 / 设备 / 零部件",
      brand: "示例制造", head: "精密制造，<br>参数说话", sub: "产品线 · 规格参数 · 工厂介绍", cta: "索取资料",
      cards: ["设备系列", "规格参数", "生产车间"],
      bg: "#f2f3f5", nav: "#23272e", ink: "#23272e", muted: "#5c646e", accent: "#2f6db3", heroBg: "linear-gradient(120deg,#dbe4ee,#eef1f5)", card: "#ffffff", navInk: "#ffffff" },
    { name: "经典稳重", desc: "墨绿配米白，老牌企业的从容感。", fit: "适合：集团子公司 / 传统行业",
      brand: "示例集团", head: "稳健经营，<br>值得托付", sub: "业务板块 · 企业历程 · 新闻中心", cta: "了解更多",
      cards: ["业务板块", "企业历程", "新闻中心"],
      bg: "#faf7f0", nav: "#173f35", ink: "#173f35", muted: "#6b7a6e", accent: "#b08a3c", heroBg: "linear-gradient(120deg,#e9e2cf,#faf7f0)", card: "#fffdf7", navInk: "#f3ead3" },
    { name: "活力零售", desc: "明亮撞色、圆角大按钮，逛起来想下单。", fit: "适合：零售 / 餐饮 / 消费品牌",
      brand: "示例好物", head: "新品上架，<br>逛逛再说", sub: "商品陈列 · 门店信息 · 活动文章", cta: "立即选购",
      cards: ["热卖单品", "门店地址", "本周活动"],
      bg: "#fffaf4", nav: "#ffffff", ink: "#3a2314", muted: "#8a6a52", accent: "#f26430", heroBg: "linear-gradient(120deg,#ffe3c2,#fff3e4)", card: "#ffffff" },
    { name: "深色科技", desc: "深底霓虹光，产品发布会既视感。", fit: "适合：软件 / AI / 硬件新品",
      brand: "示例科技", head: "新一代产品，<br>正式发布", sub: "产品功能 · 应用场景 · 更新动态", cta: "免费试用",
      cards: ["核心功能", "应用场景", "更新日志"],
      bg: "#0b0e17", nav: "#12172a", ink: "#e8ecf8", muted: "#93a0c2", accent: "#4da3ff", heroBg: "linear-gradient(120deg,#16224d,#0b0e17)", card: "#151b30", navInk: "#e8ecf8", dark: true },
    { name: "集团动态", desc: "动态横幅加新闻流，大集团官网的排面。", fit: "适合：集团 / 上市公司 / 多业务线",
      brand: "示例控股", head: "多元业务，<br>协同发展", sub: "子公司入口 · 新闻动态 · 投资者关系", cta: "进入官网",
      cards: ["业务矩阵", "集团新闻", "子公司"],
      bg: "#ffffff", nav: "#0a2a5e", ink: "#0a2a5e", muted: "#5a6b85", accent: "#c8102e", heroBg: "linear-gradient(115deg,#0a2a5e 0%,#1450b4 55%,#2e7fe0 100%)", card: "#f7f9fc", navInk: "#ffffff", heroInk: "#ffffff", heroMuted: "rgba(255,255,255,.78)", dark: true }
  ];

  function miniPreview(p) {
    var navInk = p.navInk || p.ink;
    var heroInk = p.heroInk || p.ink;
    var heroMuted = p.heroMuted || p.muted;
    var cards = p.cards.map(function (c) {
      return '<span class="mini-card" style="background:' + p.card + ';color:' + p.ink + '">' +
        '<i style="background:' + p.accent + '"></i>' + c + "</span>";
    }).join("");
    return '<div class="mini" style="background:' + p.bg + '" aria-hidden="true">' +
      '<div class="mini-nav" style="background:' + p.nav + ';color:' + navInk + '">' +
        '<span class="mini-brand"><i style="background:' + p.accent + '"></i>' + p.brand + "</span>" +
        '<span class="mini-links">首页&nbsp;&nbsp;产品&nbsp;&nbsp;关于&nbsp;&nbsp;联系</span>' +
      "</div>" +
      '<div class="mini-hero" style="background:' + p.heroBg + '">' +
        '<span class="mini-eyebrow" style="color:' + (p.heroInk ? "#ffd9de" : p.accent) + '">' + p.name + " · 示意</span>" +
        '<span class="mini-head" style="color:' + heroInk + '">' + p.head + "</span>" +
        '<span class="mini-sub" style="color:' + heroMuted + '">' + p.sub + "</span>" +
        '<span class="mini-cta" style="background:' + p.accent + '">' + p.cta + "</span>" +
      "</div>" +
      '<div class="mini-cards">' + cards + "</div>" +
    "</div>";
  }

  var grid = document.getElementById("styleGrid");
  if (grid) {
    grid.innerHTML = PRESETS.map(function (p) {
      return '<a class="card style-card reveal" id="style-' + p.name + '" href="/console" aria-label="用' + p.name + '风格开始建站">' +
        miniPreview(p) +
        '<div class="style-meta"><h3>' + p.name + "</h3><p>" + p.desc + "</p>" +
        '<span class="style-fit">' + p.fit + '</span><span class="style-go">用这个风格开始 →</span></div></a>';
    }).join("");
  }

  /* ---------- 行业标签 -> 滚到风格卡并高亮 ---------- */
  /* cross-page: industries -> styles.html#style-X highlights the card on load */
  if (grid && location.hash.indexOf("#style-") === 0) {
    var target = document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (target) window.setTimeout(function () {
      target.scrollIntoView({ block: "center" });
      target.classList.add("is-highlight");
    }, 350);
  }

  document.querySelectorAll(".style-tag[data-style]").forEach(function (a) {
    a.addEventListener("click", function () {
      var card = document.getElementById("style-" + a.getAttribute("data-style"));
      if (!card) return;
      window.setTimeout(function () {
        card.classList.remove("is-highlight");
        void card.offsetWidth;
        card.classList.add("is-highlight");
      }, 450);
    });
  });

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

/* GEO: rotating platform name (reduced-motion / shot mode = static) */
(function(){
  var els=document.querySelectorAll('[data-rotate]');
  if(!els.length) return;
  if(window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if(document.documentElement.classList.contains('shot')) return;
  els.forEach(function(el){
    var words=el.getAttribute('data-rotate').split(',').map(function(w){return w.trim();}).filter(Boolean);
    if(words.length<2) return;
    var i=0;
    window.setInterval(function(){
      if(document.hidden) return;
      var r=el.getBoundingClientRect();
      if(r.bottom<0||r.top>window.innerHeight) return;
      el.classList.add('is-out');
      window.setTimeout(function(){
        i=(i+1)%words.length;
        el.textContent=words[i];
        el.classList.remove('is-out');
      },330);
    },2400);
  });
})();

/* motion1:给网格子项编号做错峰;FAQ 平滑展开 */
(function(){
  document.querySelectorAll('.summary-grid,.cap-grid,.style-grid,.industry-list,.process-list,.process-track,.geo-platforms,.plan-grid').forEach(function(g){
    Array.prototype.forEach.call(g.children,function(el,i){ el.style.setProperty('--i',String(i%8)); });
  });
  document.querySelectorAll('.industry-row,.process-step,.geo-platform,.plan-card').forEach(function(el,i){
    if(!el.style.getPropertyValue('--i')) el.style.setProperty('--i',String(i%8));
  });
  if(window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.querySelectorAll('.faq-item').forEach(function(item){
    var summary=item.querySelector('summary'), body=item.querySelector('p');
    if(!summary||!body) return;
    summary.addEventListener('click',function(ev){
      if(item.open){ /* closing: animate then close */
        ev.preventDefault();
        body.animate([{opacity:1,transform:'none'},{opacity:0,transform:'translateY(-6px)'}],{duration:220,easing:'ease'}).onfinish=function(){ item.open=false; };
      }
    });
  });
})();

/* Trae 启发浅色点阵:hero/page-hero 画布点波,鼠标轻斥;reduced-motion/shot 不跑 */
(function(){
  if(window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if(document.documentElement.classList.contains('shot')) return;
  var hosts=document.querySelectorAll('.hero,.page-hero');
  hosts.forEach(function(host){
    var cv=document.createElement('canvas'); cv.className='dot-field'; cv.setAttribute('aria-hidden','true');
    host.insertBefore(cv,host.firstChild);
    var ctx=cv.getContext('2d'),W=0,H=0,mx=-999,my=-999,t=0,running=true;
    function size(){var r=host.getBoundingClientRect();W=cv.width=Math.min(r.width,1600);H=cv.height=r.height;}
    size(); window.addEventListener('resize',size);
    host.addEventListener('pointermove',function(e){var r=host.getBoundingClientRect();mx=e.clientX-r.left;my=e.clientY-r.top;});
    host.addEventListener('pointerleave',function(){mx=my=-999;});
    new IntersectionObserver(function(en){running=en[0].isIntersecting;}).observe(host);
    (function frame(){
      requestAnimationFrame(frame);
      if(!running||document.hidden) return;
      t+=0.012; ctx.clearRect(0,0,W,H);
      var gap=34;
      for(var x=gap/2;x<W;x+=gap)for(var y=gap/2;y<H;y+=gap){
        var wave=Math.sin(x*0.008+t*2)+Math.cos(y*0.01+t*1.4);
        var dx=x-mx,dy=y-my,d=Math.sqrt(dx*dx+dy*dy);
        var lift=d<150?(150-d)/150*10:0;
        var r=1.1+Math.max(0,wave)*0.55+lift*0.12;
        ctx.beginPath();
        ctx.arc(x,y-wave*2.2-lift,r,0,6.283);
        ctx.fillStyle=lift>1?'rgba(0,113,227,.5)':'rgba(0,113,227,'+(0.10+Math.max(0,wave)*0.07)+')';
        ctx.fill();
      }
    })();
  });
})();
