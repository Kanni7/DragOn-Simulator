// Undo and redo for the circuit. The history holds diagram.json texts: undo
// goes back to the text before the last change, redo forward again. Canvas
// changes (add, move, wire, rotate, delete, properties, board swap) are one
// step each; edits typed into diagram.json in a row count as one step.

import { CATALOG } from './catalog.mjs';

export const HISTORY_LIMIT = 100;

export class CircuitHistory {
  constructor(text = '', limit = HISTORY_LIMIT) {
    this.limit = limit;
    this.reset(text);
  }

  // A new project (or its files reset): no history, `text` is the circuit now.
  reset(text) {
    this.past = [];
    this.future = [];
    this.current = text;
    this.typing = false;
  }

  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }

  // The circuit changed from `this.current` to `text`. `amend` folds it into the
  // last step (one action that writes the circuit twice); `typed` edits in a row
  // are folded together too. Returns false if nothing changed.
  record(text, { typed = false, amend = false } = {}) {
    if (text === this.current) return false;
    const fold = (amend && this.past.length > 0) || (typed && this.typing);
    if (!fold) {
      this.past.push(this.current);
      if (this.past.length > this.limit) this.past.shift();
    }
    this.future = [];
    this.current = text;
    this.typing = typed;
    return true;
  }

  // Returns { text, before, after }: the text to show, and the change being undone
  // (before → after), or null when there is nothing to undo.
  undo() {
    if (!this.past.length) return null;
    const after = this.current;
    this.future.push(after);
    this.current = this.past.pop();
    this.typing = false;
    return { text: this.current, before: this.current, after };
  }

  redo() {
    if (!this.future.length) return null;
    const before = this.current;
    this.past.push(before);
    this.current = this.future.pop();
    this.typing = false;
    return { text: this.current, before, after: this.current };
  }
}

// ---- what a change did, in a few words ("added led1 and the wire led1:A → r1:2")

function parse(text) {
  try {
    const d = JSON.parse(text);
    return d && typeof d === 'object' && !Array.isArray(d) ? d : null;
  } catch {
    return null;
  }
}

const list = (items) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const partNames = (ids) => (ids.length <= 3 ? ids : [`${ids.length} parts`]);
const wirePhrase = (wires) => (wires.length === 1 ? [`the wire ${wires[0][0]} → ${wires[0][1]}`] : wires.length ? [`${wires.length} wires`] : []);

export function describeChange(beforeText, afterText) {
  const before = parse(beforeText);
  const after = parse(afterText);
  if (!before || !after) return 'an edit to diagram.json';

  const parts = (d) => new Map((Array.isArray(d.parts) ? d.parts : []).filter((p) => p && typeof p.id === 'string').map((p) => [p.id, p]));
  const p0 = parts(before);
  const p1 = parts(after);
  const added = [...p1.keys()].filter((id) => !p0.has(id));
  const removed = [...p0.keys()].filter((id) => !p1.has(id));
  const kept = [...p1.keys()].filter((id) => p0.has(id));
  const moved = kept.filter((id) => p0.get(id).left !== p1.get(id).left || p0.get(id).top !== p1.get(id).top);
  const rotated = kept.filter((id) => (Number(p0.get(id).rotate) || 0) !== (Number(p1.get(id).rotate) || 0));
  const swapped = kept.filter((id) => p0.get(id).type !== p1.get(id).type);
  const changed = kept.filter((id) => !swapped.includes(id) && JSON.stringify(p0.get(id).attrs ?? {}) !== JSON.stringify(p1.get(id).attrs ?? {}));

  const wires = (d) => (Array.isArray(d.connections) ? d.connections : []).filter((c) => Array.isArray(c) && c.length >= 2);
  const key = (c) => `${c[0]}\n${c[1]}`;
  const w0 = new Map(wires(before).map((c) => [key(c), c]));
  const w1 = new Map(wires(after).map((c) => [key(c), c]));
  const wiresAdded = [...w1.values()].filter((c) => !w0.has(key(c)));
  const wiresRemoved = [...w0.values()].filter((c) => !w1.has(key(c)));
  const recoloured = [...w1.values()].filter((c) => w0.has(key(c)) && w0.get(key(c))[2] !== c[2]);

  const bits = [];
  if (swapped.length) {
    const type = p1.get(swapped[0]).type;
    bits.push(`changed the board to ${CATALOG.find((c) => c.type === type)?.label ?? type}`);
  }
  const adds = [...partNames(added), ...wirePhrase(wiresAdded)];
  if (adds.length) bits.push(`added ${list(adds)}`);
  const removes = [...partNames(removed), ...wirePhrase(wiresRemoved)];
  if (removes.length) bits.push(`deleted ${list(removes)}`);
  if (moved.length) bits.push(`moved ${list(partNames(moved))}`);
  if (rotated.length) bits.push(`rotated ${list(partNames(rotated))}`);
  if (changed.length) bits.push(`changed ${list(partNames(changed))}`);
  if (recoloured.length) bits.push(recoloured.length === 1 ? 'changed a wire colour' : `changed ${recoloured.length} wire colours`);
  if (!bits.length) return 'an edit to diagram.json';
  return bits.length <= 2 ? bits.join(' and ') : `${bits.slice(0, 2).join(', ')} and more`;
}
