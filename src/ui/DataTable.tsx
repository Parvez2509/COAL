import { forwardRef, ReactNode, useEffect, useImperativeHandle, useRef, useState } from "react";

export type Col<T> = {
  key: string; label: string; align?: "right" | "left"; mono?: boolean; width?: string;
  render?: (r: T) => ReactNode; foot?: ReactNode; muted?: boolean;
};
export type TableHandle = { focus: () => void };

/** Arrow keys move, Enter opens, Delete removes, Esc hands focus back. */
function Inner<T extends { id?: string }>(
  { rows, cols, onOpen, onDelete, onEscape, empty = "Nothing here yet", footer, rowClass, maxH, onKey }: {
    onKey?: (key: string, r: T) => void;
    rows: T[]; cols: Col<T>[]; onOpen?: (r: T) => void; onDelete?: (r: T) => void; onEscape?: () => void;
    empty?: string; footer?: boolean; rowClass?: (r: T) => string; maxH?: string;
  },
  ref: React.Ref<TableHandle>,
) {
  const [sel, setSel] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);
  useImperativeHandle(ref, () => ({ focus: () => wrap.current?.focus() }));
  useEffect(() => { setSel((s) => Math.min(s, Math.max(0, rows.length - 1))); }, [rows.length]);
  useEffect(() => { wrap.current?.querySelector("tr.sel")?.scrollIntoView({ block: "nearest" }); }, [sel]);
  const cur = rows[sel];
  return (
    <div
      className="tbl" tabIndex={0} ref={wrap} style={maxH ? { maxHeight: maxH } : undefined}
      onKeyDown={(e) => {
        if (onKey && cur && !e.ctrlKey && !e.altKey && /^[af]$/i.test(e.key)) { e.preventDefault(); onKey(e.key.toLowerCase(), cur); }
        else if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(s + 1, rows.length - 1)); }
        else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
        else if (e.key === "Home") { e.preventDefault(); setSel(0); }
        else if (e.key === "End") { e.preventDefault(); setSel(rows.length - 1); }
        else if (e.key === "Enter" && cur && onOpen) { e.preventDefault(); onOpen(cur); }
        else if ((e.key === "Delete" || e.key === "Backspace") && cur && onDelete) { e.preventDefault(); onDelete(cur); }
        else if (e.key === "Escape" && onEscape) { e.preventDefault(); e.stopPropagation(); onEscape(); }
      }}
    >
      <table>
        <thead>
          <tr>{cols.map((c) => <th key={c.key} className={c.align === "right" ? "r" : ""} style={c.width ? { width: c.width } : undefined}>{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.id ?? i} className={`${i === sel ? "sel" : ""} ${rowClass?.(r) ?? ""}`} onClick={() => { setSel(i); wrap.current?.focus(); }} onDoubleClick={() => onOpen?.(r)}>
              {cols.map((c) => (
                <td key={c.key} className={`${c.align === "right" ? "r" : ""} ${c.mono ? "mono" : ""} ${c.muted ? "muted" : ""}`}>
                  {c.render ? c.render(r) : String((r as any)[c.key] ?? "")}
                </td>
              ))}
            </tr>
          ))}
          {!rows.length && <tr className="empty"><td colSpan={cols.length}>{empty}</td></tr>}
        </tbody>
        {footer && rows.length > 0 && (
          <tfoot>
            <tr>{cols.map((c) => <td key={c.key} className={`${c.align === "right" ? "r" : ""} mono`}>{c.foot}</td>)}</tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
export const DataTable = forwardRef(Inner) as <T extends { id?: string }>(p: Parameters<typeof Inner<T>>[0] & { ref?: React.Ref<TableHandle> }) => ReturnType<typeof Inner<T>>;
