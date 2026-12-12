// Theme = mode (light/dark) + one palette for the main screen + one for the side panel.
// Main palette tokens are written to :root; side palette tokens are scoped on the <aside>, so
// every component simply uses var(--surface), var(--accent)… and picks the right colours by where it sits.
import { CSSProperties, useSyncExternalStore } from "react";

export type Mode = "light" | "dark";
export type Panel = "main" | "side";
type Tokens = Record<string, string>;
export type Palette = { id: string; name: string; light: Tokens; dark: Tokens };
export const CUSTOM = "custom";

// ---------- colour helpers (hex in, hex out) ----------
type RGB = [number, number, number];
export const normHex = (s: string): string | null => {
  let h = s.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(h)) h = h.split("").map((c) => c + c).join("");
  return /^[0-9a-f]{6}$/i.test(h) ? `#${h.toLowerCase()}` : null;
};
function hslToRgb(h: number, s: number, l: number): RGB {
  s /= 100; l /= 100;
  const k = (n: number) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}
function parse(c: string): RGB {
  const hx = normHex(c);
  if (hx) return [1, 3, 5].map((i) => parseInt(hx.slice(i, i + 2), 16)) as RGB;
  const m = c.match(/hsl\(\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%\s*\)/);
  return m ? hslToRgb(+m[1], +m[2], +m[3]) : [128, 128, 128];
}
const hex = (c: RGB) => "#" + c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("");
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const lum = (c: RGB) => { const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
/** Any token value (hex or hsl()) as #rrggbb — for colour pickers and hex boxes. */
export const toHexColor = (c: string) => hex(parse(c));

/** One background + one accent → a full token set. Light/dark is decided from the background itself. */
function generate(bgHex: string, accentHex: string): Tokens {
  const b = parse(bgHex), a = parse(accentHex), W: RGB = [255, 255, 255], K: RGB = [0, 0, 0];
  const dark = lum(b) < 0.35, up = dark ? W : K;
  const surface = dark ? mix(b, W, 0.04) : mix(b, W, 0.8);
  return {
    bg: hex(b), surface: hex(surface),
    sunk: hex(dark ? mix(b, W, 0.08) : mix(b, K, 0.03)),
    line: hex(dark ? mix(b, W, 0.14) : mix(b, K, 0.08)),
    "line-2": hex(dark ? mix(b, W, 0.22) : mix(b, K, 0.16)),
    ink: hex(mix(b, up, 0.92)), "ink-2": hex(mix(b, up, 0.68)), muted: hex(mix(b, up, 0.45)),
    accent: hex(a), "accent-ink": lum(a) > 0.3 ? "#111111" : "#ffffff",
    "accent-soft": hex(mix(surface, a, dark ? 0.22 : 0.12)),
  };
}

const hsl = (h: number, s: number, l: number) => `hsl(${h} ${s}% ${l}%)`;
function tinted(id: string, name: string, h: number, tint = 18, acc = 65): Palette {
  return {
    id, name,
    light: {
      bg: hsl(h, tint, 96), surface: "#ffffff", sunk: hsl(h, tint, 93), line: hsl(h, tint, 88), "line-2": hsl(h, tint, 80),
      ink: hsl(h, 14, 10), "ink-2": hsl(h, 8, 31), muted: hsl(h, 6, 53),
      accent: hsl(h, acc, 27), "accent-ink": "#ffffff", "accent-soft": hsl(h, 42, 92),
    },
    dark: {
      bg: hsl(h, 12, 7), surface: hsl(h, 12, 10), sunk: hsl(h, 12, 13), line: hsl(h, 10, 17), "line-2": hsl(h, 10, 24),
      ink: hsl(h, 14, 93), "ink-2": hsl(h, 8, 72), muted: hsl(h, 6, 53),
      accent: hsl(h, 55, 60), "accent-ink": hsl(h, 60, 8), "accent-soft": hsl(h, 40, 17),
    },
  };
}

const midnight: Tokens = {
  bg: "hsl(222 24% 8%)", surface: "hsl(222 22% 11%)", sunk: "hsl(222 20% 15%)", line: "hsl(222 18% 19%)", "line-2": "hsl(222 16% 27%)",
  ink: "hsl(220 20% 94%)", "ink-2": "hsl(220 10% 72%)", muted: "hsl(220 8% 54%)",
  accent: "hsl(172 55% 52%)", "accent-ink": "hsl(172 60% 8%)", "accent-soft": "hsl(172 35% 17%)",
  pos: "#4cc79c", neg: "#f0836e", warn: "#e0a84a", "warn-soft": "#2d2412",
};

export const PALETTES: Palette[] = [
  {
    id: "forest", name: "Forest",
    light: { bg: "#f6f5f1", surface: "#ffffff", sunk: "#f0eee9", line: "#e6e3dc", "line-2": "#d8d4ca", ink: "#17181b", "ink-2": "#4a4d55", muted: "#8a8d95", accent: "#0f5c4d", "accent-ink": "#ffffff", "accent-soft": "#e3f0ec" },
    dark: { bg: "#0f1113", surface: "#16191c", sunk: "#1c2024", line: "#262a2f", "line-2": "#343a41", ink: "#eceef0", "ink-2": "#b4b9c0", muted: "#7d848d", accent: "#3fbfa5", "accent-ink": "#06201b", "accent-soft": "#15302b" },
  },
  tinted("ocean", "Ocean", 205),
  tinted("indigo", "Indigo", 236),
  tinted("plum", "Plum", 285),
  tinted("rose", "Rose", 345),
  tinted("sand", "Sand", 34, 28, 75),
  {
    id: "graphite", name: "Graphite",
    light: { ...tinted("g", "g", 220, 4, 8).light, accent: "hsl(220 10% 20%)", "accent-soft": "hsl(220 8% 91%)" },
    dark: { ...tinted("g", "g", 220, 4, 8).dark, accent: "hsl(220 10% 82%)", "accent-ink": "hsl(220 10% 9%)", "accent-soft": "hsl(220 8% 18%)" },
  },
  { id: "midnight", name: "Midnight", light: midnight, dark: midnight },
];

const KEYS = ["bg", "surface", "sunk", "line", "line-2", "ink", "ink-2", "muted", "accent", "accent-ink", "accent-soft", "pos", "neg", "warn", "warn-soft"];
const find = (id: string) => PALETTES.find((p) => p.id === id) ?? PALETTES[0];
export const tokens = (id: string, mode: Mode): Tokens => find(id)[mode];

export type Custom = { bg?: string; accent?: string; ink?: string; ink2?: string };
export type Cfg = { main: Custom; side: Custom; inp?: string; focus?: string };
export type ThemeState = { mode: Mode; main: string; side: string; cfg: Record<Mode, Cfg>; inpW: number; focusW: number };

const ls = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const valid = (id: string | null) => (id && (id === CUSTOM || PALETTES.some((p) => p.id === id)) ? id : "forest");
const emptyCfg = (): Record<Mode, Cfg> => ({ light: { main: {}, side: {} }, dark: { main: {}, side: {} } });
const clean = (o: unknown): Custom => {
  const r: Custom = {}; const src = (o ?? {}) as Record<string, unknown>;
  (["bg", "accent", "ink", "ink2"] as const).forEach((k) => { const h = typeof src[k] === "string" ? normHex(src[k] as string) : null; if (h) r[k] = h; });
  return r;
};
function loadExtra(): { cfg: Record<Mode, Cfg>; inpW: number; focusW: number } {
  const cfg = emptyCfg(); let inpW = 1; let focusW = 3;
  try {
    const j = JSON.parse(ls("haul.theme.cfg") ?? "null");
    if (j) {
      (["light", "dark"] as Mode[]).forEach((m) => {
        cfg[m] = { main: clean(j.cfg?.[m]?.main), side: clean(j.cfg?.[m]?.side), inp: typeof j.cfg?.[m]?.inp === "string" ? normHex(j.cfg[m].inp) ?? undefined : undefined,
          focus: typeof j.cfg?.[m]?.focus === "string" ? normHex(j.cfg[m].focus) ?? undefined : undefined };
      });
      inpW = Math.min(4, Math.max(1, Math.round(Number(j.inpW)) || 1));
      focusW = Math.min(6, Math.max(1, Math.round(Number(j.focusW)) || 3));
    }
  } catch { /* ignore */ }
  return { cfg, inpW, focusW };
}
let state: ThemeState = {
  mode: (ls("haul.theme") ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")) as Mode,
  main: valid(ls("haul.pal.main")), side: valid(ls("haul.pal.side")), ...loadExtra(),
};
const subs = new Set<() => void>();

/** Final tokens for one panel: palette (preset or generated from hex) + the user's text-colour overrides. */
export function resolved(panel: Panel, s: ThemeState = state): Tokens {
  const c = s.cfg[s.mode][panel], base = PALETTES[0][s.mode];
  const t: Tokens = s[panel] === CUSTOM ? { ...base, ...generate(c.bg ?? base.bg, c.accent ?? base.accent) } : { ...tokens(s[panel], s.mode) };
  if (c.ink || c.ink2) {
    const bg = parse(t.bg);
    if (c.ink) { t.ink = c.ink; t["ink-2"] = hex(mix(parse(c.ink), bg, 0.28)); }
    if (c.ink2) t["ink-2"] = c.ink2;
    t.muted = hex(mix(parse(t["ink-2"]), bg, 0.4));
  }
  return t;
}

function commit(next: ThemeState) {
  state = next;
  try {
    localStorage.setItem("haul.theme", next.mode); localStorage.setItem("haul.pal.main", next.main); localStorage.setItem("haul.pal.side", next.side);
    localStorage.setItem("haul.theme.cfg", JSON.stringify({ cfg: next.cfg, inpW: next.inpW, focusW: next.focusW }));
  } catch { /* ignore */ }
  paint();
  subs.forEach((f) => f());
}
function paint() {
  const root = document.documentElement;
  root.dataset.theme = state.mode;
  KEYS.forEach((k) => root.style.removeProperty(`--${k}`));
  Object.entries(resolved("main")).forEach(([k, v]) => root.style.setProperty(`--${k}`, v));
  // input fields: optional border colour + thickness (CSS falls back to the palette when these are unset)
  const ic = state.cfg[state.mode].inp;
  if (ic) { root.style.setProperty("--inp-line", ic); root.style.setProperty("--inp-line-h", `color-mix(in srgb, ${ic} 65%, var(--ink))`); }
  else { root.style.removeProperty("--inp-line"); root.style.removeProperty("--inp-line-h"); }
  if (state.inpW !== 1) root.style.setProperty("--inp-w", `${state.inpW}px`); else root.style.removeProperty("--inp-w");
  // keyboard focus box: optional colour + glow thickness (CSS falls back to the accent and 3px when unset)
  const fc = state.cfg[state.mode].focus;
  if (fc) { root.style.setProperty("--focus", fc); root.style.setProperty("--focus-mix", "45%"); }
  else { root.style.removeProperty("--focus"); root.style.removeProperty("--focus-mix"); }
  if (state.focusW !== 3) root.style.setProperty("--focus-w", `${state.focusW}px`); else root.style.removeProperty("--focus-w");
}
paint();

export const useTheme = () => useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb); }, () => state);
export const sideStyle = (s: ThemeState) => {
  const t = resolved("side", s);
  // logo: original colours on a light panel, solid white on a dark one (decided from the panel's own surface, not just the mode)
  const dark = lum(parse(t.surface)) < 0.2;
  return {
    ...Object.fromEntries(Object.entries(t).map(([k, v]) => [`--${k}`, v])),
    "--logo-a": dark ? "#ffffff" : "#142f50",
    "--logo-b": dark ? "#ffffff" : "#2bb3ab",
  } as CSSProperties;
};

