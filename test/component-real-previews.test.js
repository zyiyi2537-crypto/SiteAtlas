import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function importRepoModule(relativePath) {
  return import(pathToFileURL(path.join(repoRoot, relativePath)).href);
}

const contextPromise = Promise.all([
  importRepoModule('ci/component-real-previews.mjs'),
  importRepoModule('ci/component-preview-fixtures.mjs'),
  importRepoModule('src/component-library.js'),
]).then(async ([previews, fixtures, libraryModule]) => {
  const loadComponentLibrary =
    libraryModule.loadComponentLibrary ??
    libraryModule.default?.loadComponentLibrary;
  assert.equal(typeof loadComponentLibrary, 'function');

  const library = await loadComponentLibrary();
  const realDir = path.join(repoRoot, 'library', 'previews', 'real');
  const galleryDataPath = path.join(
    repoRoot,
    'web',
    'lib',
    'component-gallery-data.json',
  );
  const manifest = JSON.parse(
    fs.readFileSync(path.join(realDir, 'manifest.json'), 'utf8'),
  );
  const galleryData = JSON.parse(fs.readFileSync(galleryDataPath, 'utf8'));

  return {
    previews,
    fixtures,
    library,
    realDir,
    manifest,
    galleryData,
    entriesById: new Map(library.entries.map((entry) => [entry.id, entry])),
    manifestById: new Map(
      manifest.entries.map((entry) => [entry.id, entry]),
    ),
  };
});

test('fictional fixtures cover the component library', async () => {
  const { fixtures, library, entriesById } = await contextPromise;
  const fixtureIds = new Set(fixtures.FIXTURE_IDS);

  for (const entry of library.entries) {
    assert.ok(fixtureIds.has(entry.id), `missing fixture id for ${entry.id}`);
  }

  for (const id of [
    'siteatlas--retail-promo-hero',
    'siteatlas--gallery-quote-wall',
  ]) {
    const fixture = fixtures.fixtureFor(entriesById.get(id));
    assert.ok(fixture, `missing fixture for ${id}`);
    assert.match(JSON.stringify(fixture), /示例/, `${id} should be labeled as an example`);
  }

  assert.match(fixtures.SAMPLE_NOTICE, /虚构/);
  assert.match(fixtures.SAMPLE_NOTICE, /示例/);
  assert.match(fixtures.SAMPLE_NOTICE, /虚拟产品仅供浏览/);
});

test('committed real preview manifest covers every component', async () => {
  const { previews, library, manifest, realDir } = await contextPromise;
  const ids = manifest.entries.map((entry) => entry.id);

  assert.equal(
    manifest.version,
    previews.REAL_PREVIEW_MANIFEST_VERSION,
  );
  assert.equal(manifest.summary.total, library.entries.length);
  assert.equal(manifest.entries.length, library.entries.length);
  assert.equal(new Set(ids).size, library.entries.length);
  assert.deepEqual(
    [...ids].sort(),
    library.entries.map((entry) => entry.id).sort(),
  );
  assert.ok(manifest.summary.rendered >= 44);

  for (const entry of manifest.entries) {
    assert.equal(entry.schematic, false, `${entry.id} must be a real preview`);
    assert.equal(entry.sampleData, 'fictional');
  }

  assert.deepEqual(
    await previews.checkRealPreviews(realDir, {
      requireScreenshots: true,
      libraryRoot: library.root,
    }),
    [],
  );
});

test('gallery data matches the library and committed previews', async () => {
  const { library, manifest, galleryData } = await contextPromise;
  const libraryIds = library.entries.map((entry) => entry.id).sort();
  const galleryIds = galleryData.components.map((component) => component.id);

  assert.equal(galleryData.components.length, library.entries.length);
  assert.deepEqual([...galleryIds].sort(), libraryIds);

  for (const style of galleryData.styles) {
    const expectedIds = library.entries
      .filter((entry) => entry.styles.includes(style.id))
      .map((entry) => entry.id)
      .sort();

    assert.equal(style.componentIds.length, expectedIds.length, style.id);
    assert.deepEqual([...style.componentIds].sort(), expectedIds, style.id);
  }

  const retailStyle = galleryData.styles.find(
    (style) => style.id === 'retail-lively',
  );
  const galleryStyle = galleryData.styles.find(
    (style) => style.id === 'gallery',
  );
  assert.ok(retailStyle);
  assert.ok(galleryStyle);
  assert.ok(retailStyle.componentIds.length >= 8);
  assert.ok(galleryStyle.componentIds.length >= 3);

  const manifestById = new Map(
    manifest.entries.map((entry) => [entry.id, entry]),
  );
  for (const component of galleryData.components) {
    assert.equal(
      component.preview,
      `/component-previews/${component.id}.png`,
    );
    assert.ok(
      fs.existsSync(path.join(repoRoot, component.previewHtml)),
      `missing preview HTML for ${component.id}`,
    );

    const manifestEntry = manifestById.get(component.id);
    assert.ok(manifestEntry, `missing manifest entry for ${component.id}`);
    if (manifestEntry.screenshotStatus === 'captured') {
      assert.ok(
        fs.existsSync(
          path.join(
            repoRoot,
            'web',
            'public',
            'component-previews',
            `${component.id}.png`,
          ),
        ),
        `missing gallery PNG for ${component.id}`,
      );
    }
  }
});

