import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";
import { addDays, fmtDec, isoToDisp, num, parseDateInput, todayISO } from "../lib/format";

// ---------- hooks ----------
export function useKeys(handler: (e: KeyboardEvent) => void) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const f = (e: KeyboardEvent) => ref.current(e);
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, []);
}

/** Attach to a <form>/<div onKeyDown>: Enter → next field, Shift+Enter → previous, Ctrl+S / Ctrl+Enter → save. */
export function formKeys(onSave: () => void, onEsc?: () => void) {
  return (e: React.KeyboardEvent<HTMLElement>) => {
    if ((e.ctrlKey || e.metaKey) && (e.key === "s" || e.key === "Enter")) { e.preventDefault(); onSave(); return; }
    if (e.key === "Escape" && onEsc && !e.defaultPrevented) { e.preventDefault(); onEsc(); return; }
    const t = e.target as HTMLElement;
    if (e.key !== "Enter" || e.ctrlKey || t.tagName === "BUTTON" || t.tagName === "TEXTAREA") return;
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-nav]:not([disabled])")];
    const i = items.indexOf(t);
    if (i < 0) return;
    e.preventDefault();
    if (e.shiftKey) { items[Math.max(0, i - 1)]?.focus(); return; }
    if (i === items.length - 1) { onSave(); return; }
    const n = items[i + 1];
    n.focus();
    if (n instanceof HTMLInputElement) n.select();
  };
}

// ---------- toast ----------
type ToastFn = (msg: string, kind?: "ok" | "err") => void;
const ToastCtx = createContext<ToastFn>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastHost({ children }: { children: ReactNode }) {
  const [t, setT] = useState<{ msg: string; kind: string; n: number } | null>(null);
  const timer = useRef<number>();
  const fn = useCallback<ToastFn>((msg, kind = "ok") => {
    setT({ msg, kind, n: Math.random() });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setT(null), kind === "err" ? 4200 : 1800);
  }, []);
  return (
    <ToastCtx.Provider value={fn}>
      {children}
      {t && <div key={t.n} className={`toast ${t.kind}`} role="status">{t.msg}</div>}
    </ToastCtx.Provider>
  );
}

// ---------- layout atoms ----------
export function Field({ label, hint, span, children, htmlFor }: { label: string; hint?: string; span?: number; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="fld" style={span ? { gridColumn: `span ${span}` } : undefined}>
      <label className="fld-l" htmlFor={htmlFor}>{label}{hint && <em>{hint}</em>}</label>
      {children}
    </div>
  );
}
export const Kbd = ({ children }: { children: ReactNode }) => <kbd>{children}</kbd>;
export function Btn({ children, kbd, variant = "ghost", ...p }: { kbd?: string; variant?: "ghost" | "primary" | "danger" } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" {...p} className={`btn ${variant} ${p.className ?? ""}`}>
      {children}{kbd && <Kbd>{kbd}</Kbd>}
    </button>
  );
}

// ---------- inputs ----------
type InpProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, "onChange" | "value"> & { value: string; onChange: (v: string) => void };
export function Text({ value, onChange, ...p }: InpProps) {
  return <input className="inp" data-nav {...p} value={value} onChange={(e) => onChange(e.target.value)} onFocus={(e) => e.target.select()} autoComplete="off" spellCheck={false} />;
}

