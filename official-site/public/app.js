// SiteAtlas official site — consultation form submission (no framework).
// Secondary path only: building a site is self-serve in /console.
(function () {
  "use strict";
  var yearEl = document.getElementById("year");
  if (yearEl) yearEl.textContent = String(new Date().getFullYear());

  var form = document.getElementById("inquiry-form");
  if (!form) return;
  var status = document.getElementById("form-status");
  var btn = document.getElementById("submit-btn");

  function setStatus(text, kind) {
    status.textContent = text;
    status.className = "form-status" + (kind ? " " + kind : "");
  }

  function markInvalid(el, bad) {
    if (el) el.classList.toggle("invalid", !!bad);
  }

  form.addEventListener("submit", function (ev) {
    ev.preventDefault();
    var company = document.getElementById("f-company");
    var person = document.getElementById("f-person");
    var contact = document.getElementById("f-contact");
    var message = document.getElementById("f-message");
    var consent = document.getElementById("f-consent");
    var honeypot = document.getElementById("f-website-url");
    var needEl = form.querySelector('input[name="need"]:checked');

    var problems = [];
    markInvalid(company, !company.value.trim());
    if (!company.value.trim()) problems.push("公司名称");
    markInvalid(person, !person.value.trim());
    if (!person.value.trim()) problems.push("联系人");
    markInvalid(contact, !contact.value.trim());
    if (!contact.value.trim()) problems.push("手机号或邮箱");
    if (!consent.checked) problems.push("同意勾选");

    if (problems.length) {
      setStatus("还差：" + problems.join("、") + "，填好再提交。", "err");
      return;
    }

    btn.disabled = true;
    btn.textContent = "提交中…";
    setStatus("", "");

    fetch("/api/inquiry", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        company: company.value.trim(),
        contactPerson: person.value.trim(),
        contact: contact.value.trim(),
        need: needEl ? needEl.value : "unsure",
        message: message.value.trim(),
        consent: true,
        websiteUrl: honeypot ? honeypot.value : ""
      })
    })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          return { ok: res.ok, status: res.status, data: data };
        });
      })
      .then(function (r) {
        if (r.ok) {
          form.reset();
          setStatus("留言已收到。想直接开始建站的话，点上方「开始建站」进控制台即可，不用等回复。", "ok");
          btn.textContent = "已提交";
          setTimeout(function () {
            btn.disabled = false;
            btn.textContent = "提交咨询";
          }, 4000);
        } else if (r.status === 429) {
          setStatus("提交太频繁了，请过几分钟再试。", "err");
          btn.disabled = false;
          btn.textContent = "提交咨询";
        } else {
          setStatus((r.data && r.data.error) || "提交失败，请检查填写内容后重试。", "err");
          btn.disabled = false;
          btn.textContent = "提交咨询";
        }
      })
      .catch(function () {
        setStatus("网络出了问题，提交没有成功，请稍后重试。", "err");
        btn.disabled = false;
        btn.textContent = "提交咨询";
      });
  });
})();
