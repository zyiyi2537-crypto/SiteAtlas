import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { Writable } from 'node:stream';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { loadComponentLibrary, defaultLibraryRoot } from '../src/component-library.js';
import {
  SAMPLE_NOTICE,
  PLACEHOLDER_IMAGE,
  sampleDocs,
  sampleGlobal,
  sampleMedia,
  fixtureFor,
} from './component-preview-fixtures.mjs';

export const REAL_PREVIEW_MANIFEST_VERSION = 'component-real-previews-v1';
export const REAL_PREVIEW_NOTICE =
  '真实渲染：执行该组件 TSX 源码 + 虚构示例数据；模板依赖以 stub 代替并逐项记录于 manifest，非 Payload 整站构建截图';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');
const MANIFEST_FILENAME = 'manifest.json';
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const BASE_CSS = `
body{margin:0;font-family:ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#f5f5f7;color:#171717}
img{max-width:100%;height:auto}
figure{margin:0}
figcaption{font-size:11px;color:#7a5b00;padding-top:4px}
input,textarea,select{border:1px solid #d2d2d7;border-radius:8px;padding:8px 10px;background:#fff;font:inherit}
button{font:inherit;cursor:pointer}
.rp-page{min-height:100vh}
.rp-banner{box-sizing:border-box;background:#fff7d6;border-bottom:1px solid #e7d48b;color:#3b3213;padding:14px 20px;font-size:13px;line-height:1.5}
.rp-banner p{margin:0 0 7px}
.rp-meta{display:flex;flex-wrap:wrap;gap:7px 14px;color:#514a35}
.rp-meta strong{color:#211d12}
.rp-stage{box-sizing:border-box;min-height:calc(100vh - 76px);padding:24px;background:#fff;overflow:hidden}
.rp-state{box-sizing:border-box;margin:24px auto;max-width:900px;padding:20px;border:1px solid #d6d6d6;border-radius:8px;background:#fafafa;color:#252525;white-space:pre-wrap;overflow-wrap:anywhere}
.rp-state-failed{border-color:#e6a5a5;background:#fff1f1;color:#781c1c}
.rp-state-pending{border-color:#e2cf91;background:#fff9e7;color:#594916}
`;

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function stableJson(value) {
  const stack = new WeakSet();

  function normalize(item) {
    if (typeof item === 'function' || typeof item === 'symbol' || item === undefined) {
      return undefined;
    }
    if (typeof item === 'bigint') return String(item);
    if (item === null || typeof item !== 'object') return item;
    if (item instanceof Date) return item.toISOString();
    if (stack.has(item)) return '[Circular]';

    stack.add(item);
    let result;
    if (Array.isArray(item)) {
      result = item.map((child) => normalize(child) ?? null);
    } else {
      result = {};
      for (const key of Object.keys(item).sort()) {
        const child = normalize(item[key]);
        if (child !== undefined) result[key] = child;
      }
    }
    stack.delete(item);
    return result;
  }

  return JSON.stringify(normalize(value));
}

function fixtureHash(entry) {
  try {
    return sha256(stableJson(fixtureFor(entry) ?? {}));
  } catch (error) {
    return sha256(stableJson({ fixtureError: String(error?.message ?? error) }));
  }
}

function isDirectory(candidate) {
  try {
    return fs.statSync(candidate).isDirectory();
  } catch {
    return false;
  }
}

export function resolveDepsDir(explicit) {
  const candidate = explicit || process.env.COMPONENT_PREVIEW_DEPS;
  if (candidate) {
    const resolved = path.resolve(candidate);
    if (path.basename(resolved) === 'node_modules' && isDirectory(resolved)) {
      return resolved;
    }
    const nested = path.join(resolved, 'node_modules');
    if (isDirectory(nested)) return nested;
    return null;
  }

  const defaultCandidate = path.join(REPO_ROOT, 'web', 'node_modules');
  return isDirectory(defaultCandidate) ? defaultCandidate : null;
}

function resolveBinary(candidate) {
  if (!candidate) return null;
  const value = String(candidate);
  if (value.includes(path.sep) || path.isAbsolute(value)) {
    const resolved = path.resolve(value);
    try {
      if (fs.statSync(resolved).isFile()) return resolved;
    } catch {
      return null;
    }
    return null;
  }

  for (const directory of (process.env.PATH || '').split(path.delimiter)) {
    if (!directory) continue;
    const resolved = path.join(directory, value);
    try {
      if (fs.statSync(resolved).isFile()) return resolved;
    } catch {
      // Continue searching PATH.
    }
  }
  return null;
}

