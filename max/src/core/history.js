/* Unlimited undo and redo, one history per document. */
import { emit } from "./bus.js";

export class History {
  constructor(doc) { this.doc = doc; this.past = []; this.future = []; }
  /** Does something that can be undone. Both functions should change doc.saved and call doc.changed(). */
  do(label, redo, undo) { redo(); this.past.push({ label, redo, undo }); this.future = []; emit("history-change", { doc: this.doc }); }
  undo() { return this.move(this.past, this.future, "undo"); }
  redo() { return this.move(this.future, this.past, "redo"); }
  move(from, to, what) {
    const step = from.pop();
    if (!step) return null;
    step[what]();
    to.push(step);
    emit("history-change", { doc: this.doc });
    return step.label;
  }
  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }
}
