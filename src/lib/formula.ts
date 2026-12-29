// Safe formula reader (no eval): numbers, weight, freight, + - * / ( ), min(), max().
export const LEGACY = { rate: "weight * freight", lump: "freight" } as const;

export function evalFormula(src: string, vars: { weight: number; freight: number }): number {
  const text = src.toLowerCase().replace(/×/g, "*").replace(/÷/g, "/");
  const tok = text.match(/\d+\.?\d*|\.\d+|[a-z]+|\S/g) ?? [];
  let i = 0;
  const fail = (): never => { throw new Error("Formula not understood. Use weight, freight, numbers, + - * / ( ), min(), max()"); };
  const need = (t: string) => { if (tok[i++] !== t) fail(); };
  const atom = (): number => {
    const t = tok[i++] ?? fail();
    if (t === "-") return -atom();
    if (t === "+") return atom();
    if (t === "(") { const v = sum(); need(")"); return v; }
    if (t === "weight" || t === "freight") return vars[t];
    if (t === "min" || t === "max") {
      need("(");
      const a = [sum()];
      while (tok[i] === ",") { i++; a.push(sum()); }
      need(")");
      return Math[t](...a);
    }
    return /^[\d.]/.test(t) ? Number(t) : fail();
  };
  const product = (): number => {
    let v = atom();
    while (tok[i] === "*" || tok[i] === "/") { const op = tok[i++]; const b = atom(); v = op === "*" ? v * b : b ? v / b : 0; }
    return v;
  };
  const sum = (): number => {
    let v = product();
    while (tok[i] === "+" || tok[i] === "-") v = tok[i++] === "+" ? v + product() : v - product();
    return v;
  };
  const v = sum();
  if (i < tok.length || !isFinite(v)) fail();
  return v;
}