export function findChromium() {
  const fromEnvironment = resolveBinary(process.env.CHROMIUM_BIN);
  if (fromEnvironment) return fromEnvironment;

  const pathNames = [
    'chromium',
    'chromium-browser',
    'google-chrome',
    'google-chrome-stable',
    'chrome',
  ];
  for (const name of pathNames) {
    const found = resolveBinary(name);
    if (found) return found;
  }

  const cacheRoot = path.join(os.homedir(), '.cache', 'ms-playwright');
  let versions = [];
  try {
    versions = fs
      .readdirSync(cacheRoot)
      .filter((name) => name.startsWith('chromium'))
      .sort()
      .reverse();
  } catch {
    return null;
  }

  const candidates = [];
  for (const version of versions) {
    const root = path.join(cacheRoot, version);
    candidates.push(
      path.join(root, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
      path.join(root, 'chrome-linux', 'chrome'),
      path.join(root, 'chrome-linux64', 'chrome'),
      path.join(root, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
      path.join(root, 'chrome-win', 'chrome.exe'),
      path.join(root, 'chrome-win64', 'chrome.exe'),
    );
  }
  for (const candidate of candidates) {
    try {
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {
      // Try the next Playwright installation.
    }
  }
  return null;
}

function packageVersion(requireFromDeps, depsDir, packageName) {
  try {
    const metadata = requireFromDeps(`${packageName}/package.json`);
    if (metadata?.version) return String(metadata.version);
  } catch {
    // Some packages do not export package.json; read it from node_modules instead.
  }

  try {
    const metadataPath = path.join(depsDir, packageName, 'package.json');
    const metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
    return metadata?.version ? String(metadata.version) : null;
  } catch {
    return null;
  }
}

function createRuntime(explicitDepsDir) {
  const depsDir = resolveDepsDir(explicitDepsDir);
  if (!depsDir) {
    return {
      depsDir: null,
      requireFromDeps: null,
      typescript: null,
      React: null,
      renderToStaticMarkup: null,
      ready: false,
      reason: '未找到依赖目录；请安装 web/node_modules 或设置 COMPONENT_PREVIEW_DEPS。',
      versions: { typescript: null, react: null, tailwind: null },
    };
  }

  const requireFromDeps = createRequire(path.join(depsDir, '__component_real_previews__.cjs'));
  let typescript = null;
  let React = null;
  let renderToStaticMarkup = null;
  let renderToPipeableStream = null;
  const missing = [];

  try {
    typescript = requireFromDeps('typescript');
  } catch {
    missing.push('typescript');
  }
  try {
    React = requireFromDeps('react');
  } catch {
    missing.push('react');
  }
  try {
    ({ renderToStaticMarkup, renderToPipeableStream } = requireFromDeps('react-dom/server'));
  } catch {
    missing.push('react-dom/server');
  }

  const versions = {
    typescript: packageVersion(requireFromDeps, depsDir, 'typescript'),
    react: packageVersion(requireFromDeps, depsDir, 'react'),
    tailwind: packageVersion(requireFromDeps, depsDir, 'tailwindcss'),
  };
  if (!versions.typescript && typescript?.version) versions.typescript = String(typescript.version);

  return {
    depsDir,
    requireFromDeps,
    typescript,
    React,
    renderToStaticMarkup,
    renderToPipeableStream:
      typeof renderToPipeableStream === 'function' ? renderToPipeableStream : null,
    ready:
      Boolean(typescript?.transpileModule) &&
      Boolean(React?.createElement) &&
      typeof renderToStaticMarkup === 'function',
    reason: missing.length
      ? `缺少真实渲染所需依赖：${missing.join(', ')}`
      : 'TypeScript、React 或 react-dom/server 不可用。',
    versions,
  };
}

function classNames(...values) {
  const result = [];
  const add = (value) => {
    if (!value) return;
    if (typeof value === 'string' || typeof value === 'number') {
      result.push(String(value));
    } else if (Array.isArray(value)) {
      for (const item of value) add(item);
    } else if (typeof value === 'object') {
      for (const [key, enabled] of Object.entries(value)) {
        if (enabled) result.push(key);
      }
    }
  };
  for (const value of values) add(value);
  return result.join(' ');
}

function permissiveRenderBag() {
  return {
    className: '',
    style: {},
    tokens: [[]],
    lines: [[]],
    getLineProps: () => ({}),
    getTokenProps: () => ({}),
    field: {
      name: 'sample',
      value: '',
      onChange: () => {},
      onBlur: () => {},
      ref: () => {},
    },
    fieldState: { invalid: false, error: undefined },
    formState: { errors: {} },
  };
}

function makeUseForm() {
  const noop = () => {};
  return {
    register: (name) => ({ name, onChange: noop, onBlur: noop, ref: noop }),
    handleSubmit: (callback) => (event) => {
      event?.preventDefault?.();
      return typeof callback === 'function' ? callback({}) : undefined;
    },
    formState: { errors: {}, isSubmitting: false, isSubmitted: false },
    control: {},
    watch: () => undefined,
    setValue: noop,
    getValues: () => ({}),
    reset: noop,
    trigger: async () => true,
    clearErrors: noop,
    setError: noop,
  };
}

function createStubComponent(runtime, exportName, specifier) {
  const React = runtime.React;
  const makeElement = (tag, props = {}, children = props.children) => {
    const forwarded = { ...props };
    delete forwarded.children;
    delete forwarded.asChild;
    delete forwarded.render;
    if (forwarded.value !== undefined && tag === 'input') {
      forwarded.defaultValue = forwarded.value;
      delete forwarded.value;
    }
    return React.createElement(tag, forwarded, children);
  };

  return function PreviewStub(props = {}) {
    let children = props?.children;
    if (typeof children === 'function') {
      try {
        children = children(permissiveRenderBag());
      } catch {
        children = null;
      }
    }

    const name = exportName === 'default' ? path.basename(specifier) : exportName;
    const className = props?.className;

    if (name === 'Media' || /(?:^|\/)Media$/.test(specifier)) {
      const resource =
        props?.resource && typeof props.resource === 'object' ? props.resource : {};
      const src =
        (typeof props?.resource === 'string' ? props.resource : resource.url) ||
        PLACEHOLDER_IMAGE;
      const alt = props?.alt || resource.alt || '示例图片（虚构）';
      return React.createElement(
        'figure',
        { className: className || props?.imgClassName || undefined, 'data-preview-media': 'fictional' },
        React.createElement('img', {
          src,
          alt,
          className: props?.imgClassName || undefined,
          loading: props?.priority ? 'eager' : 'lazy',
        }),
        resource.virtual !== false
          ? React.createElement('figcaption', null, '虚拟产品仅供浏览')
          : null,
      );
    }

    if (name === 'RichText' || /RichText/.test(specifier)) {
      const data = props?.data;
      let rendered;
      if (typeof data === 'string') {
        rendered = data;
      } else {
        rendered = renderLexical(runtime, data);
      }
      return React.createElement(
        'div',
        { className: className || undefined, 'data-preview-rich-text': 'true' },
        rendered,
      );
    }

    if (name === 'CMSLink' || (name === 'Link' && !specifier.startsWith('next/'))) {
      const href = props?.href || props?.url || '#';
      const label = children ?? props?.label ?? props?.appearance;
      return React.createElement(
        'a',
        {
          href: typeof href === 'string' ? href : '#',
          className: className || undefined,
          target: props?.newTab ? '_blank' : undefined,
          rel: props?.newTab ? 'noreferrer' : undefined,
        },
        label,
      );
    }

    if (name === 'CollectionArchive') {
      const posts = Array.isArray(props?.posts) ? props.posts : sampleDocs;
      return React.createElement(
        'div',
        { className: className || 'grid gap-6', 'data-preview-collection-archive': 'true' },
        posts.map((post, index) =>
          React.createElement(
            'article',
            { key: post?.id ?? index, className: 'rounded border p-4' },
            React.createElement('h2', null, post?.title || post?.name || '示例文章'),
            post?.meta?.description
              ? React.createElement('p', null, post.meta.description)
              : null,
          ),
        ),
      );
    }

    if (name === 'GridTileImage') {
      const rawLabel = props?.label || props?.title || '';
      const label =
        rawLabel && typeof rawLabel === 'object'
          ? [rawLabel.title, rawLabel.amount !== undefined ? `示例价 ${rawLabel.amount}` : null]
              .filter(Boolean)
              .join(' · ')
          : rawLabel;
      const src =
        (typeof props?.src === 'string' && props.src.startsWith('data:') ? props.src : null) ||
        PLACEHOLDER_IMAGE;
      return React.createElement(
        'div',
        { className: className || undefined },
        React.createElement('img', {
          src,
          alt: props?.alt || label || '示例图片（虚构）',
        }),
        label ? React.createElement('div', null, label) : null,
        props?.price !== undefined ? React.createElement('div', null, String(props.price)) : null,
      );
    }

    if (name === 'Screenshot') {
      return React.createElement(
        'figure',
        { className: className || undefined },
        React.createElement('img', {
          src: PLACEHOLDER_IMAGE,
          alt: props?.alt || '示例截图（虚构）',
        }),
        React.createElement('figcaption', null, '示例截图'),
      );
    }

    if (name === 'Input') return makeElement('input', props);
    if (name === 'Textarea') return makeElement('textarea', props);
    if (name === 'Button') {
      return makeElement(props?.href ? 'a' : 'button', {
        ...props,
        type: props?.type || (props?.href ? undefined : 'button'),
      }, children);
    }
    if (name === 'Badge') return makeElement('span', props, children);
    if (name === 'Section') return makeElement('section', props, children);
    if (name === 'AccordionTrigger') return makeElement('button', props, children);
    if (
      name.startsWith('Accordion') ||
      name === 'Accordion' ||
      name === 'Menu' ||
      name.startsWith('Menu')
    ) {
      return makeElement('div', props, children);
    }
    if (name === 'Card' && props?.doc) {
      const doc = props.doc;
      return React.createElement(
        'article',
        { className: className || 'rounded border p-4' },
        React.createElement('h2', null, doc.title || doc.name || '示例文章'),
        doc.meta?.description
          ? React.createElement('p', null, doc.meta.description)
          : null,
      );
    }
    if (
      name === 'Mockup' ||
      name === 'MockupFrame' ||
      name === 'Glow' ||
      name === 'Logo' ||
      name === 'Github' ||
      name === 'GitHub'
    ) {
      return makeElement('div', props, children);
    }

    if (name === 'Image') {
      return makeElement('img', {
        ...props,
        src:
          typeof props?.src === 'string' && props.src.startsWith('data:')
            ? props.src
            : PLACEHOLDER_IMAGE,
        alt: props?.alt || '示例图片（虚构）',
      });
    }

    const semanticTag =
      name === 'CardContent' || name === 'CardHeader' || name === 'CardTitle'
        ? name === 'CardTitle'
          ? 'h3'
          : 'div'
        : 'div';
    return makeElement(semanticTag, {
      className,
      'data-preview-stub': `${specifier}:${exportName}`,
    }, children);
  };
}

function renderLexical(runtime, data) {
  const React = runtime.React;
  if (data === null || data === undefined) return null;
  if (typeof data === 'string' || typeof data === 'number') return String(data);

  const root = data?.root ?? data;
  const renderNode = (node, key) => {
    if (node === null || node === undefined) return null;
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) {
      return node.map((child, index) => renderNode(child, `${key}-${index}`));
    }

    const children = Array.isArray(node.children)
      ? node.children.map((child, index) => renderNode(child, `${key}-${index}`))
      : node.text !== undefined
        ? String(node.text)
        : node.value !== undefined
          ? String(node.value)
          : null;
    const type = String(node.type || node.nodeType || '').toLowerCase();
    let tag = null;

    if (type === 'heading') {
      const requested = String(node.tag || node.format || 'h2').toLowerCase();
      tag = /^h[1-6]$/.test(requested) ? requested : 'h2';
    } else if (type === 'paragraph' || type === 'paragraphblock') tag = 'p';
    else if (type === 'quote' || type === 'blockquote') tag = 'blockquote';
    else if (type === 'list') tag = node.listType === 'number' ? 'ol' : 'ul';
    else if (type === 'listitem' || type === 'list-item') tag = 'li';
    else if (type === 'link' || type === 'autolink') {
      return React.createElement(
        'a',
        { key, href: typeof node.url === 'string' ? node.url : '#', rel: 'noreferrer' },
        children,
      );
    }

    if (tag) return React.createElement(tag, { key }, children);

    if (node.format && type === 'text') {
      let result = children;
      const format = Number(node.format);
      if (typeof node.format === 'string') {
        if (node.format.includes('bold')) result = React.createElement('strong', null, result);
        if (node.format.includes('italic')) result = React.createElement('em', null, result);
      } else {
        if (format & 1) result = React.createElement('strong', null, result);
        if (format & 2) result = React.createElement('em', null, result);
        if (format & 8) result = React.createElement('u', null, result);
      }
      return result;
    }

    return children;
  };

  if (Array.isArray(root)) return root.map((node, index) => renderNode(node, `root-${index}`));
  if (Array.isArray(root?.children)) {
    return root.children.map((node, index) => renderNode(node, `root-${index}`));
  }
  if (Array.isArray(data?.children)) {
    return data.children.map((node, index) => renderNode(node, `root-${index}`));
  }
  return renderNode(data, 'root');
}

function getKnownStub(runtime, specifier, exportName) {
  const React = runtime.React;

  if (specifier === '@payload-config') {
    if (exportName === 'default' || exportName === 'config') return {};
  }

  if (specifier === 'payload') {
    if (exportName === 'getPayload') {
      return async () => ({
        find: async (options = {}) => {
          const limit = Number(options.limit);
          const docs = Number.isFinite(limit) && limit > 0 ? sampleDocs.slice(0, limit) : sampleDocs;
          return { docs, totalDocs: sampleDocs.length, page: 1, totalPages: 1 };
        },
        findGlobal: async (options = {}) => {
          const slug = options.slug;
          if (slug && sampleGlobal && typeof sampleGlobal === 'object' && sampleGlobal[slug]) {
            return sampleGlobal[slug];
          }
          return sampleGlobal;
        },
      });
    }
    if (exportName === 'getClientSideURL') return () => 'http://localhost';
  }

  if (specifier === 'next/navigation') {
    if (exportName === 'useRouter') {
      return () => ({
        push: () => {},
        replace: () => {},
        refresh: () => {},
        back: () => {},
        forward: () => {},
        prefetch: async () => {},
      });
    }
    if (exportName === 'usePathname') return () => '/';
    if (exportName === 'useSearchParams') return () => new URLSearchParams();
    if (exportName === 'redirect' || exportName === 'notFound') return () => {};
  }

  if (specifier === 'next/cache') {
    if (exportName === 'revalidatePath' || exportName === 'revalidateTag') return () => {};
    if (exportName === 'unstable_cache') return (callback) => callback;
  }

  if (specifier === 'next/image' && (exportName === 'default' || exportName === 'Image')) {
    return createStubComponent(runtime, 'Image', specifier);
  }

  if (specifier === 'next/link' && (exportName === 'default' || exportName === 'Link')) {
    return function NextLink(props = {}) {
      const href = typeof props.href === 'string' ? props.href : '#';
      return React.createElement(
        'a',
        { href, className: props.className, target: props.target, rel: props.rel },
        props.children ?? props.label ?? props.href,
      );
    };
  }

  if (specifier === 'react-hook-form') {
    if (exportName === 'useForm' || exportName === 'useFormContext') return () => makeUseForm();
    if (exportName === 'FormProvider') {
      return function FormProvider(props = {}) {
        return props.children ?? null;
      };
    }
    if (exportName === 'Controller') {
      return function Controller(props = {}) {
        if (typeof props.render !== 'function') return null;
        return props.render({
          field: {
            name: props.name || 'sample',
            value: '',
            onChange: () => {},
            onBlur: () => {},
            ref: () => {},
          },
          fieldState: { invalid: false, error: undefined },
          formState: { errors: {} },
        });
      };
    }
  }

  if (specifier === '@/config/site') {
    const siteConfig = {
      name: '示例企业',
      title: '示例企业',
      description: '虚构示例内容',
      url: 'http://localhost',
      links: {},
      social: {},
      getStartedUrl: '#示例',
      pricing: { pro: '#示例', team: '#示例', free: '#示例' },
      stats: { templates: '示例', sections: '示例', illustrations: '示例', animations: '示例' },
      githubUrl: '#示例',
    };
    if (exportName === 'siteConfig' || exportName === 'default') return siteConfig;
  }

  if (
    (specifier === '@/lib/utils' || specifier === '@/utilities/ui' || specifier === '@/utils') &&
    (exportName === 'cn' || exportName === 'clsx' || exportName === 'default')
  ) {
    return (...values) => classNames(...values);
  }

  if (specifier === 'clsx' && (exportName === 'default' || exportName === 'clsx')) {
    return (...values) => classNames(...values);
  }
  if (specifier === 'tailwind-merge' && (exportName === 'default' || exportName === 'twMerge')) {
    return (...values) => classNames(...values);
  }
  if (specifier === 'class-variance-authority') {
    if (exportName === 'cva') {
      return (base, variants) => (...args) => classNames(base, variants?.[args?.[0]]?.[args?.[1]]);
    }
    if (exportName === 'cx' || exportName === 'default') {
      return (...values) => classNames(...values);
    }
  }

  if (exportName === 'getCachedGlobal') {
    return (slug) => async () =>
      slug && sampleGlobal && typeof sampleGlobal === 'object' && sampleGlobal[slug]
        ? sampleGlobal[slug]
        : sampleGlobal;
  }
  if (exportName === 'getGlobal' || exportName === 'getCachedGlobals') {
    return async (slug) =>
      slug && sampleGlobal && typeof sampleGlobal === 'object' && sampleGlobal[slug]
        ? sampleGlobal[slug]
        : sampleGlobal;
  }
  if (exportName === 'getClientSideURL' || exportName === 'getServerSideURL') {
    return () => 'http://localhost';
  }

  if (exportName === 'cn') return (...values) => classNames(...values);

  if (
    exportName === 'Media' ||
    exportName === 'RichText' ||
    exportName === 'CMSLink' ||
    exportName === 'CollectionArchive' ||
    exportName === 'GridTileImage' ||
    exportName === 'Card' ||
    exportName === 'Button' ||
    exportName === 'Badge' ||
    exportName === 'Section' ||
    exportName === 'Input' ||
    exportName === 'Textarea' ||
    exportName === 'Screenshot' ||
    exportName === 'Mockup' ||
    exportName === 'MockupFrame' ||
    exportName === 'Glow' ||
    exportName === 'Logo' ||
    exportName === 'Github' ||
    exportName === 'GitHub' ||
    exportName.startsWith('Accordion') ||
    exportName.startsWith('Menu')
  ) {
    if (exportName === 'Menu') {
      const namespace = {};
      for (const part of ['Root', 'Trigger', 'Content', 'Item', 'Portal', 'Positioner']) {
        namespace[part] = createStubComponent(runtime, `Menu${part}`, specifier);
      }
      return namespace;
    }
    return createStubComponent(runtime, exportName, specifier);
  }

  if (exportName === 'default') return createStubComponent(runtime, 'default', specifier);

  if (/^use[A-Z0-9_]/.test(exportName)) {
    return (...args) => {
      if (exportName === 'useState') return [args[0], () => {}];
      if (exportName === 'useRef') return { current: args[0] ?? null };
      if (exportName === 'useMemo') return typeof args[0] === 'function' ? args[0]() : args[0];
      if (exportName === 'useCallback') return args[0];
      if (exportName === 'useId') return 'preview-id';
      return {};
    };
  }

  if (/^[A-Z]/.test(exportName)) {
    return createStubComponent(runtime, exportName, specifier);
  }

  return (...args) => {
    if (exportName === 'cva') return () => classNames(...args);
    if (args.some((value) => typeof value === 'string' || typeof value === 'number')) {
      return classNames(...args);
    }
    return '';
  };
}

function createModuleProxy(runtime, specifier) {
  const target = Object.create(null);
  const commonNames = [
    'default',
    'cn',
    'clsx',
    'twMerge',
    'cva',
    'cx',
    'Media',
    'RichText',
    'CMSLink',
    'CollectionArchive',
    'GridTileImage',
    'Card',
    'Button',
    'Badge',
    'Section',
    'Input',
    'Textarea',
    'Accordion',
    'AccordionItem',
    'AccordionTrigger',
    'AccordionContent',
    'Menu',
    'Mockup',
    'MockupFrame',
    'Glow',
    'Screenshot',
    'Logo',
    'Github',
    'GitHub',
    'siteConfig',
    'getPayload',
    'getClientSideURL',
    'useRouter',
    'usePathname',
    'useSearchParams',
    'useForm',
    'useFormContext',
    'FormProvider',
    'Controller',
    'revalidatePath',
    'revalidateTag',
    'unstable_cache',
  ];

  return new Proxy(target, {
    get(_target, property) {
      if (property === '__esModule') return true;
      if (property === Symbol.toStringTag) return 'Module';
      if (property === 'then') return undefined;
      if (typeof property === 'symbol') return undefined;
      return getKnownStub(runtime, specifier, String(property));
    },
    has(_target, property) {
      return typeof property === 'string' && (commonNames.includes(property) || true);
    },
    ownKeys() {
      return commonNames;
    },
    getOwnPropertyDescriptor(_target, property) {
      if (typeof property === 'string') {
        return {
          configurable: true,
          enumerable: true,
          value: getKnownStub(runtime, specifier, property),
        };
      }
      return undefined;
    },
  });
}

function createMotionFallback(runtime, specifier) {
  const motion = new Proxy(
    {},
    {
      get(_target, property) {
        if (typeof property !== 'string') return undefined;
        return createStubComponent(runtime, property, specifier);
      },
    },
  );
  return new Proxy(Object.create(null), {
    get(_target, property) {
      if (property === '__esModule') return true;
      if (property === 'motion' || property === 'default') return motion;
      if (property === 'AnimatePresence' || property === 'LayoutGroup') {
        return createStubComponent(runtime, String(property), specifier);
      }
      if (property === 'then' || typeof property === 'symbol') return undefined;
      return createStubComponent(runtime, String(property), specifier);
    },
    ownKeys() {
      return ['__esModule', 'default', 'motion', 'AnimatePresence', 'LayoutGroup'];
    },
    getOwnPropertyDescriptor(_target, property) {
      if (typeof property === 'string') {
        return { configurable: true, enumerable: true, value: this.get(_target, property) };
      }
      return undefined;
    },
  });
}

function createModuleLoader(entry, runtime, stubbedDependencies) {
  const moduleCache = new Map();
  const filesRoot = path.resolve(entry.entryDir || path.join(defaultLibraryRoot(), 'components', entry.id), 'files');
  const sourceFile = entry.files?.find((file) => file.upstreamPath === entry.source?.path)?.targetPath;

  const recordStub = (specifier) => {
    stubbedDependencies.add(String(specifier));
  };

  const resolveLocal = (specifier, parentFile) => {
    const base = path.resolve(path.dirname(parentFile), specifier);
    const candidates = [];
    const extension = path.extname(base);
    if (extension && ['.tsx', '.ts', '.jsx', '.js', '.json'].includes(extension)) {
      candidates.push(base);
    } else if (extension) {
      // e.g. './Component.client' -> Component.client.tsx (not Component.tsx)
      candidates.push(`${base}.tsx`, `${base}.ts`, `${base}.jsx`, `${base}.js`, base);
    } else {
      candidates.push(
        `${base}.tsx`,
        `${base}.ts`,
        `${base}.jsx`,
        `${base}.js`,
        path.join(base, 'index.tsx'),
        path.join(base, 'index.ts'),
        path.join(base, 'index.jsx'),
        path.join(base, 'index.js'),
      );
    }

    for (const candidate of candidates) {
      const relative = path.relative(filesRoot, candidate);
      if (relative.startsWith('..') || path.isAbsolute(relative)) continue;
      try {
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch {
        // Continue through the extension candidates.
      }
    }
    return null;
  };

  const isRealPackage = (specifier) =>
    specifier === 'react' ||
    specifier === 'react-dom' ||
    specifier === 'react-dom/server' ||
    specifier === 'react/jsx-runtime' ||
    specifier === 'react/jsx-dev-runtime' ||
    specifier === 'lucide-react' ||
    specifier === 'motion' ||
    specifier === 'motion/react' ||
    specifier === 'clsx' ||
    specifier === 'tailwind-merge' ||
    specifier === 'class-variance-authority' ||
    specifier === '@base-ui/react' ||
    specifier.startsWith('@base-ui/react/');

  const loadExternal = (specifier) => {
    if (specifier.endsWith('.css')) {
      recordStub(specifier);
      return createModuleProxy(runtime, specifier);
    }

    if (specifier === 'payload' || specifier === '@payload-config' || specifier.startsWith('next/')) {
      recordStub(specifier);
      return createModuleProxy(runtime, specifier);
    }

    if (isRealPackage(specifier)) {
      try {
        return runtime.requireFromDeps(specifier);
      } catch {
        recordStub(specifier);
        if (specifier === 'motion' || specifier === 'motion/react') {
          return createMotionFallback(runtime, specifier);
        }
        return createModuleProxy(runtime, specifier);
      }
    }

    recordStub(specifier);
    return createModuleProxy(runtime, specifier);
  };

  const loadFile = (filename) => {
    const absolute = path.resolve(filename);
    if (moduleCache.has(absolute)) return moduleCache.get(absolute).exports;

    const source = fs.readFileSync(absolute, 'utf8');
    const transpiled = runtime.typescript.transpileModule(source, {
      fileName: absolute,
      compilerOptions: {
        target: runtime.typescript.ScriptTarget.ES2022,
        module: runtime.typescript.ModuleKind.CommonJS,
        jsx: runtime.typescript.JsxEmit.ReactJSX,
        esModuleInterop: true,
        allowSyntheticDefaultImports: true,
        moduleResolution: runtime.typescript.ModuleResolutionKind.Node10,
      },
    }).outputText;

    const module = { exports: {} };
    moduleCache.set(absolute, module);

    const localRequire = (specifier) => {
      if (specifier.startsWith('.') || specifier.startsWith('..')) {
        const localFile = resolveLocal(specifier, absolute);
        if (localFile) return loadFile(localFile);
        recordStub(specifier);
        return createModuleProxy(runtime, specifier);
      }
      return loadExternal(specifier);
    };

    const wrapped = new Function(
      'require',
      'module',
      'exports',
      '__filename',
      '__dirname',
      `${transpiled}\n//# sourceURL=${absolute.replaceAll('\\', '/')}`,
    );
    wrapped(localRequire, module, module.exports, absolute, path.dirname(absolute));
    return module.exports;
  };

  const absoluteSource = sourceFile ? path.resolve(filesRoot, sourceFile) : null;
  return {
    loadComponent() {
      if (!absoluteSource) {
        throw new Error('找不到与 source.path 对应的主组件文件。');
      }
      const relative = path.relative(filesRoot, absoluteSource);
      if (relative.startsWith('..') || path.isAbsolute(relative)) {
        throw new Error('主组件文件路径超出 entry files 目录。');
      }
      if (!fs.existsSync(absoluteSource)) {
        throw new Error(`主组件文件不存在：${absoluteSource}`);
      }

      const exports = loadFile(absoluteSource);
      const named = exports?.[entry.name];
      if (typeof exports?.default === 'function') return exports.default;
      if (typeof named === 'function') return named;

      for (const [name, value] of Object.entries(exports || {})) {
        if (name !== 'default' && /^[A-Z]/.test(name) && typeof value === 'function') {
          return value;
        }
      }
      throw new Error(`未找到可渲染的函数导出（entry.name=${entry.name || '未知'}）。`);
    },
  };
}

function pendingBody(reason) {
  return `<div class="rp-state rp-state-pending"><strong>渲染待处理</strong><br>${escapeHtml(reason)}</div>`;
}

function failedBody(error) {
  return `<div class="rp-state rp-state-failed"><strong>真实组件渲染失败</strong><br>${escapeHtml(error)}</div>`;
}

// renderToStaticMarkup cannot wait for async client components (they
// suspend); fall back to the streaming renderer and collect onAllReady.
async function markupOf(runtime, node) {
  try {
    return runtime.renderToStaticMarkup(node);
  } catch (error) {
    const message = String(error?.message ?? error);
    if (!/suspend|promise|thenable/i.test(message) || !runtime.renderToPipeableStream) {
      throw error;
    }
    return await new Promise((resolve, reject) => {
      const chunks = [];
      const { pipe } = runtime.renderToPipeableStream(node, {
        onAllReady() {
          const sink = new Writable({
            write(chunk, _encoding, callback) {
              chunks.push(Buffer.from(chunk));
              callback();
            },
          });
          sink.on('finish', () => resolve(Buffer.concat(chunks).toString('utf8')));
          sink.on('error', reject);
          pipe(sink);
        },
        onError: reject,
      });
    });
  }
}

export async function renderEntry(entry, deps) {
  const runtime =
    deps?.typescript && deps?.React && typeof deps?.renderToStaticMarkup === 'function'
      ? deps
      : createRuntime(typeof deps === 'string' ? deps : deps?.depsDir);

  if (!runtime.ready) {
    return {
      status: 'pending',
      bodyHtml: pendingBody(runtime.reason || 'TypeScript 或 React 渲染依赖不可用。'),
      stubbedDependencies: [],
      error: runtime.reason || 'TypeScript 或 React 渲染依赖不可用。',
    };
  }

  const stubbedDependencies = new Set();
  try {
    const loader = createModuleLoader(entry, runtime, stubbedDependencies);
    const Component = loader.loadComponent();
    const props = fixtureFor(entry) || {};
    let markup;

    if (Component.constructor?.name === 'AsyncFunction') {
      const node = await Component(props);
      markup = await markupOf(runtime, node);
    } else {
      try {
        markup = await markupOf(runtime, runtime.React.createElement(Component, props));
      } catch (error) {
        const message = String(error?.message ?? error);
        if (!/promise|thenable|suspend|async/i.test(message)) throw error;
        const node = await Component(props);
        markup = await markupOf(runtime, node);
      }
    }

    return {
      status: 'rendered',
      bodyHtml: String(markup ?? ''),
      stubbedDependencies: [...stubbedDependencies].sort(),
    };
  } catch (error) {
    const message = String(error?.stack || error?.message || error).slice(0, 500);
    return {
      status: 'failed',
      bodyHtml: failedBody(message),
      stubbedDependencies: [...stubbedDependencies].sort(),
      error: message,
    };
  }
}

export function renderPreviewPage(entry, bodyHtml, css) {
  const name = escapeHtml(entry?.name || entry?.id || '未知组件');
  const id = escapeHtml(entry?.id || '');
  const kind = escapeHtml(entry?.kind || '');
  const styles = Array.isArray(entry?.styles) ? entry.styles : [];
  const styleText = styles.map((style) => escapeHtml(style)).join(', ') || '—';
  const safeCss = String(css || BASE_CSS).replace(/<\/style/gi, '<\\/style');

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline';">
<title>${name} — 真实组件预览</title>
<style>${safeCss}</style>
</head>
<body>
<div class="rp-page">
<header class="rp-banner">
<p>${escapeHtml(SAMPLE_NOTICE)}</p>
<div class="rp-meta"><span><strong>组件：</strong>${name}</span><span><strong>ID：</strong>${id}</span><span><strong>类型：</strong>${kind}</span><span><strong>样式：</strong>${styleText}</span></div>
</header>
<main class="rp-stage">${bodyHtml || ''}</main>
</div>
</body>
</html>`;
}

function extractClassTokens(htmlBodies) {
  const tokens = new Set();
  const classPattern = /\bclass="([^"]*)"/g;
  for (const html of htmlBodies) {
    let match;
    while ((match = classPattern.exec(String(html || '')))) {
      for (const token of match[1].split(/\s+/)) {
        if (!token || token.includes('"') || token.includes('\\')) continue;
        tokens.add(token);
        if (tokens.size >= 5000) return [...tokens].sort();
      }
    }
  }
  return [...tokens].sort();
}

async function compileCss(runtime, htmlBodies) {
  const fallback = { css: BASE_CSS, cssValue: 'fallback', cssStatus: 'unavailable', reason: null };
  if (!runtime?.requireFromDeps || !runtime.depsDir) {
    fallback.reason = '依赖目录不可用，使用最小预览样式。';
    return fallback;
  }

  let postcss;
  let tailwindPlugin;
  try {
    postcss = runtime.requireFromDeps('postcss');
    tailwindPlugin = runtime.requireFromDeps('@tailwindcss/postcss');
  } catch (error) {
    fallback.reason = `Tailwind/PostCSS 不可用：${String(error?.message ?? error).slice(0, 300)}`;
    return fallback;
  }

  try {
    const tokens = extractClassTokens(htmlBodies).map((token) => token.replace(/["\\\n\r]/g, ''));
    const input = `@import "tailwindcss" source(none);\n@source inline("${tokens.join(' ')}");`;
    const from = path.join(path.dirname(runtime.depsDir), '.component-real-previews.css');
    const result = await postcss([tailwindPlugin()]).process(input, { from });
    return {
      css: `${result.css}\n${BASE_CSS}`,
      cssValue: 'tailwind',
      cssStatus: 'available',
      reason: null,
    };
  } catch (error) {
    fallback.reason = `Tailwind CSS 编译失败：${String(error?.message ?? error).slice(0, 300)}`;
    return fallback;
  }
}

function sourceLabel(entry) {
  const source = entry?.source || {};
  return `${source.repository || 'unknown'}@${source.commit || 'unknown'}`;
}

function baseManifestEntry(entry, cssResult) {
  return {
    id: entry.id,
    name: entry.name,
    kind: entry.kind,
    styles: Array.isArray(entry.styles) ? [...entry.styles] : [],
    renderStatus: 'pending',
    previewHtml: `${entry.id}.html`,
    previewHtmlSha256: '',
    screenshot: `${entry.id}.png`,
    screenshotStatus: 'pending',
    screenshotPendingReason: '截图尚未执行。',
    schematic: false,
    sampleData: 'fictional',
    stubbedDependencies: [],
    css: cssResult.cssValue,
    cssStatus: cssResult.cssStatus,
    ...(cssResult.reason ? { cssReason: cssResult.reason } : {}),
    source: sourceLabel(entry),
    license: entry.source?.license || 'unknown',
    fixtureSha256: fixtureHash(entry),
  };
}

function asGeneratedAt(now) {
  if (typeof now === 'function') now = now();
  if (now === undefined || now === null) return new Date().toISOString();
  if (now instanceof Date) return now.toISOString();
  const parsed = new Date(now);
  return Number.isNaN(parsed.getTime()) ? String(now) : parsed.toISOString();
}

function normalizeOnly(only) {
  if (!only) return null;
  const values = Array.isArray(only) ? only : String(only).split(',');
  const selected = new Set(values.map((value) => String(value).trim()).filter(Boolean));
  return selected.size ? selected : null;
}

async function readPreviousManifest(outDir) {
  try {
    const parsed = JSON.parse(
      await fs.promises.readFile(path.join(outDir, MANIFEST_FILENAME), 'utf8'),
    );
    return parsed?.version === REAL_PREVIEW_MANIFEST_VERSION ? parsed : null;
  } catch {
    return null;
  }
}

function countSummary(entries) {
  return {
    total: entries.length,
    rendered: entries.filter((entry) => entry.renderStatus === 'rendered').length,
    failed: entries.filter((entry) => entry.renderStatus === 'failed').length,
    pending: entries.filter((entry) => entry.renderStatus === 'pending').length,
    captured: entries.filter((entry) => entry.screenshotStatus === 'captured').length,
    screenshotPending: entries.filter((entry) => entry.screenshotStatus === 'pending').length,
  };
}

async function captureScreenshot(chromium, htmlPath, screenshotPath, width, height) {
  await fs.promises.mkdir(path.dirname(screenshotPath), { recursive: true });
  const args = [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--disable-background-networking',
    '--disable-default-apps',
    '--no-first-run',
    '--hide-scrollbars',
    '--run-all-compositor-stages-before-draw',
    '--virtual-time-budget=1000',
    `--window-size=${width},${height}`,
    `--screenshot=${screenshotPath}`,
    pathToFileURL(htmlPath).href,
  ];

  await new Promise((resolve, reject) => {
    const child = spawn(chromium, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      reject(new Error('Chromium 截图超时。'));
    }, 120_000);

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`Chromium 退出码 ${code}${stderr ? `：${stderr}` : ''}`));
    });
  });

  const bytes = await fs.promises.readFile(screenshotPath);
  if (bytes.length < PNG_MAGIC.length || !bytes.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) {
    throw new Error('Chromium 输出不是有效 PNG。');
  }
  return { sha256: sha256(bytes), bytes: bytes.length };
}

async function getLibrary(libraryRoot) {
  const library = await loadComponentLibrary(libraryRoot);
  if (!library || !Array.isArray(library.entries)) {
    throw new Error('loadComponentLibrary 未返回有效的 entries。');
  }
  return library;
}

export async function generateRealPreviews({
  libraryRoot,
  outDir,
  only,
  screenshots = true,
  width = 1200,
  height = 900,
  chromiumBin,
  depsDir,
  now,
} = {}) {
  const library = await getLibrary(libraryRoot);
  const resolvedOutDir = path.resolve(outDir || path.join(library.root, 'previews', 'real'));
  await fs.promises.mkdir(resolvedOutDir, { recursive: true });

  const sortedEntries = [...library.entries].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const selected = normalizeOnly(only);
  const runtime = createRuntime(depsDir);
  const previous = await readPreviousManifest(resolvedOutDir);
  const previousById = new Map((previous?.entries || []).map((entry) => [entry.id, entry]));
  const rendered = new Map();

  for (const entry of sortedEntries) {
    if (selected && !selected.has(entry.id)) continue;
    rendered.set(entry.id, await renderEntry(entry, runtime));
  }

  // Compile Tailwind per entry (only that entry's class tokens) so each
  // standalone preview HTML stays small instead of embedding the whole
  // library's utility CSS in every page.
  const cssById = new Map();
  for (const [id, result] of rendered) {
    cssById.set(id, await compileCss(runtime, [result.bodyHtml]));
  }
  const fallbackCss = { css: BASE_CSS, cssValue: 'fallback', cssStatus: 'unavailable', reason: null };

  const manifestEntries = [];
  const htmlToWrite = new Map();

  for (const entry of sortedEntries) {
    const cssResult = cssById.get(entry.id) || fallbackCss;
    const base = baseManifestEntry(entry, cssResult);
    const currentRender = rendered.get(entry.id);

    if (currentRender) {
      const record = {
        ...base,
        renderStatus: currentRender.status,
        stubbedDependencies: [...currentRender.stubbedDependencies].sort(),
      };
      if (currentRender.status === 'failed') record.renderError = currentRender.error;
      if (currentRender.status === 'pending') record.renderPendingReason = currentRender.error;

      const html = renderPreviewPage(entry, currentRender.bodyHtml, cssResult.css);
      record.previewHtmlSha256 = sha256(html);
      htmlToWrite.set(record.previewHtml, html);
      manifestEntries.push(record);
      continue;
    }

    const oldRecord = previousById.get(entry.id);
    if (oldRecord) {
      manifestEntries.push({
        ...oldRecord,
        id: entry.id,
        name: entry.name,
        kind: entry.kind,
        styles: Array.isArray(entry.styles) ? [...entry.styles] : [],
        source: sourceLabel(entry),
        license: entry.source?.license || 'unknown',
        fixtureSha256: fixtureHash(entry),
      });
      continue;
    }

    const reason = '本次使用 --only 时未选择该组件；尚无可复用的历史真实预览。';
    const record = {
      ...base,
      renderStatus: 'pending',
      renderPendingReason: reason,
      screenshotStatus: 'pending',
      screenshotPendingReason: '组件未在本次运行中选择，未执行截图。',
    };
    const html = renderPreviewPage(entry, pendingBody(reason), BASE_CSS);
    record.previewHtmlSha256 = sha256(html);
    htmlToWrite.set(record.previewHtml, html);
    manifestEntries.push(record);
  }

  for (const [relativePath, html] of htmlToWrite) {
    await fs.promises.writeFile(path.join(resolvedOutDir, relativePath), html, 'utf8');
  }

  const chromium = screenshots ? resolveBinary(chromiumBin) || findChromium() : null;
  if (screenshots) {
    for (const record of manifestEntries) {
      if (!rendered.has(record.id)) continue;
      if (!chromium) {
        record.screenshotStatus = 'pending';
        record.screenshotPendingReason = '未找到 Chromium；设置 CHROMIUM_BIN 或安装 Chromium。';
        delete record.screenshotSha256;
        delete record.screenshotBytes;
        continue;
      }

      const htmlPath = path.join(resolvedOutDir, record.previewHtml);
      const screenshotPath = path.join(resolvedOutDir, record.screenshot);
      try {
        const captured = await captureScreenshot(
          chromium,
          htmlPath,
          screenshotPath,
          Math.max(1, Number(width) || 1200),
          Math.max(1, Number(height) || 900),
        );
        record.screenshotStatus = 'captured';
        delete record.screenshotPendingReason;
        delete record.screenshotError;
        record.screenshotSha256 = captured.sha256;
        record.screenshotBytes = captured.bytes;
      } catch (error) {
        record.screenshotStatus = 'failed';
        record.screenshotError = String(error?.message ?? error).slice(0, 500);
        delete record.screenshotPendingReason;
        delete record.screenshotSha256;
        delete record.screenshotBytes;
      }
    }
  } else {
    for (const record of manifestEntries) {
      if (!rendered.has(record.id)) continue;
      record.screenshotStatus = 'pending';
      record.screenshotPendingReason = '截图已通过 --no-screenshots 禁用。';
      delete record.screenshotSha256;
      delete record.screenshotBytes;
    }
  }

  const manifest = {
    version: REAL_PREVIEW_MANIFEST_VERSION,
    generatedAt: asGeneratedAt(now),
    notice: REAL_PREVIEW_NOTICE,
    libraryVersion: library.version ?? null,
    viewport: {
      width: Math.max(1, Number(width) || 1200),
      height: Math.max(1, Number(height) || 900),
    },
    chromium: chromium || null,
    deps: runtime.versions,
    summary: countSummary(manifestEntries),
    entries: manifestEntries.sort((a, b) => String(a.id).localeCompare(String(b.id))),
  };

  await fs.promises.writeFile(
    path.join(resolvedOutDir, MANIFEST_FILENAME),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8',
  );
  return manifest;
}

function resolveManifestFile(outDir, manifestPath) {
  const root = path.resolve(outDir);
  const target = path.resolve(root, manifestPath);
  const relative = path.relative(root, target);
  if (relative.startsWith('..') || path.isAbsolute(relative)) return null;
  return target;
}

export async function checkRealPreviews(
  outDir,
  { requireScreenshots = false, libraryRoot } = {},
) {
  const problems = [];
  const resolvedOutDir = path.resolve(outDir);
  let manifest;

  try {
    manifest = JSON.parse(
      await fs.promises.readFile(path.join(resolvedOutDir, MANIFEST_FILENAME), 'utf8'),
    );
  } catch (error) {
    return [`無法讀取预览 manifest：${String(error?.message ?? error)}`];
  }

  if (manifest?.version !== REAL_PREVIEW_MANIFEST_VERSION) {
    problems.push(
      `manifest version 不匹配：期望 ${REAL_PREVIEW_MANIFEST_VERSION}，实际 ${manifest?.version ?? '缺失'}`,
    );
  }

  if (!Array.isArray(manifest?.entries)) {
    problems.push('manifest.entries 不是数组。');
    return problems;
  }

  let catalogEntries = null;
  try {
    const library = await getLibrary(libraryRoot);
    catalogEntries = library.entries;
  } catch (error) {
    problems.push(`无法加载组件 catalog：${String(error?.message ?? error)}`);
  }

  if (catalogEntries) {
    const expected = new Set(catalogEntries.map((entry) => entry.id));
    const seen = new Set();
    for (const entry of manifest.entries) {
      if (seen.has(entry?.id)) problems.push(`manifest 中组件重复：${entry?.id}`);
      seen.add(entry?.id);
      if (!expected.has(entry?.id)) problems.push(`manifest 存在 catalog 之外的组件：${entry?.id}`);
    }
    for (const id of expected) {
      if (!seen.has(id)) problems.push(`manifest 缺少 catalog 组件：${id}`);
    }
  }

  const validRenderStatuses = new Set(['rendered', 'failed', 'pending']);
  const validScreenshotStatuses = new Set(['captured', 'failed', 'pending']);

  for (const entry of manifest.entries) {
    if (!entry?.id) {
      problems.push('manifest.entries 中存在缺少 id 的条目。');
      continue;
    }

    if (!validRenderStatuses.has(entry.renderStatus)) {
      problems.push(`${entry.id}: renderStatus 无效：${entry.renderStatus}`);
    }
    if (entry.renderStatus === 'failed' && !entry.renderError) {
      problems.push(`${entry.id}: failed 条目缺少 renderError。`);
    }
    if (entry.renderStatus === 'pending' && !entry.renderPendingReason) {
      problems.push(`${entry.id}: pending 条目缺少 renderPendingReason。`);
    }
    if (entry.renderStatus === 'rendered' && entry.renderError) {
      problems.push(`${entry.id}: rendered 条目不应包含 renderError。`);
    }

    const htmlPath = resolveManifestFile(resolvedOutDir, entry.previewHtml || '');
    if (!htmlPath) {
      problems.push(`${entry.id}: previewHtml 路径越界。`);
    } else {
      try {
        const html = await fs.promises.readFile(htmlPath);
        const actualHash = sha256(html);
        if (!entry.previewHtmlSha256) {
          problems.push(`${entry.id}: 缺少 previewHtmlSha256。`);
        } else if (actualHash !== entry.previewHtmlSha256) {
          problems.push(`${entry.id}: HTML hash 不匹配。`);
        }
      } catch {
        problems.push(`${entry.id}: HTML 文件不存在或不可读：${entry.previewHtml}`);
      }
    }

    if (!validScreenshotStatuses.has(entry.screenshotStatus)) {
      problems.push(`${entry.id}: screenshotStatus 无效：${entry.screenshotStatus}`);
    }

    if (entry.screenshotStatus === 'captured') {
      const screenshotPath = resolveManifestFile(resolvedOutDir, entry.screenshot || '');
      if (!screenshotPath) {
        problems.push(`${entry.id}: screenshot 路径越界。`);
      } else {
        try {
          const png = await fs.promises.readFile(screenshotPath);
          if (png.length < PNG_MAGIC.length || !png.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) {
            problems.push(`${entry.id}: 截图不是有效 PNG。`);
          }
          if (!entry.screenshotSha256 || sha256(png) !== entry.screenshotSha256) {
            problems.push(`${entry.id}: PNG hash 不匹配。`);
          }
          if (entry.screenshotBytes !== png.length) {
            problems.push(`${entry.id}: screenshotBytes 不匹配。`);
          }
        } catch {
          problems.push(`${entry.id}: PNG 文件不存在或不可读：${entry.screenshot}`);
        }
      }
    } else if (entry.screenshotStatus === 'pending') {
      if (!entry.screenshotPendingReason) {
        problems.push(`${entry.id}: screenshot pending 条目缺少 screenshotPendingReason。`);
      }
      if (requireScreenshots) problems.push(`${entry.id}: 要求截图但状态为 pending。`);
    } else if (entry.screenshotStatus === 'failed') {
      if (!entry.screenshotError) problems.push(`${entry.id}: screenshot failed 条目缺少 screenshotError。`);
      if (requireScreenshots) problems.push(`${entry.id}: 要求截图但状态为 failed。`);
    }
  }

  const summary = countSummary(manifest.entries);
  for (const key of Object.keys(summary)) {
    if (manifest.summary?.[key] !== summary[key]) {
      problems.push(`manifest.summary.${key} 不一致：期望 ${summary[key]}，实际 ${manifest.summary?.[key]}`);
    }
  }

  return problems;
}

export function buildGalleryData(library, manifest) {
  const entries = [...(library?.entries || [])].sort((a, b) =>
    String(a.id).localeCompare(String(b.id)),
  );
  const byId = new Map((manifest?.entries || []).map((entry) => [entry.id, entry]));

  const styles = (library?.taxonomy || [])
    .map((style) => ({
      id: style.id,
      label: style.label,
      description: style.description,
      componentIds: entries
        .filter((entry) => (entry.styles || []).includes(style.id))
        .map((entry) => entry.id)
        .sort(),
    }))
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));

  const kinds = new Map();
  for (const entry of entries) {
    const kind = entry.kind || 'unknown';
    if (!kinds.has(kind)) kinds.set(kind, []);
    kinds.get(kind).push(entry.id);
  }

  return {
    version: 'component-gallery-v1',
    generatedAt: manifest?.generatedAt || null,
    notice: REAL_PREVIEW_NOTICE,
    styles,
    kinds: [...kinds.entries()]
      .sort(([a], [b]) => String(a).localeCompare(String(b)))
      .map(([kind, componentIds]) => ({ kind, componentIds: componentIds.sort() })),
    components: entries.map((entry) => {
      const preview = byId.get(entry.id) || {};
      return {
        id: entry.id,
        name: entry.name,
        kind: entry.kind,
        styles: Array.isArray(entry.styles) ? [...entry.styles] : [],
        purpose: entry.purpose,
        preview: `/component-previews/${entry.id}.png`,
        previewHtml: `library/previews/real/${entry.id}.html`,
        renderStatus: preview.renderStatus || 'pending',
        screenshotStatus: preview.screenshotStatus || 'pending',
        schematic: false,
        sampleData: 'fictional',
        license: entry.source?.license || 'unknown',
        source: entry.source,
      };
    }),
  };
}

function parseCli(argv) {
  const options = {
    outDir: null,
    only: null,
    screenshots: true,
    requireScreenshots: false,
    strict: false,
    check: false,
    width: 1200,
    height: 900,
    depsDir: null,
    galleryData: null,
  };

  const valueAfter = (index, flag) => {
    if (argv[index].startsWith(`${flag}=`)) return argv[index].slice(flag.length + 1);
    return argv[index + 1];
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--no-screenshots') {
      options.screenshots = false;
    } else if (argument === '--require-screenshots') {
      options.requireScreenshots = true;
    } else if (argument === '--strict') {
      options.strict = true;
    } else if (argument === '--check') {
      options.check = true;
    } else if (argument === '--out' || argument.startsWith('--out=')) {
      options.outDir = valueAfter(index, '--out');
      if (argument === '--out') index += 1;
    } else if (argument === '--only' || argument.startsWith('--only=')) {
      options.only = valueAfter(index, '--only');
      if (argument === '--only') index += 1;
    } else if (argument === '--width' || argument.startsWith('--width=')) {
      options.width = Number(valueAfter(index, '--width')) || 1200;
      if (argument === '--width') index += 1;
    } else if (argument === '--height' || argument.startsWith('--height=')) {
      options.height = Number(valueAfter(index, '--height')) || 900;
      if (argument === '--height') index += 1;
    } else if (argument === '--deps' || argument.startsWith('--deps=')) {
      options.depsDir = valueAfter(index, '--deps');
      if (argument === '--deps') index += 1;
    } else if (argument === '--gallery-data' || argument.startsWith('--gallery-data=')) {
      options.galleryData = valueAfter(index, '--gallery-data');
      if (argument === '--gallery-data') index += 1;
    }
  }

  return options;
}

async function writeGalleryData(target, library, manifest) {
  const resolved = path.resolve(target);
  await fs.promises.mkdir(path.dirname(resolved), { recursive: true });
  const gallery = buildGalleryData(library, manifest);
  await fs.promises.writeFile(resolved, `${JSON.stringify(gallery, null, 2)}\n`, 'utf8');
  return gallery;
}

async function main() {
  const options = parseCli(process.argv.slice(2));
  const library = await getLibrary();
  const outDir = path.resolve(
    options.outDir || path.join(library.root, 'previews', 'real'),
  );

  if (options.check) {
    const problems = await checkRealPreviews(outDir, {
      requireScreenshots: options.requireScreenshots,
    });
    console.log(JSON.stringify({ ok: problems.length === 0, problems }));
    if (problems.length) process.exitCode = 1;
    return;
  }

  const manifest = await generateRealPreviews({
    libraryRoot: library.root,
    outDir,
    only: options.only,
    screenshots: options.screenshots,
    width: options.width,
    height: options.height,
    depsDir: options.depsDir,
  });

  if (options.galleryData) {
    await writeGalleryData(options.galleryData, library, manifest);
  }

  const summary = {
    ...manifest.summary,
    outDir,
    manifest: path.join(outDir, MANIFEST_FILENAME),
  };
  console.log(JSON.stringify(summary));

  if (
    (options.strict && (manifest.summary.failed > 0 || manifest.summary.pending > 0)) ||
    (options.requireScreenshots && manifest.summary.captured !== manifest.summary.total)
  ) {
    process.exitCode = 1;
  }
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : null;
if (invokedPath === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(JSON.stringify({ error: String(error?.stack || error?.message || error) }));
    process.exitCode = 1;
  });
}
