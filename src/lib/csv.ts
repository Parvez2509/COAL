import { isTauri } from "./db";

const cell = (v: unknown) => {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Returns true if a file was written / downloaded. */
export async function exportCsv(name: string, headers: string[], rows: (string | number)[][]): Promise<boolean> {
  const text = "\ufeff" + [headers, ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
  if (isTauri()) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const { writeTextFile } = await import("@tauri-apps/plugin-fs");
    const path = await save({ defaultPath: name, filters: [{ name: "CSV", extensions: ["csv"] }] });
    if (!path) return false;
    await writeTextFile(path, text);
    return true;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
  return true;
}
