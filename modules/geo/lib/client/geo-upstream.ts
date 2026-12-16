"use client";

import { useEffect, useState } from 'react';
import { cacheableGeoPath, geoValidator } from '../shared/geo-cache';
import {
  type CachedGeoValue, forgetGeoMemory, geoCacheKey, invalidateGeoCache, loadGeoCache, saveGeoCache,
} from './geo-cache';

let namespace = '', epoch = 0, identityCheckedAt = 0;
let identityRequest: Promise<string> | undefined;
const inFlight = new Map<string, Promise<unknown>>();
export const GEO_DATA_CHANGED = 'geo-data-changed';
export class GeoRequestError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

function fetchGeo(path: string, init: RequestInit = {}, timeoutMs = 90_000) {
  return fetch('/api/geo-monitor/upstream' + path, {
    ...init,
    cache: 'no-store',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...init.headers },
    signal: init.signal
      ? AbortSignal.any([init.signal, AbortSignal.timeout(timeoutMs)])
      : AbortSignal.timeout(timeoutMs),
  });
}

async function parseGeo<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new GeoRequestError(typeof payload?.detail === 'string' ? payload.detail : '读取数据失败，请稍后重试。', response.status);
  }
  // An empty or malformed success must not replace a previously valid response.
  return response.status === 204 ? {} as T : response.json();
}

function checkEpoch(start: number) {
  if (start !== epoch) throw new Error('数据连接已切换，请重新加载');
}

function resetReads() {
  epoch++;
  inFlight.clear();
}

function changed(prefix: string) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(GEO_DATA_CHANGED, { detail: prefix }));
  try { localStorage.setItem('geo-data-change', JSON.stringify({ namespace, prefix, at: Date.now() })); } catch {}
}

function resetConnection() {
  const previous = namespace;
  resetReads();
  namespace = '';
  identityRequest = undefined;
  if (previous) void invalidateGeoCache(previous);
  changed('connection');
}

// Authenticate this browser session before selecting an account's disk cache.
export function geoCacheNamespace(): Promise<string> {
  if (identityRequest && Date.now() - identityCheckedAt < 30_000) return identityRequest;
  identityCheckedAt = Date.now();
  const pending = fetchGeo('/status', {}, 15_000)
    .then(response => parseGeo<{cache_namespace?: string}>(response))
    .then(status => {
      if (identityRequest !== pending) throw new Error('数据连接已切换，请重新加载');
      const next = status.cache_namespace || '';
      if (namespace && namespace !== next) {
        resetConnection();
        throw new Error('数据连接已切换，请重新加载');
      }
      namespace = next;
      return next;
    }).catch(error => {
      if (identityRequest === pending) identityRequest = undefined;
      throw error;
    });
  return identityRequest = pending;
}

export async function requestGeoUpstream<T>(path: string, init: RequestInit = {}, timeoutMs = 90_000): Promise<T> {
  const start = epoch;
  const value = await parseGeo<T>(await fetchGeo(path, init, timeoutMs));
  const method = (init.method || 'GET').toUpperCase();
  if (method === 'GET') {
    checkEpoch(start);
  } else if (path === '/settings') {
    resetConnection();
  } else if (!(path.endsWith('/workspace') && method === 'PUT')) {
    // Submitting a sync only queues work, it does not invalidate existing results.
    if (path.endsWith('/sync')) return value;
    const prefix = /^\/brands\/[^/]+/.exec(path)?.[0] || '';
    resetReads();
    if (namespace) await invalidateGeoCache(namespace, prefix);
    changed(prefix);
  }
  return value;
}

function validatedValue<T>(cached: CachedGeoValue<T>, response: Response): T {
  const syncedAt = response.headers.get('x-geo-synced-at');
  const value = cached.value;
  // A successful empty sync may advance the clock without changing any metrics.
  if (syncedAt && value && typeof value === 'object' && 'synced_at' in value && value.synced_at !== syncedAt) {
    const sync = 'sync' in value && value.sync && typeof value.sync === 'object' ? value.sync : {};
    // Keep the newer timestamp in memory so the next warm paint cannot jump
    // back to the date of the last full download. Don't rewrite the disk body.
    cached.value = { ...value, synced_at: syncedAt, sync: { ...sync, synced_at: syncedAt } };
  }
  return cached.value;
}

