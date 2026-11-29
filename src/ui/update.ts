// Is a newer version of the game out than the one on screen? The service worker serves the
// cached copy first and refreshes it quietly, so without this a new version only showed up on
// the launch after next, with no word that it had arrived.
import { useSyncExternalStore } from "react";

let ready = false;
const listeners = new Set<() => void>();

/** Ask the server which build is latest; version.json is never cached by the service worker. */
export async function checkForUpdate() {
  if (ready) return;
  try {
    const res = await fetch("./version.json", { cache: "no-store" });
    if (!res.ok) return;
    const { build } = (await res.json()) as { build?: unknown };
    // Only a newer build counts: a stale copy of the file must never offer a "downgrade".
    if (typeof build === "number" && build > __BUILD_ID__) {
      ready = true;
      listeners.forEach((l) => l());
    }
  } catch {
    /* offline, or hosted without version.json: nothing to offer */
  }
}

/** Check now and whenever the game comes back on screen (switching apps, unlocking the phone). */
export function watchForUpdates() {
  void checkForUpdate();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") void checkForUpdate();
  });
}

/**
 * Load the new version. The cached copy of the page is dropped first, so the reload fetches the
 * new one instead of being served the old one again. Game progress is saved on every move.
 */
export async function applyUpdate() {
  try {
    const pages = [new URL("./", location.href).href, new URL("./index.html", location.href).href, location.href];
    for (const key of await caches.keys()) {
      const cache = await caches.open(key);
      await Promise.all(pages.map((url) => cache.delete(url)));
    }
  } catch {
    /* no Cache Storage: a plain reload still fetches the page */
  }
  location.reload();
}

export function useUpdateReady(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => ready,
  );
}
