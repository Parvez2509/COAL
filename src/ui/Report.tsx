import { ReactNode, useEffect, useRef } from "react";
import { fyRange, monthEnd, monthStart, prevMonth, todayISO } from "../lib/format";
import { Btn, DateInput, Field, Kbd } from "./kit";

export type Range = { from: string; to: string };
export const thisMonth = (): Range => ({ from: monthStart(), to: monthEnd() });

// ---------- keyboard zones: Filters → Table(s) → Actions ----------
const FIELD = "input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]):not([tabindex='-1'])";
type Zone = { box: HTMLElement; entry: HTMLElement };
function zones(): Zone[] {
  const page = document.querySelector<HTMLElement>("main.page");
  if (!page) return [];
  const out: Zone[] = [];
  const filters = page.querySelector<HTMLElement>(".filters"), fe = filters?.querySelector<HTMLElement>(FIELD);
  if (filters && fe) out.push({ box: filters, entry: fe });
  page.querySelectorAll<HTMLElement>(".tbl").forEach((t) => { if (!t.closest(".scrim")) out.push({ box: t, entry: t }); });
  const actions = page.querySelector<HTMLElement>(".ph .row"), ae = actions?.querySelector<HTMLElement>("button");
  if (actions && ae) out.push({ box: actions, entry: ae });
  return out;
}
const land = (el: HTMLElement) => { el.focus(); (el as HTMLInputElement).select?.(); };

/** F6 / Ctrl+↓ next zone, Shift+F6 / Ctrl+↑ previous, Esc back to the filters, "/" to the search box, Ctrl+P prints. */
function useReportZones() {
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (document.querySelector(".scrim")) return; // a dialog is open: it owns the keyboard
      const k = e.key, act = document.activeElement as HTMLElement | null;
      const eat = () => { e.preventDefault(); e.stopPropagation(); };
      const go = (d: number) => {
        const z = zones(); if (!z.length) return;
        let i = z.findIndex((x) => x.box.contains(act));
        i = i < 0 ? (d > 0 ? 0 : z.length - 1) : (i + d + z.length) % z.length;
        land(z[i].entry);
      };
      if (k === "F6") { eat(); go(e.shiftKey ? -1 : 1); }
      else if (e.ctrlKey && !e.altKey && !e.shiftKey && (k === "ArrowDown" || k === "ArrowUp")) { eat(); go(k === "ArrowDown" ? 1 : -1); }
      else if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "p") { eat(); window.print(); }
      else if (k === "Escape" && act && (act.closest(".tbl") || act.closest(".ph"))) { const z = zones()[0]; if (z && z.box.matches(".filters")) { eat(); land(z.entry); } }
      else if (k === "/" && !e.ctrlKey && !e.altKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(act?.tagName ?? "")) {
        const el = document.querySelector<HTMLElement>("main.page .filters input:not(.date)") ?? zones()[0]?.entry;
        if (el) { eat(); land(el); }
      }
    };
    window.addEventListener("keydown", f, true);
    return () => window.removeEventListener("keydown", f, true);
  }, []);
}

export function RangeFilter({ value, onChange }: { value: Range; onChange: (r: Range) => void }) {
  const presets: [string, Range][] = [
    ["Today", { from: todayISO(), to: todayISO() }],
    ["This month", thisMonth()],
    ["Last month", { from: monthStart(prevMonth()), to: monthEnd(prevMonth()) }],
    ["This FY", fyRange()],
  ];
  const latest = useRef({ presets, onChange });
  latest.current = { presets, onChange };
  useEffect(() => { // Ctrl+1..4 apply the quick ranges from anywhere on the page
    const f = (e: KeyboardEvent) => {
      const m = /^Digit([1-4])$/.exec(e.code);
      if (!m || !e.ctrlKey || e.altKey || e.shiftKey || document.querySelector(".scrim")) return;
      e.preventDefault(); e.stopPropagation(); latest.current.onChange(latest.current.presets[+m[1] - 1][1]);
    };
    window.addEventListener("keydown", f, true);
    return () => window.removeEventListener("keydown", f, true);
  }, []);
  return (
    <>
      <Field label="From"><DateInput value={value.from} onChange={(from) => onChange({ ...value, from })} /></Field>
      <Field label="To"><DateInput value={value.to} onChange={(to) => onChange({ ...value, to })} /></Field>
      <div className="chips">
        {presets.map(([l, r], i) => (
          <button
            type="button" key={l} className={`chip btn-chip ${r.from === value.from && r.to === value.to ? "on" : ""}`} onClick={() => onChange(r)}
            onKeyDown={(e) => { // ← → move between the chips
              const sib = e.key === "ArrowRight" ? e.currentTarget.nextElementSibling : e.key === "ArrowLeft" ? e.currentTarget.previousElementSibling : null;
              if (sib) { e.preventDefault(); (sib as HTMLElement).focus(); }
            }}
          >{l}<Kbd>Ctrl {i + 1}</Kbd></button>
        ))}
      </div>
    </>
  );
}

export function Stats({ items }: { items: { label: string; value: string; tone?: "pos" | "neg" }[] }) {
  return (
    <div className="stats">
      {items.map((s) => (
        <div key={s.label} className="stat"><span>{s.label}</span><b className={`mono ${s.tone ?? ""}`}>{s.value}</b></div>
      ))}
    </div>
  );
}

export function ReportFrame({ title, sub, filters, stats, onExport, children }: {
  title: string; sub: string; filters: ReactNode; stats: { label: string; value: string; tone?: "pos" | "neg" }[]; onExport: () => void; children: ReactNode;
}) {
  useReportZones();
  return (
    <>
      <header className="ph">
        <div><h1>{title}</h1><p>{sub}</p></div>
        <div className="row no-print">
          <Btn onClick={onExport}>Export CSV <Kbd>Ctrl+E</Kbd></Btn>
          <Btn onClick={() => window.print()}>Print <Kbd>Ctrl+P</Kbd></Btn>
        </div>
      </header>
      <div className="filters no-print">{filters}</div>
      <Stats items={stats} />
      {children}
      <div className="zone-hint no-print">
        <Kbd>F6</Kbd> or <Kbd>Ctrl ↓↑</Kbd> next / previous section (filters → table → buttons) · <Kbd>Esc</Kbd> back to filters · <Kbd>/</Kbd> search · <Kbd>Ctrl 1–4</Kbd> quick ranges · <Kbd>Ctrl E</Kbd> export · <Kbd>Ctrl P</Kbd> print
      </div>
    </>
  );
}
