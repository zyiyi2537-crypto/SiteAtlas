// Burn5 gallery UI wiring: the 49 real component previews and 13 style
// presets must actually reach the /styles page and the console style
// gallery, with an industry filter and an honest sample-data label.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

const galleryData = JSON.parse(read('web/lib/component-gallery-data.json'));
const styleGalleryLib = read('web/lib/style-gallery.ts');
const styleGalleryUi = read('web/components/style-gallery.tsx');
const stylesPage = read('web/app/styles/page.tsx');
const materials = read('web/components/console/materials.tsx');
const dashboard = read('web/components/console/dashboard.tsx');
const presets = read('web/lib/style-presets.ts');

test('gallery data: 49 real previews, all files on disk, fictional sample data', () => {
  assert.equal(galleryData.components.length, 49);
  for (const component of galleryData.components) {
    assert.equal(component.schematic, false, component.id);
    assert.equal(component.sampleData, 'fictional', component.id);
    assert.ok(component.preview.startsWith('/component-previews/'), component.id);
    assert.ok(
      existsSync(join(root, 'web/public', component.preview)),
      `missing preview file for ${component.id}`,
    );
  }
});

test('13 style presets each have a real preview image on disk', () => {
  const previews = [...presets.matchAll(/preview: "(\/style-previews\/[^"]+)"/g)].map(
    (match) => match[1],
  );
  assert.equal(previews.length, 13);
  for (const preview of previews) {
    assert.ok(existsSync(join(root, 'web/public', preview)), `missing ${preview}`);
  }
});

test('style-gallery lib: industry filter, preset mapping, honest label', () => {
  for (const industry of ['制造', '设备', '贸易', '家居建材', '科技服务', '品牌展览']) {
    assert.ok(styleGalleryLib.includes(industry), `industry ${industry}`);
  }
  for (const styleId of galleryData.styles.map((style) => style.id)) {
    assert.ok(styleGalleryLib.includes(styleId), `gallery style ${styleId}`);
  }
  assert.match(styleGalleryLib, /真实渲染/);
  assert.match(styleGalleryLib, /示例数据/);
  assert.match(styleGalleryLib, /虚构/);
  assert.match(styleGalleryLib, /filterGalleryComponents/);
  assert.match(styleGalleryLib, /presetsForIndustry/);
  // Every component kind gets a Chinese label entry.
  for (const { kind } of galleryData.kinds) {
    assert.ok(styleGalleryLib.includes(kind), `kind label ${kind}`);
  }
});

test('styles page uses the explorer with real previews, no SVG schematics', () => {
  assert.match(stylesPage, /StylesExplorer/);
  assert.match(stylesPage, /真实渲染/);
  assert.match(stylesPage, /示例数据/);
  assert.doesNotMatch(stylesPage, /BusinessPreview|MiniNavigation|viewBox='0 0 360 220'/);
});

test('console surfaces use real preview images + industry filter + gallery', () => {
  assert.match(materials, /preset\.preview/);
  assert.match(materials, /IndustryFilterChips/);
  assert.match(materials, /ConsoleStyleGallery/);
  assert.match(materials, /SAMPLE_DATA_LABEL/);
  assert.match(dashboard, /ConsoleStyleGallery/);
  assert.match(dashboard, /SAMPLE_DATA_LABEL/);
  // Gallery UI itself renders the component preview images lazily.
  assert.match(styleGalleryUi, /loading=.lazy./);
  assert.match(styleGalleryUi, /示例数据/);
  assert.match(styleGalleryUi, /aria-pressed/);
});

test('preset colors: web gallery and console server agree (preview honesty)', () => {
  const server = read('console/server.mjs');
  const serverBlock = server.match(/const STYLE_PRESETS = \{([\s\S]*?)\n\};/)[1];
  const serverPresets = new Map(
    [...serverBlock.matchAll(/(\w+):\s*\{\s*primary: "([^"]+)", surface: "([^"]+)", text: "([^"]+)"/g)]
      .map((m) => [m[1], { primary: m[2], surface: m[3], text: m[4] }]),
  );
  const webPresets = [...presets.matchAll(
    /value: "([^"]+)"[\s\S]*?colors: \{\s*primary: "([^"]+)",\s*surface: "([^"]+)",\s*text: "([^"]+)",?\s*\}/g,
  )].map((m) => [m[1], { primary: m[2], surface: m[3], text: m[4] }]);
  assert.equal(webPresets.length, 13);
  assert.equal(serverPresets.size, 13);
  for (const [value, colors] of webPresets) {
    const serverColors = serverPresets.get(value);
    assert.ok(serverColors, `server missing preset ${value}`);
    for (const key of ['primary', 'surface', 'text']) {
      assert.equal(colors[key].toLowerCase(), serverColors[key].toLowerCase(), `${value}.${key}`);
    }
  }
});
