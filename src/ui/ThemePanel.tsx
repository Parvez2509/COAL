import { useEffect, useState } from "react";
import {
  CUSTOM, PALETTES, Panel, Mode, applyToBoth, clearText, normHex, resetTheme, setCustom, setFocusColor, setFocusWidth, setInputBorder, setInputWidth,
  setMain, setMode, setSide, textOverride, toHexColor, tokens, resolved, useTheme,
} from "../lib/theme";
import { Btn, Field, Kbd, Modal, Segmented } from "./kit";

/** Colour swatch (native picker) + hex box. Valid hex applies instantly; invalid text is flagged and reverts on blur. */
function Hex({ value, onChange, label }: { value: string; onChange: (hex: string) => void; label: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const bad = draft !== null && !normHex(draft);
  return (
    <div className="hex">
      <input type="color" aria-label={`${label} picker`} value={value} onChange={(e) => onChange(e.target.value)} />
      <input
        className={`inp mono ${bad ? "bad" : ""}`} aria-label={`${label} hex code`} placeholder="#RRGGBB" maxLength={7} spellCheck={false} autoComplete="off"
        value={draft ?? value.toUpperCase()}
        onChange={(e) => { setDraft(e.target.value); const h = normHex(e.target.value); if (h) onChange(h); }}
        onFocus={(e) => e.target.select()} onBlur={() => setDraft(null)}
      />
    </div>
  );
}

function Section({ title, hint, panel }: { title: string; hint: string; panel: Panel }) {
  const t = useTheme();
  const value = t[panel], mode = t.mode, onChange = panel === "main" ? setMain : setSide;
  const eff = resolved(panel, t), ov = textOverride(panel, t);
  const both = () => applyToBoth(panel);
  const name = value === CUSTOM ? "Custom" : PALETTES.find((p) => p.id === value)?.name;
  return (
    <section className="tp-sec">
      <div className="tp-h">
        <div><b>{title}</b><span>{hint}</span></div>
        <Btn onClick={both} title={`Use ${name} for the main screen and the side panel`}>Apply to both <Kbd>B</Kbd></Btn>
      </div>
      <div
        className="pal-grid" role="radiogroup" aria-label={title} tabIndex={0}
        onKeyDown={(e) => {
          const i = Math.max(0, PALETTES.findIndex((p) => p.id === value));
          const go = (n: number) => { e.preventDefault(); onChange(PALETTES[(n + PALETTES.length) % PALETTES.length].id); };
          if (e.key === "ArrowRight") go(i + 1); else if (e.key === "ArrowLeft") go(i - 1);
          else if (e.key === "ArrowDown") go(Math.min(i + 4, PALETTES.length - 1)); else if (e.key === "ArrowUp") go(Math.max(i - 4, 0));
          else if (e.key.toLowerCase() === "b") { e.preventDefault(); both(); }
        }}
      >
        {PALETTES.map((p) => {
          const k = tokens(p.id, mode);
          return (
            <div key={p.id} role="radio" aria-checked={p.id === value} className={`pal-tile ${p.id === value ? "on" : ""}`} onClick={() => onChange(p.id)}>
              <span className="pal-prev" style={{ background: k.bg, borderColor: k.line }}>
                <i style={{ background: k.surface, borderColor: k.line }} />
                <i style={{ background: k.accent, width: 14 }} />
                <i style={{ background: k["accent-soft"], width: 22 }} />
              </span>
              <span className="pal-name">{p.name}</span>
            </div>
          );
        })}
      </div>

      <div className={`tp-sub ${value === CUSTOM ? "on" : ""}`}>
        <div className="tp-sub-h"><b>Custom colours</b><span>{value === CUSTOM ? "in use · " : ""}pick a background and accent; the rest is generated · {mode} mode</span></div>
        <div className="tp-hex">
          <Field label="Background"><Hex label={`${title} background`} value={toHexColor(eff.bg)} onChange={(bg) => setCustom(panel, { bg })} /></Field>
          <Field label="Accent"><Hex label={`${title} accent`} value={toHexColor(eff.accent)} onChange={(accent) => setCustom(panel, { accent })} /></Field>
        </div>
      </div>

      <div className="tp-sub">
        <div className="tp-sub-h"><b>Font colour</b><span>overrides the palette's text · {mode} mode</span></div>
        <div className="tp-hex">
          <Field label="Primary text" hint={ov.ink ? "custom" : "auto"}>
            <div className="hex-row">
              <Hex label={`${title} primary text`} value={toHexColor(eff.ink)} onChange={(ink) => setCustom(panel, { ink })} />
              {ov.ink && <Btn className="sm" onClick={() => clearText(panel, "ink")}>Auto</Btn>}
            </div>
          </Field>
          <Field label="Secondary text" hint={ov.ink2 ? "custom" : "auto"}>
            <div className="hex-row">
              <Hex label={`${title} secondary text`} value={toHexColor(eff["ink-2"])} onChange={(ink2) => setCustom(panel, { ink2 })} />
              {ov.ink2 && <Btn className="sm" onClick={() => clearText(panel, "ink2")}>Auto</Btn>}
            </div>
          </Field>
        </div>
      </div>
    </section>
  );
}

function InputBorder() {
  const t = useTheme();
  const custom = t.cfg[t.mode].inp;
  const shown = custom ?? toHexColor(resolved("main", t)["line-2"]);
  return (
    <section className="tp-sec">
      <div className="tp-h"><div><b>Input fields</b><span>border colour and thickness · colour is saved per {t.mode} mode</span></div></div>
      <div className="tp-hex">
        <Field label="Border colour" hint={custom ? "custom" : "auto"}>
          <div className="hex-row">
            <Hex label="Input border" value={shown} onChange={(c) => setInputBorder(c)} />
            {custom && <Btn className="sm" onClick={() => setInputBorder(undefined)}>Auto</Btn>}
          </div>
        </Field>
        <Field label="Border thickness">
          <Segmented<string> nav={false} value={String(t.inpW)} onChange={(v) => setInputWidth(+v)} options={[1, 2, 3, 4].map((n) => ({ id: String(n), label: `${n} px` }))} />
        </Field>
      </div>
      <div className="tp-sample"><input className="inp" readOnly value="Sample input — hover and focus it to preview" aria-label="Input preview" /></div>
    </section>
  );
}

function FocusBox() {
  const t = useTheme();
  const custom = t.cfg[t.mode].focus;
  const shown = custom ?? toHexColor(resolved("main", t).accent);
  return (
    <section className="tp-sec">
      <div className="tp-h"><div><b>Keyboard focus box</b><span>the highlight around the active field · colour is saved per {t.mode} mode</span></div></div>
      <div className="tp-hex">
        <Field label="Focus colour" hint={custom ? "custom" : "auto (accent)"}>
          <div className="hex-row">
            <Hex label="Focus box" value={shown} onChange={(c) => setFocusColor(c)} />
            {custom && <Btn className="sm" onClick={() => setFocusColor(undefined)}>Auto</Btn>}
          </div>
        </Field>
        <Field label="Focus thickness">
          <Segmented<string> nav={false} value={String(t.focusW)} onChange={(v) => setFocusWidth(+v)} options={[1, 2, 3, 4, 5, 6].map((n) => ({ id: String(n), label: `${n} px` }))} />
        </Field>
      </div>
      <div className="tp-sample"><input className="inp" readOnly value="Click or Tab into this box to preview the focus look" aria-label="Focus preview" /></div>
    </section>
  );
}

export default function ThemePanel({ onClose }: { onClose: () => void }) {
  const t = useTheme();
  useEffect(() => { document.querySelector<HTMLElement>(".theme-panel .seg")?.focus(); }, []);
  return (
    <Modal title="Theme" onClose={onClose} width={660}>
      <div className="theme-panel">
        <section className="tp-sec tp-mode">
          <div className="tp-h"><div><b>Mode</b><span>Light or dark</span></div></div>
          <Segmented<Mode> nav={false} value={t.mode} onChange={setMode} options={[{ id: "light", label: "Light", key: "l" }, { id: "dark", label: "Dark", key: "d" }]} />
        </section>
        <Section panel="main" title="Main screen" hint="forms, tables and reports" />
        <Section panel="side" title="Side panel" hint="navigation and status" />
        <InputBorder />
        <FocusBox />
      </div>
      <div className="modal-f">
        <span className="hint" style={{ marginRight: "auto" }}>Tab between groups · ←→↑↓ choose · type a hex like #1a73e8 · changes apply instantly</span>
        <Btn onClick={resetTheme}>Reset colours</Btn>
        <Btn variant="primary" onClick={onClose}>Done <Kbd>Esc</Kbd></Btn>
      </div>
    </Modal>
  );
}