async function revalidate<T>(account: string, path: string, start: number, cached?: CachedGeoValue<T>): Promise<T> {
  const etag = geoValidator(cached?.etag);
  let response = await fetchGeo(path, etag ? { headers: { 'If-None-Match': etag } } : {});
  checkEpoch(start);
  if (response.status === 304 && (!etag || !cached || response.headers.get('etag') !== etag)) {
    // A validator is useful only with its exact body. Retry an unusable 304 once.
    response = await fetchGeo(path);
    checkEpoch(start);
  }
  const serverAccount = response.headers.get('x-geo-cache-namespace');
  if (account && serverAccount && serverAccount !== account) {
    resetConnection();
    throw new Error('数据连接已切换，请重新加载');
  }
  if (response.status === 304 && cached && etag && response.headers.get('etag') === etag) {
    return validatedValue(cached, response);
  }
  if (account && [401, 403, 404, 410].includes(response.status)) {
    await invalidateGeoCache(account, path.split('?')[0]);
    if ([401, 403].includes(response.status)) identityRequest = undefined;
  }
  const value = await parseGeo<T>(response);
  checkEpoch(start);
  if (account) await saveGeoCache(account, path, value, geoValidator(response.headers.get('etag')));
  checkEpoch(start);
  return value;
}

export async function readGeoCached<T>(path: string, onCache?: (value: T, savedAt: number) => void): Promise<T> {
  if (!cacheableGeoPath(path)) return requestGeoUpstream<T>(path);
  const start = epoch;
  const account = await geoCacheNamespace();
  const cached = account ? await loadGeoCache<T>(account, path) : undefined;
  checkEpoch(start);
  if (cached) onCache?.(cached.value, cached.savedAt);
  const key = geoCacheKey(account, path);
  let pending = inFlight.get(key) as Promise<T> | undefined;
  if (!pending) {
    pending = revalidate<T>(account, path, start, cached).finally(() => {
      if (inFlight.get(key) === pending) inFlight.delete(key);
    });
    inFlight.set(key, pending);
  }
  return pending;
}

// Handle each storage event once, not once per mounted dashboard card. The
// writing tab already cleared IndexedDB, but this tab may still have a warm Map.
function storageChanged(event: StorageEvent) {
  if (event.key !== 'geo-data-change' || !event.newValue) return;
  try {
    const data = JSON.parse(event.newValue);
    const connection = data.prefix === 'connection' || Boolean(namespace && data.namespace !== namespace);
    resetReads();
    if (namespace) forgetGeoMemory(namespace, connection ? '' : data.prefix);
    if (connection) { identityRequest = undefined; namespace = ''; }
    window.dispatchEvent(new CustomEvent(GEO_DATA_CHANGED, { detail: connection ? 'connection' : data.prefix }));
  } catch { /* Ignore malformed events. */ }
}

let subscribers = 0;
export function useGeoRemote<T>(path: string | null, revision: number | string = 0) {
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<{
    path: string; value?: T; error?: string; refreshing?: boolean; cached?: boolean; updatedAt?: number;
  }>({ path: '' });
  useEffect(() => {
    if (!path) return;
    let active = true;
    const read = () => {
      setResult(old => old.path === path ? { ...old, refreshing: true } : { path, refreshing: true });
      readGeoCached<T>(path, (value, savedAt) => {
        if (active) setResult({ path, value, cached: true, updatedAt: savedAt, refreshing: true });
      }).then(value => {
        if (active) setResult({ path, value, updatedAt: Date.now(), refreshing: false, cached: false });
      }, error => {
        if (!active) return;
        const denied = error instanceof GeoRequestError && [401, 403, 404, 410].includes(error.status);
        setResult(old => ({
          ...(denied ? {} : old), path, refreshing: false,
          error: (old.cached && !denied ? '当前显示缓存，更新失败：' : '') + (error instanceof Error ? error.message : '读取数据失败。'),
        }));
      });
    };
    read();
    const timer = cacheableGeoPath(path) ? setInterval(() => { if (!document.hidden) read(); }, 30_000) : undefined;
    return () => { active = false; if (timer) clearInterval(timer); };
  }, [path, revision, refresh]);
  useEffect(() => {
    const reload = (event?: Event) => {
      if (event instanceof CustomEvent && event.detail === 'connection') setResult({ path: '' });
      setRefresh(v => v + 1);
    };
    const foreground = () => { if (document.visibilityState === 'visible') reload(); };
    if (subscribers++ === 0) window.addEventListener('storage', storageChanged);
    window.addEventListener(GEO_DATA_CHANGED, reload);
    document.addEventListener('visibilitychange', foreground);
    window.addEventListener('online', reload);
    return () => {
      if (--subscribers === 0) window.removeEventListener('storage', storageChanged);
      window.removeEventListener(GEO_DATA_CHANGED, reload);
      document.removeEventListener('visibilitychange', foreground);
      window.removeEventListener('online', reload);
    };
  }, []);
  const current = result.path === path;
  return {
    value: current ? result.value : undefined, error: current ? result.error : undefined,
    loading: Boolean(path) && (!current || !result.value && !result.error),
    refreshing: current && result.refreshing, cached: current && result.cached,
    updatedAt: current ? result.updatedAt : undefined,
  };
}
