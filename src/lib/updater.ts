// App updates: Tauri's updater plugin checks the endpoint in tauri.conf.json, verifies the release's
// signature against the public key there, then downloads and installs it. Imported lazily so the
// plain-browser dev server (no Tauri) never breaks.
import type { Update } from "@tauri-apps/plugin-updater";

export type UpdateCheck = { update: Update | null; error?: string };

export async function checkForUpdate(): Promise<UpdateCheck> {
  try {
    const { check } = await import("@tauri-apps/plugin-updater");
    return { update: await check() };
  } catch (e) {
    return { update: null, error: String(e) };
  }
}

/** Downloads and installs, reporting 0–100 progress, then restarts the app. */
export async function installUpdate(update: Update, onProgress: (pct: number) => void) {
  let total = 0;
  let got = 0;
  await update.downloadAndInstall((e) => {
    if (e.event === "Started") total = e.data.contentLength ?? 0;
    else if (e.event === "Progress") { got += e.data.chunkLength; if (total) onProgress(Math.min(100, Math.round((got / total) * 100))); }
    else if (e.event === "Finished") onProgress(100);
  });
  const { relaunch } = await import("@tauri-apps/plugin-process");
  await relaunch();
}

export async function appVersion(): Promise<string> {
  try { return (await import("@tauri-apps/api/app")).getVersion(); } catch { return ""; }
}
