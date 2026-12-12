import { useEffect, useMemo, useState } from "react";
import { Logo } from "./ui/Logo";
import { BarChart3, BookUser, CloudUpload, Command, Download, Landmark, Palette as PaletteIcon, ReceiptText, Settings2, Truck, Wallet, Minus, Square, X } from "lucide-react";
import { Kbd, Modal, ToastHost, useKeys } from "./ui/kit";
import ThemePanel from "./ui/ThemePanel";
import { setMode, sideStyle, useTheme } from "./lib/theme";
import { openDb } from "./lib/db";
import { badge, startAutoSync, useSyncState } from "./lib/autosync";
import TripEntry from "./pages/TripEntry";
import VoucherEntry from "./pages/VoucherEntry";
import { ExpenseReport, PartyRegisterReport, TreasuryReport, TruckReport } from "./pages/Reports";
import Masters from "./pages/Masters";
import Sync from "./pages/Sync";
import Updater, { CHECK_UPDATE } from "./ui/Updater";
import { appVersion } from "./lib/updater";

const PAGES = [
  { id: "trip", label: "Trip entry", group: "Entry", icon: Truck, el: TripEntry },
  { id: "voucher", label: "Payment / Receipt", group: "Entry", icon: Wallet, el: VoucherEntry },
  { id: "truck", label: "Truck report", group: "Reports", icon: BarChart3, el: TruckReport },
  { id: "expense", label: "Expense report", group: "Reports", icon: ReceiptText, el: ExpenseReport },
  { id: "treasury", label: "Treasury report", group: "Reports", icon: Landmark, el: TreasuryReport },
  { id: "party", label: "Party register", group: "Reports", icon: BookUser, el: PartyRegisterReport },
  { id: "masters", label: "Masters", group: "Setup", icon: Settings2, el: Masters },
  { id: "sync", label: "Sync", group: "Setup", icon: CloudUpload, el: Sync },
] as const;
type PageId = (typeof PAGES)[number]["id"];

/** Puts the cursor in the first input of the current page (the form's marked first field, else the first field on the page). */
function focusFirstInput() {
  const root = document.querySelector<HTMLElement>("main.page");
  const el = root?.querySelector<HTMLElement>("[data-first]") ?? root?.querySelector<HTMLElement>("input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled])");
  el?.focus();
  (el as HTMLInputElement | undefined)?.select?.();
}

