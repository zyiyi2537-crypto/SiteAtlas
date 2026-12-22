import test from "node:test";
import assert from "node:assert/strict";
import { themeCss, layoutSource, inquiryFormFieldsMarkup, inquiryRouteSource } from "../src/code-generator.js";

// Ports from pilot/lanfeng-rerun2-2026-12-08 (generator divergence
// audit 2026-12-22): systemic fixes that existed only on the pilot
// branch, adapted to main's tokenized theme. No Lanfeng facts/brand.

const plan = {
  routes: [
    { route: "/", page: "home", displayName: "Home" },
    { route: "/products/", page: "products", displayName: "Products" },
    { route: "/contact", page: "contact", displayName: "Contact" },
  ],
};

test("layout emits mobile menu markup the <=900px CSS expects", () => {
  const layout = layoutSource({ plan, wordmark: "Acme", lang: "zh-CN" });
  assert.match(layout, /<details className="sp-menu">/);
  assert.match(layout, /<summary aria-label="Menu"><span><\/span><\/summary>/);
  assert.match(layout, /<div className="sp-menu-panel">/);
  // Menu panel carries every route plus the inquiry CTA.
  const panel = layout.slice(layout.indexOf("sp-menu-panel"), layout.indexOf("</header>"));
  for (const route of ["/", "/products/", "/contact"]) {
    assert.ok(panel.includes(`href="${route}"`), `menu missing ${route}`);
  }
  assert.match(panel, /sp-menu-cta" href="\/contact"/);
  // Theme CSS hides header nav on mobile and shows the menu instead.
  const css = themeCss(undefined);
  assert.match(css, /\.sp-header-actions \.sp-nav, \.sp-header-cta \{ display: none; \}/);
  assert.match(css, /\.sp-menu \{ display: block; flex: none; \}/);
});

test("nav active script marks current route once for assistive tech", () => {
  const layout = layoutSource({ plan, wordmark: "Acme" });
  const match = layout.match(/__html: ("(?:[^"\\]|\\.)*sp-nav-active(?:[^"\\]|\\.)*")/);
  assert.ok(match, "nav active script embedded");
  const script = JSON.parse(match[1]);

  function run(pathname, hrefs) {
    const links = hrefs.map((href) => ({
      href,
      classes: new Set(),
      attrs: {},
      footer: href.startsWith("footer:"),
      getAttribute(name) { return name === "href" ? this.href.replace("footer:", "") : null; },
      classList: { add(c) { this.owner.classes.add(c); }, owner: null },
      setAttribute(name, value) { this.attrs[name] = value; },
      closest(sel) { return sel === ".sp-footer" && this.footer ? {} : null; },
    }));
    for (const link of links) link.classList.owner = link;
    const header = { classes: new Set(), classList: { add(c) { header.classes.add(c); } } };
    const fakeWindow = { location: { pathname } };
    const fakeDocument = {
      querySelectorAll: () => links,
      querySelector: () => header,
    };
    new Function("window", "document", script)(fakeWindow, fakeDocument);
    return { links, header };
  }

  // Trailing-slash route matches slash-less pathname; header+menu+
  // footer all get the class, only the first non-footer link gets
  // aria-current.
  const { links, header } = run("/products", ["/", "/products/", "/products/", "footer:/products/"]);
  assert.deepEqual(links.map((l) => l.classes.has("sp-nav-active")), [false, true, true, true]);
  assert.deepEqual(links.map((l) => l.attrs["aria-current"]), [undefined, "page", undefined, undefined]);
  assert.ok(header.classes.has("sp-has-active"));

  // Home route and hash CTA never false-match.
  const home = run("/", ["/", "/#contact", "/contact"]);
  assert.deepEqual(home.links.map((l) => l.classes.has("sp-nav-active")), [true, false, false]);

  const css = themeCss(undefined);
  assert.match(css, /\.sp-header\.sp-has-active \.sp-nav a \{ opacity: 0\.72; \}/);
  assert.match(css, /\.sp-header \.sp-nav a\.sp-nav-active \{[^}]*var\(--sp-amber\)/);
  assert.match(css, /\.sp-menu-panel a\.sp-nav-active/);
  assert.match(css, /\.sp-footer \.sp-nav a\.sp-nav-active/);
});

test("consent checkbox carries the required tag the CSS marker excludes", () => {
  const markup = inquiryFormFieldsMarkup();
  assert.match(markup, /sp-consent[\s\S]*<span className="sp-required-tag">必填<\/span><\/label>/);
  const css = themeCss(undefined);
  assert.match(css, /\.sp-required-tag \{[^}]*color: var\(--sp-amber\)/);
  // No Lanfeng brand color leaks into the generic generator theme.
  assert.doesNotMatch(css, /#8a5e14|#a8741f/);
});

test("inquiry route joins multi-value form fields instead of dropping all but last", () => {
  const route = inquiryRouteSource();
  assert.doesNotMatch(route, /Object\.fromEntries\(form\.entries\(\)\)/);
  assert.match(route, /entries\[key\] = key in entries \? String\(entries\[key\]\) \+ ", " \+ String\(value\) : value;/);
});
