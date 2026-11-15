// Small shared helpers for the local server (no dependencies). The ones that don't need Node (times, text) live in
// util-core.mjs, so the browser can use them too; they are re-exported here.

import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export * from './util-core.mjs';

export const USER_AGENT = 'free-car-trips-map/0.7 (personal trip map: Hertz Freerider, DriveBack, Drive4Free)';

/** GET a URL and parse JSON, with a timeout and a clear error message. */
export async function fetchJson(url, { headers = {}, timeoutMs = 20000, label = new URL(url).host } = {}) {
  const res = await fetch(url, {
    headers: { accept: 'application/json', 'user-agent': USER_AGENT, ...headers },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`${label} answered ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new Error(`${label} sent something that isn't JSON`);
  }
}

/** A JSON object kept in memory and saved to disk (debounced). */
const pendingStores = new Set();

/** Write every cache file that has unsaved changes, right now (on shutdown or restart). */
export function flushStores() {
  for (const store of pendingStores) store.flush();
}

export function jsonStore(file, log = console) {
  let data = null;
  let loading = null;
  let timer = null;
  const store = {
    /** Synchronous write of unsaved changes, for when the process is about to stop. */
    flush() {
      if (!timer) return;
      clearTimeout(timer);
      timer = null;
      pendingStores.delete(store);
      try {
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file + '.tmp', JSON.stringify(data));
        renameSync(file + '.tmp', file);
      } catch (err) {
        log.warn?.(`[trip-map] could not save ${path.basename(file)}:`, err.message);
      }
    },
    load() {
      if (data) return Promise.resolve(data);
      loading ??= readFile(file, 'utf8')
        .then((t) => (data = JSON.parse(t)))
        .catch(() => (data = {}));
      return loading;
    },
    save() {
      clearTimeout(timer);
      pendingStores.add(store);
      timer = setTimeout(async () => {
        timer = null;
        pendingStores.delete(store);
        try {
          await mkdir(path.dirname(file), { recursive: true });
          await writeFile(file + '.tmp', JSON.stringify(data));
          await rename(file + '.tmp', file);
        } catch (err) {
          log.warn?.(`[trip-map] could not save ${path.basename(file)}:`, err.message);
        }
      }, 1500);
    },
  };
  return store;
}

/** Keep only the newest `max` entries (by `at`). */
export function trimStore(obj, max) {
  const keys = Object.keys(obj);
  if (keys.length <= max) return;
  keys.sort((a, b) => (obj[a].at || 0) - (obj[b].at || 0));
  for (const k of keys.slice(0, keys.length - max)) delete obj[k];
}