function WinControls() {
  const w = () => import("@tauri-apps/api/window").then((m) => m.getCurrentWindow()).catch(() => null);
  return (
    <>
      <div className="drag-strip" data-tauri-drag-region />
      <div className="win-ctl">
        <button aria-label="Minimize" onClick={() => w().then((x) => x?.minimize())}><Minus size={14} /></button>
        <button aria-label="Maximize" onClick={() => w().then((x) => x?.toggleMaximize())}><Square size={11} /></button>
        <button className="close" aria-label="Close" onClick={() => w().then((x) => x?.close())}><X size={14} /></button>
      </div>
    </>
  );
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [minDone, setMinDone] = useState(false);
  const [err, setErr] = useState("");
  const [page, setPage] = useState<PageId>((localStorage.getItem("haul.page") as PageId) || "trip");
  const theme = useTheme();
  const [themeOpen, setThemeOpen] = useState(false);
  const [palette, setPalette] = useState(false);
  const [help, setHelp] = useState(false);
  const [altHint, setAltHint] = useState(false);
  const [ver, setVer] = useState("");
  const sync = useSyncState();
  const bdg = badge(sync);

  useEffect(() => { openDb().then(() => setReady(true)).catch((e) => setErr(String(e))); }, []);
  useEffect(() => { const t = setTimeout(() => setMinDone(true), 700); return () => clearTimeout(t); }, []);
  useEffect(() => { localStorage.setItem("haul.page", page); }, [page]);
  useEffect(() => { if (ready) startAutoSync(); }, [ready]);
  useEffect(() => { appVersion().then(setVer); }, []);

  // Pressing Alt shows the 1-8 page numbers in the side panel for ~3s (hidden at once when a number is pressed).
  useEffect(() => {
    let t: number | undefined;
    let active = false;
    const hide = () => { active = false; window.clearTimeout(t); setAltHint(false); };
    const down = (e: KeyboardEvent) => {
      if (e.key === "Alt") {
        e.preventDefault(); // stop Windows treating a lone Alt tap as "open window menu" (it swallows the next key)
        if (!e.repeat) { active = true; setAltHint(true); window.clearTimeout(t); t = window.setTimeout(hide, 3000); }
      } else if (e.ctrlKey && !e.altKey && e.code === "Space") {
        e.preventDefault(); e.stopPropagation(); hide(); focusFirstInput(); // Ctrl+Space: take keyboard control, land in the first input
      } else if (/^Digit[1-8]$/.test(e.code)) {
        if (e.altKey) hide(); // Alt+n is handled by the shortcut below
        else if (active && !e.ctrlKey && !e.metaKey) { e.preventDefault(); e.stopPropagation(); setPage(PAGES[+e.code.slice(5) - 1].id); hide(); } // plain n while badges show
      } else if (active) hide(); // any other key cancels the window
    };
    const up = (e: KeyboardEvent) => { if (e.key === "Alt") e.preventDefault(); };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    return () => { window.removeEventListener("keydown", down, true); window.removeEventListener("keyup", up, true); window.clearTimeout(t); };
  }, []);

  // Whenever the page changes (Alt+n, command bar, click) the cursor lands in that page's first input.
  useEffect(() => { if (!ready || !minDone) return; const t = setTimeout(focusFirstInput, 60); return () => clearTimeout(t); }, [page, ready, minDone]);

  useKeys((e) => {
    if (e.altKey && /^Digit[1-8]$/.test(e.code)) { e.preventDefault(); setPage(PAGES[+e.code.slice(5) - 1].id); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((p) => !p); }
    else if ((e.ctrlKey || e.metaKey) && e.key === "/") { e.preventDefault(); setHelp((h) => !h); }
    else if (e.altKey && e.code === "KeyT") { e.preventDefault(); setThemeOpen((t) => !t); }
  });

  const Page = useMemo(() => PAGES.find((p) => p.id === page)!.el, [page]);
  if (err) return <div className="boot">Database failed to open: {err}</div>;
  if (!ready || !minDone) return (
    <div className="boot splash" data-tauri-drag-region>
      <Logo className="splash-logo" />
      <div className="splash-bar"><i /></div>
    </div>
  );

  const groups = ["Entry", "Reports", "Setup"];
  return (
    <ToastHost>
      <WinControls />
      <div className={`app ${altHint ? "alt-hint" : ""}`}>
        <aside className="side" style={sideStyle(theme)}>
          <div className="brand" data-tauri-drag-region><Logo /></div>
          {groups.map((g) => (
            <nav key={g}>
              <div className="nav-g">{g}</div>
              {PAGES.map((p, i) => p.group === g && (
                <button key={p.id} className={`nav ${page === p.id ? "on" : ""}`} onClick={() => setPage(p.id)}>
                  <p.icon size={16} strokeWidth={1.8} /><span>{p.label}</span><b className="nav-num">{i + 1}</b>
                </button>
              ))}
            </nav>
          ))}
          <div className="side-f">
            <button className={`badge ${bdg.tone}`} title={bdg.title} onClick={() => setPage("sync")}><i /><span>{bdg.label}</span></button>
            <button className="nav" onClick={() => window.dispatchEvent(new Event(CHECK_UPDATE))} title="Check for a new version of the app"><Download size={16} strokeWidth={1.8} /><span>Updates{ver && ` · v${ver}`}</span></button>
            <button className="nav" onClick={() => setPalette(true)}><Command size={16} strokeWidth={1.8} /><span>Command bar</span><kbd>Ctrl K</kbd></button>
            <button className="nav" onClick={() => setThemeOpen(true)}><PaletteIcon size={16} strokeWidth={1.8} /><span>Theme</span><kbd>Alt T</kbd></button>
          </div>
        </aside>
        <main className="page" key={page}><Page /></main>
      </div>
      <Updater />
      {palette && <Palette close={() => setPalette(false)} go={(id) => { setPage(id); setPalette(false); }} toggle={() => { setMode(theme.mode === "dark" ? "light" : "dark"); setPalette(false); }} openTheme={() => { setPalette(false); setThemeOpen(true); }} help={() => { setPalette(false); setHelp(true); }} />}
      {help && <Help close={() => setHelp(false)} />}
      {themeOpen && <ThemePanel onClose={() => setThemeOpen(false)} />}
    </ToastHost>
  );
}

