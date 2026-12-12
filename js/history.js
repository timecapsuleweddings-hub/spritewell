// Undo stack of plain entries. The editor decides what before/after mean.

export function createHistory(limit = 40) {
  const past = [];
  const future = [];

  return {
    get canUndo() {
      return past.length > 0;
    },
    get canRedo() {
      return future.length > 0;
    },
    push(entry) {
      past.push(entry);
      if (past.length > limit) past.shift();
      future.length = 0;
    },
    undo() {
      if (!past.length) return null;
      const entry = past.pop();
      future.push(entry);
      return { entry, dir: "before" };
    },
    redo() {
      if (!future.length) return null;
      const entry = future.pop();
      past.push(entry);
      return { entry, dir: "after" };
    },
    clear() {
      past.length = 0;
      future.length = 0;
    },
  };
}