export function Num({ value, onChange, decimals = 2, ...p }: InpProps & { decimals?: number }) {
  return (
    <input
      className="inp num" data-nav inputMode="decimal" autoComplete="off" {...p} value={value}
      onChange={(e) => /^[0-9.,]*$/.test(e.target.value) && onChange(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={() => value.trim() && onChange(fmtDec(num(value), decimals))}
    />
  );
}

const pad2 = (n: number) => String(n).padStart(2, "0");
const isoOf = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const dateOf = (iso: string) => new Date(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
const addMonthsISO = (iso: string, n: number) => {
  const d = dateOf(iso), day = d.getDate();
  d.setDate(1); d.setMonth(d.getMonth() + n);
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return isoOf(d);
};
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Month grid (Mon-first). Mouse clicks pick a day; keyboard is handled by the owning input so focus never leaves it. */
function Calendar({ cursor, value, onPick, onMove }: { cursor: string; value: string; onPick: (iso: string) => void; onMove: (iso: string) => void }) {
  const c = dateOf(cursor), first = new Date(c.getFullYear(), c.getMonth(), 1);
  const lead = (first.getDay() + 6) % 7; // blanks before the 1st (Monday first)
  const days = new Date(c.getFullYear(), c.getMonth() + 1, 0).getDate();
  const today = todayISO();
  const cells = Array.from({ length: 42 }, (_, i) => { const d = i - lead + 1; return d >= 1 && d <= days ? isoOf(new Date(c.getFullYear(), c.getMonth(), d)) : ""; });
  return (
    <div className="cal" role="dialog" aria-label="Calendar" onMouseDown={(e) => e.preventDefault()}>
      <div className="cal-h">
        <button type="button" tabIndex={-1} aria-label="Previous month" onClick={() => onMove(addMonthsISO(cursor, -1))}>‹</button>
        <b>{MONTHS[c.getMonth()]} {c.getFullYear()}</b>
        <button type="button" tabIndex={-1} aria-label="Next month" onClick={() => onMove(addMonthsISO(cursor, 1))}>›</button>
      </div>
      <div className="cal-g cal-w">{["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((w) => <span key={w}>{w}</span>)}</div>
      <div className="cal-g">
        {cells.map((iso, i) => iso
          ? <button type="button" tabIndex={-1} key={i} className={`${iso === cursor ? "cur" : ""} ${iso === value ? "sel" : ""} ${iso === today ? "now" : ""}`} onClick={() => onPick(iso)}>{+iso.slice(8)}</button>
          : <i key={i} />)}
      </div>
      <div className="cal-f"><kbd>←→↑↓</kbd> day · <kbd>PgUp/PgDn</kbd> month · <kbd>Enter</kbd> pick · <kbd>T</kbd> today · <kbd>Esc</kbd></div>
    </div>
  );
}

/** Type the date (5, 5/12, 051226 …) or press Space / click the icon for a calendar. Enter moves on; an empty box falls back to the previous date. */
export function DateInput({ value, onChange, id, nav = true, first }: { value: string; onChange: (iso: string) => void; id?: string; nav?: boolean; first?: boolean }) {
  const [text, setText] = useState(isoToDisp(value));
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(value || todayISO());
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (parseDateInput(text, value) !== value) setText(isoToDisp(value)); /* eslint-disable-next-line */ }, [value]);
  const commit = () => {
    const iso = parseDateInput(text, value || todayISO());
    if (iso) { onChange(iso); setText(isoToDisp(iso)); } else setText(isoToDisp(value));
  };
  const step = (n: number) => { const iso = addDays(value || todayISO(), n); onChange(iso); setText(isoToDisp(iso)); };
  const openCal = () => { setCursor(parseDateInput(text, value || todayISO()) ?? (value || todayISO())); setOpen(true); };
  const pick = (iso: string) => { onChange(iso); setText(isoToDisp(iso)); setOpen(false); input.current?.focus(); };
  const move = (iso: string) => setCursor(iso);
  const calKeys = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const k = e.key, stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (k === "ArrowLeft") { stop(); move(addDays(cursor, -1)); }
    else if (k === "ArrowRight") { stop(); move(addDays(cursor, 1)); }
    else if (k === "ArrowUp") { stop(); move(addDays(cursor, -7)); }
    else if (k === "ArrowDown") { stop(); move(addDays(cursor, 7)); }
    else if (k === "PageUp") { stop(); move(addMonthsISO(cursor, -1)); }
    else if (k === "PageDown") { stop(); move(addMonthsISO(cursor, 1)); }
    else if (k === "Enter" || k === " ") { stop(); pick(cursor); }
    else if (k === "Escape") { stop(); setOpen(false); }
    else if (k.toLowerCase() === "t" && !e.ctrlKey) { stop(); move(todayISO()); }
    else if (k === "Tab") setOpen(false);
  };
  return (
    <div className="date-wrap">
      <input
        ref={input} id={id} className="inp date" {...(nav ? { "data-nav": true } : {})} {...(first ? { "data-first": true } : {})} value={text} placeholder="dd-mm-yyyy" autoComplete="off"
        onChange={(e) => setText(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={() => { setOpen(false); commit(); }}
        onKeyDown={(e) => {
          if (open) { calKeys(e); return; }
          if (e.key === " " && !e.ctrlKey && !e.altKey) { e.preventDefault(); e.stopPropagation(); openCal(); }
          else if (e.key === "Enter") commit();
          else if (e.key === "ArrowUp" || e.key === "+" || e.key === "=") { e.preventDefault(); step(1); }
          else if (e.key === "ArrowDown") { e.preventDefault(); step(-1); }
          else if (e.key.toLowerCase() === "t" && !e.ctrlKey) { e.preventDefault(); onChange(todayISO()); setText(isoToDisp(todayISO())); }
        }}
      />
      <button type="button" className="date-ico" tabIndex={-1} aria-label="Open calendar" title="Calendar (Space)" onMouseDown={(e) => e.preventDefault()} onClick={() => { if (open) setOpen(false); else { input.current?.focus(); openCal(); } }}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4.5" width="18" height="16" rx="2.5" /><path d="M3 9.5h18M8 2.5v4M16 2.5v4" /></svg>
      </button>
      {open && <Calendar cursor={cursor} value={parseDateInput(text, value || todayISO()) ?? value} onPick={pick} onMove={move} />}
    </div>
  );
}

/** `hotkeys`: each option's `key` switches it from anywhere on the page (Alt+key also works while typing). */
export function Segmented<T extends string>({ value, options, onChange, nav = true, hotkeys = false }: { value: T; options: { id: T; label: string; key?: string }[]; onChange: (v: T) => void; nav?: boolean; hotkeys?: boolean }) {
  useEffect(() => {
    if (!hotkeys) return;
    const f = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || document.querySelector(".scrim")) return;
      const el = e.target as HTMLElement | null;
      if (!e.altKey && el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable)) return;
      const o = options.find((x) => x.key && x.key === e.key.toLowerCase());
      if (o) { e.preventDefault(); onChange(o.id); }
    };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  });
  return (
    <div
      className="seg" role="radiogroup" tabIndex={0} {...(nav ? { "data-nav": true } : {})}
      onKeyDown={(e) => {
        const i = options.findIndex((o) => o.id === value);
        if (e.key === "ArrowRight") { e.preventDefault(); onChange(options[(i + 1) % options.length].id); }
        else if (e.key === "ArrowLeft") { e.preventDefault(); onChange(options[(i - 1 + options.length) % options.length].id); }
        else { const o = options.find((x) => x.key && x.key === e.key.toLowerCase()); if (o) { e.preventDefault(); onChange(o.id); } }
      }}
    >
      {options.map((o) => (
        <span key={o.id} role="radio" aria-checked={o.id === value} className={o.id === value ? "on" : ""} onClick={() => onChange(o.id)}>
          {o.label}{o.key && <Kbd>{o.key.toUpperCase()}</Kbd>}
        </span>
      ))}
    </div>
  );
}

// ---------- combo box ----------
export type Opt = { id: string; label: string; sub?: string };
export type ComboVal = { id?: string; text: string };
export function Combo({ options, value, onChange, allowCreate, placeholder, invalid, first, id }: {
  options: Opt[]; value: ComboVal; onChange: (v: ComboVal) => void; allowCreate?: boolean; placeholder?: string; invalid?: boolean; first?: boolean; id?: string;
}) {
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const arrowed = useRef(false);
  const q = value.text.trim().toLowerCase();
  const matches = (q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options)
    .sort((a, b) => Number(b.label.toLowerCase().startsWith(q)) - Number(a.label.toLowerCase().startsWith(q)))
    .slice(0, 50);
  const exact = options.find((o) => o.label.toLowerCase() === q);
  const canCreate = !!allowCreate && !!q && !exact;
  const rows: (Opt | "create")[] = [...matches, ...(canCreate ? (["create"] as const) : [])];
  useEffect(() => { setHi(exact ? Math.max(0, matches.findIndex((m) => m.id === exact.id)) : 0); /* eslint-disable-next-line */ }, [value.text, open]);
  useEffect(() => { listRef.current?.querySelector(".on")?.scrollIntoView({ block: "nearest" }); }, [hi, open]);

  const pick = (r: Opt | "create" | undefined) => {
    if (r && r !== "create") onChange({ id: r.id, text: r.label });
    setOpen(false);
  };
  const resolve = () => {
    if (value.id) return;
    if (exact) onChange({ id: exact.id, text: exact.label });
    else if (!allowCreate && matches.length === 1 && q) onChange({ id: matches[0].id, text: matches[0].label });
  };
  return (
    <div className="combo">
      <input
        id={id} className={`inp ${invalid ? "bad" : ""}`} data-nav {...(first ? { "data-first": true } : {})}
        role="combobox" aria-expanded={open} autoComplete="off" spellCheck={false}
        placeholder={placeholder} value={value.text}
        onChange={(e) => { onChange({ text: e.target.value }); setOpen(true); }}
        onFocus={(e) => e.target.select()}
        onClick={() => setOpen(true)}
        onBlur={() => { setOpen(false); arrowed.current = false; resolve(); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); e.stopPropagation(); arrowed.current = true; if (!open) setOpen(true); else setHi((h) => Math.min(h + 1, rows.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); arrowed.current = true; setHi((h) => Math.max(h - 1, 0)); }
          else if (e.key === "Escape" && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); }
          else if (e.key === "Enter" && open && !(e.ctrlKey || e.metaKey)) { if (q || arrowed.current) pick(rows[hi]); else setOpen(false); }
        }}
      />
      {open && rows.length > 0 && (
        <div className="combo-list" ref={listRef} onMouseDown={(e) => e.preventDefault()}>
          {rows.map((r, i) =>
            r === "create" ? (
              <div key="create" className={`combo-opt create ${i === hi ? "on" : ""}`} onMouseEnter={() => setHi(i)} onClick={() => pick(r)}>
                <span>Create “{value.text.trim()}”</span>
              </div>
            ) : (
              <div key={r.id} className={`combo-opt ${i === hi ? "on" : ""}`} onMouseEnter={() => setHi(i)} onClick={() => pick(r)}>
                <span>{r.label}</span>{r.sub && <small>{r.sub}</small>}
              </div>
            ),
          )}
        </div>
      )}
    </div>
  );
}

// ---------- dialogs ----------
export function Modal({ title, children, onClose, width = 460 }: { title: string; children: ReactNode; onClose: () => void; width?: number }) {
  useEffect(() => {
    const f = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", f, true);
    return () => window.removeEventListener("keydown", f, true);
  }, [onClose]);
  return (
    <div className="scrim" onMouseDown={onClose}>
      <div className="modal" style={{ width }} role="dialog" aria-label={title} onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-h">{title}<Kbd>Esc</Kbd></div>
        {children}
      </div>
    </div>
  );
}

export function Confirm({ title, body, action = "Delete", onYes, onNo }: { title: string; body: string; action?: string; onYes: () => void; onNo: () => void }) {
  const yes = useRef<HTMLButtonElement>(null);
  useEffect(() => { yes.current?.focus(); }, []);
  return (
    <Modal title={title} onClose={onNo} width={400}>
      <p className="modal-p">{body}</p>
      <div className="modal-f">
        <Btn onClick={onNo}>Cancel <Kbd>Esc</Kbd></Btn>
        <button ref={yes} type="button" className="btn danger" onClick={onYes}>{action} <Kbd>Enter</Kbd></button>
      </div>
    </Modal>
  );
}
