declare const __APP_VERSION__: string;
declare const __APP_COMMIT__: string;
declare const __APP_BUILT__: string;

/** This copy of the app: version from package.json, commit and build time from the build. */
export const APP_VERSION = __APP_VERSION__;
export const APP_COMMIT = __APP_COMMIT__;
export const APP_BUILT = __APP_BUILT__;

export type LiveVersion = { version: string; commit: string; built: string };

/** What the website is serving right now (null when offline or running locally). */
export async function fetchLiveVersion(): Promise<LiveVersion | null> {
  try {
    const res = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as LiveVersion;
  } catch {
    return null;
  }
}
