"use client";

import { createStore, get, set, del, delMany, keys, entries } from 'idb-keyval';
export { cacheableGeoPath } from '../shared/geo-cache';

// 'version' is the local schema. The optional ETag belongs to this exact
// response; pre-upgrade entries can still paint but must be reloaded once.
export type CachedGeoValue<T> = { value: T; savedAt: number; etag?: string };
type Entry = CachedGeoValue<unknown> & { bytes: number; version: number };
const CACHE_VERSION = 3, AGE = 7 * 86400_000, LIMIT = 12 * 1024 * 1024;
const MAX_ENTRIES = 80, MAX_BYTES = 2 * 1024 * 1024;
const memory = new Map<string, Entry>();
let generation = 0;
let disk: ReturnType<typeof createStore> | undefined;
function database() { return disk ??= createStore('geo-response-cache-v2', 'responses'); }

export function geoCacheKey(namespace: string, path: string) {
  const url = new URL(path, 'http://geo.local');
  url.searchParams.sort();
  return namespace + ':' + url.pathname + url.search;
}

function usable(row?: Entry): row is Entry {
  return !!row && row.version === CACHE_VERSION && row.value !== undefined
    && Number.isFinite(row.savedAt) && Date.now() - row.savedAt <= AGE
    && Number.isFinite(row.bytes) && row.bytes > 0 && row.bytes <= MAX_BYTES;
}

function remember(key: string, row: Entry) {
  memory.delete(key);
  memory.set(key, row);
  let bytes = [...memory.values()].reduce((sum, item) => sum + item.bytes, 0);
  for (const [id, item] of memory) {
    if (memory.size <= MAX_ENTRIES && bytes <= LIMIT) break;
    bytes -= item.bytes;
    memory.delete(id);
  }
}

export async function loadGeoCache<T>(namespace: string, path: string): Promise<CachedGeoValue<T> | undefined> {
  const key = geoCacheKey(namespace, path);
  const current = memory.get(key);
  if (usable(current)) return current as CachedGeoValue<T>;
  const start = generation;
  try {
    const row = await get<Entry>(key, database());
    // Don't put an old disk read back in memory after a cross-tab invalidation.
    if (start !== generation || !usable(row)) return;
    remember(key, row);
    return row as CachedGeoValue<T>;
  } catch { /* Private browsing may disable IDB. */ }
}

export async function saveGeoCache(namespace: string, path: string, value: unknown, etag?: string) {
  const key = geoCacheKey(namespace, path);
  const bytes = new Blob([JSON.stringify(value)]).size;
  if (bytes > MAX_BYTES) {
    // Never resurrect a smaller, obsolete version when the replacement no longer fits.
    memory.delete(key);
    try { await del(key, database()); } catch {}
    return;
  }
  const row = { value, savedAt: Date.now(), etag, bytes, version: CACHE_VERSION };
  remember(key, row);
  try {
    await set(key, row, database());
    const rows = await entries<string, Entry>(database());
    rows.sort((a, b) => b[1]?.savedAt - a[1]?.savedAt);
    let used = 0, count = 0;
    const remove: string[] = [];
    for (const [id, data] of rows) {
      if (!usable(data) || count >= MAX_ENTRIES || used + data.bytes > LIMIT) {
        remove.push(id);
        memory.delete(id);
      } else {
        used += data.bytes;
        count++;
      }
    }
    if (remove.length) await delMany(remove, database());
  } catch { /* Network success remains usable if disk caching is unavailable. */ }
}

export function forgetGeoMemory(namespace: string, prefix = '') {
  generation++;
  for (const key of memory.keys()) if (key.startsWith(namespace + ':' + prefix)) memory.delete(key);
}

export async function invalidateGeoCache(namespace: string, prefix = '') {
  forgetGeoMemory(namespace, prefix);
  try {
    const ids = (await keys<string>(database())).filter(key => key.startsWith(namespace + ':' + prefix));
    if (ids.length) await delMany(ids, database());
  } catch { /* Storage is optional. */ }
}