function Palette({ close, go, toggle, help, openTheme }: { close: () => void; go: (id: PageId) => void; toggle: () => void; help: () => void; openTheme: () => void }) {
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const items = [
    ...PAGES.map((p, n) => ({ label: p.label, hint: `Alt ${n + 1}`, run: () => go(p.id) })),
    { label: "Theme & colours", hint: "Alt T", run: openTheme },
    { label: "Check for updates", hint: "", run: () => { close(); window.dispatchEvent(new Event(CHECK_UPDATE)); } },
    { label: "Toggle dark / light", hint: "", run: toggle },
    { label: "Keyboard shortcuts", hint: "Ctrl /", run: help },
  ].filter((x) => x.label.toLowerCase().includes(q.toLowerCase()));
  return (
    <Modal title="Go to" onClose={close} width={460}>
      <input
        className="inp pal" autoFocus placeholder="Type a page or action…" value={q} onChange={(e) => { setQ(e.target.value); setI(0); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setI((x) => Math.min(x + 1, items.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setI((x) => Math.max(x - 1, 0)); }
          else if (e.key === "Enter") { e.preventDefault(); items[i]?.run(); }
        }}
      />
      <div className="pal-list">
        {items.map((x, n) => <div key={x.label} className={`combo-opt ${n === i ? "on" : ""}`} onMouseEnter={() => setI(n)} onClick={x.run}><span>{x.label}</span>{x.hint && <Kbd>{x.hint}</Kbd>}</div>)}
      </div>
    </Modal>
  );
}

function Help({ close }: { close: () => void }) {
  const rows: [string, string][] = [
    ["Ctrl Space", "Take keyboard control: cursor goes to the first input"], ["Alt 1–8", "Jump to a page"], ["Alt T", "Theme: mode and colour palettes"], ["Ctrl K", "Command bar"], ["Enter / Shift+Enter", "Next / previous field"], ["Ctrl S", "Save entry"],
    ["Esc", "Clear form · close dialog"], ["T  ·  ↑ ↓", "In a date: today · ±1 day (also typed 5, 5/12, 051226)"], ["R / P", "Receipt / Payment"],
    ["Alt E  ·  ↑ ↓", "Trip entry: go to expenses · move by row"],
    ["−  ·  Ctrl E", "Trip entry: remove the expense item · go to removed items (Enter adds back)"],
    ["Ctrl ↓", "Jump from form to recent list"], ["↑ ↓  Enter  Del", "Select · edit/open · delete in any list"], ["N", "New master record"],
    ["Ctrl E / Ctrl P", "Export CSV / Print a report"], ["F6 · Ctrl ↓↑", "Reports: next / previous section (filters → table → buttons)"], ["/  ·  Ctrl 1–4", "Reports: jump to search · quick date ranges"], ["U · D · S", "Sync page: push · pull · both"],
  ];
  return (
    <Modal title="Keyboard shortcuts" onClose={close} width={520}>
      <div className="help">{rows.map(([k, d]) => <div key={k}><Kbd>{k}</Kbd><span>{d}</span></div>)}</div>
    </Modal>
  );
}