test('original SiteAtlas components have the expected provenance and taxonomy', async () => {
  const { library } = await contextPromise;
  const expected = new Map([
    [
      'siteatlas--retail-promo-hero',
      { kind: 'hero', styles: ['retail-lively'] },
    ],
    [
      'siteatlas--retail-category-tiles',
      { kind: 'product-collection', styles: ['retail-lively'] },
    ],
    [
      'siteatlas--retail-store-info',
      {
        kind: 'store-info',
        styles: ['retail-lively', 'traditional'],
      },
    ],
    [
      'siteatlas--gallery-exhibition-list',
      { kind: 'archive', styles: ['gallery'] },
    ],
    [
      'siteatlas--gallery-quote-wall',
      { kind: 'testimonials', styles: ['gallery', 'minimal'] },
    ],
  ]);

  for (const [id, expectedEntry] of expected) {
    const entry = library.entries.find((item) => item.id === id);
    assert.ok(entry, `missing library entry ${id}`);
    assert.equal(entry.kind, expectedEntry.kind);
    assert.deepEqual(entry.styles, expectedEntry.styles);
    assert.equal(entry.source.license, 'MIT');

    const provenance = JSON.stringify(entry);
    assert.match(provenance, /siteatlas/);
    assert.match(provenance, /original-components/);
  }
});

test('renderer handles real components and escapes preview names', async () => {
  const { previews, fixtures, entriesById } = await contextPromise;
  const promoEntry = entriesById.get('siteatlas--retail-promo-hero');
  const hyperuiEntry = entriesById.get('hyperui--hero');
  assert.ok(promoEntry);
  assert.ok(hyperuiEntry);

  const depsDir = previews.resolveDepsDir();
  const promoResult = await previews.renderEntry(promoEntry);
  const hyperuiResult = await previews.renderEntry(hyperuiEntry);

  assert.ok(Array.isArray(promoResult.stubbedDependencies));
  assert.ok(Array.isArray(hyperuiResult.stubbedDependencies));

  if (depsDir) {
    assert.equal(promoResult.status, 'rendered');
    assert.match(promoResult.bodyHtml, /示例/);
    assert.equal(hyperuiResult.status, 'rendered');
    assert.match(hyperuiResult.bodyHtml, /示例/);
    assert.ok(
      hyperuiResult.stubbedDependencies.includes('@/components/Media'),
    );
  } else {
    for (const result of [promoResult, hyperuiResult]) {
      assert.equal(result.status, 'pending');
      assert.ok(result.error);
    }
  }

  const hostileName = '<script>alert(1)</script>';
  const hostileEntry = { ...promoEntry, name: hostileName };
  const first = previews.renderPreviewPage(
    hostileEntry,
    '<section>示例内容</section>',
    '',
  );
  const second = previews.renderPreviewPage(
    hostileEntry,
    '<section>示例内容</section>',
    '',
  );

  assert.equal(first, second);
  assert.ok(first.includes(fixtures.SAMPLE_NOTICE));
  assert.ok(first.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!first.includes(hostileName));
});

test('generation creates a complete pending or rendered manifest for a subset', async (t) => {
  const { previews, library } = await contextPromise;
  const outDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'siteatlas-real-previews-'),
  );
  t.after(() => fs.rmSync(outDir, { recursive: true, force: true }));

  const selectedId = 'siteatlas--retail-promo-hero';
  await previews.generateRealPreviews({
    libraryRoot: library.root,
    outDir,
    only: [selectedId],
    screenshots: false,
  });

  const manifestPath = path.join(outDir, 'manifest.json');
  assert.ok(fs.existsSync(manifestPath));

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.summary.total, library.entries.length);

  const selected = manifest.entries.find((entry) => entry.id === selectedId);
  assert.ok(selected);
  assert.ok(['rendered', 'pending'].includes(selected.renderStatus));

  assert.ok(Array.isArray(await previews.checkRealPreviews(outDir, {})));
});
