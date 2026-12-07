/**
 * Light / dark theme. "System" follows the computer's setting (the stylesheet's
 * `prefers-color-scheme: dark` rules). Choosing Light or Dark switches those same rules
 * on or off for every media query, so the colours live in one place. Per device.
 */
export type Theme = 'system' | 'light' | 'dark';
const KEY = 'people.theme';
const DARK = '(prefers-color-scheme: dark)';

export function getTheme(): Theme {
  try {
    const t = localStorage.getItem(KEY);
    if (t === 'light' || t === 'dark') return t;
  } catch { /* storage unavailable */ }
  return 'system';
}

function apply(theme: Theme) {
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try { rules = sheet.cssRules; } catch { continue; }
    for (const r of Array.from(rules)) {
      if (!(r instanceof CSSMediaRule)) continue;
      const m = r as CSSMediaRule & { _dark?: boolean };
      if (m._dark === undefined) m._dark = m.media.mediaText.replace(/\s/g, '') === DARK.replace(/\s/g, '');
      if (!m._dark) continue;
      m.media.mediaText = theme === 'system' ? DARK : theme === 'dark' ? 'all' : 'not all';
    }
  }
  document.documentElement.dataset.theme = theme;
}

export function setTheme(theme: Theme) {
  try { localStorage.setItem(KEY, theme); } catch { /* storage unavailable */ }
  apply(theme);
}

/** Apply the saved choice now and again whenever a stylesheet is (re)loaded. */
export function initTheme() {
  apply(getTheme());
  new MutationObserver(() => apply(getTheme())).observe(document.head, { childList: true, subtree: true, characterData: true });
  window.addEventListener('load', () => apply(getTheme()));
}