export const setMode = (mode: Mode) => commit({ ...state, mode });
export const setMain = (main: string) => commit({ ...state, main });
export const setSide = (side: string) => commit({ ...state, side });

const withCfg = (fn: (c: Cfg) => Cfg): Record<Mode, Cfg> => ({ ...state.cfg, [state.mode]: fn(state.cfg[state.mode]) });

/** Edit this panel's custom colours (bg/accent switch the panel to the generated "custom" palette; ink/ink2 are text overrides). */
export function setCustom(panel: Panel, patch: Partial<Custom>) {
  const cur = state.cfg[state.mode][panel];
  const touchesPalette = patch.bg !== undefined || patch.accent !== undefined;
  let next: Custom = { ...cur, ...patch };
  if (touchesPalette && state[panel] !== CUSTOM) { // start from what is on screen now, then apply the edit
    const t = resolved(panel);
    next = { ...cur, bg: toHexColor(t.bg), accent: toHexColor(t.accent), ...patch };
  }
  commit({ ...state, [panel]: touchesPalette ? CUSTOM : state[panel], cfg: withCfg((c) => ({ ...c, [panel]: next })) });
}
export const clearText = (panel: Panel, key: "ink" | "ink2") => {
  const cur = { ...state.cfg[state.mode][panel] }; delete cur[key];
  commit({ ...state, cfg: withCfg((c) => ({ ...c, [panel]: cur })) });
};
export const textOverride = (panel: Panel, s: ThemeState = state) => s.cfg[s.mode][panel];
export const setInputBorder = (color: string | undefined) => commit({ ...state, cfg: withCfg((c) => ({ ...c, inp: color })) });
export const setFocusColor = (color: string | undefined) => commit({ ...state, cfg: withCfg((c) => ({ ...c, focus: color })) });
export const setFocusWidth = (w: number) => commit({ ...state, focusW: Math.min(6, Math.max(1, Math.round(w))) });
export const setInputWidth = (w: number) => commit({ ...state, inpW: Math.min(4, Math.max(1, Math.round(w))) });

export const applyToBoth = (from: Panel) => {
  const to: Panel = from === "main" ? "side" : "main";
  const cfg = { light: { ...state.cfg.light, [to]: { ...state.cfg.light[from] } }, dark: { ...state.cfg.dark, [to]: { ...state.cfg.dark[from] } } };
  commit({ ...state, main: state[from], side: state[from], cfg });
};
export const resetTheme = () => commit({ ...state, main: "forest", side: "forest", cfg: emptyCfg(), inpW: 1, focusW: 3 });
