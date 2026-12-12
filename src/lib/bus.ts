// Tiny event bus so repo.ts can announce writes without importing the sync layer.
const subs = new Set<() => void>();
export const onWrite = (f: () => void) => { subs.add(f); return () => subs.delete(f); };
export const emitWrite = () => subs.forEach((f) => f());
