// Undo / redo for the circuit (frontend/web/circuit-history.mjs): the history of
// diagram.json texts, and the few words the status line uses for each change.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CircuitHistory, HISTORY_LIMIT, describeChange } from '../frontend/web/circuit-history.mjs';

const blinkText = readFileSync(fileURLToPath(new URL('../backend/projects/blink/diagram.json', import.meta.url)), 'utf8');
const blink = () => JSON.parse(blinkText);
const text = (d) => JSON.stringify(d);

test('undo goes back one change at a time, redo forward again, a new change drops the redo steps', () => {
  const h = new CircuitHistory('A');
  assert.equal(h.canUndo, false);
  assert.equal(h.undo(), null);
  assert.equal(h.record('A'), false, 'no change, no step');
  h.record('B');
  h.record('C');
  assert.deepEqual(h.undo(), { text: 'B', before: 'B', after: 'C' });
  assert.deepEqual(h.undo(), { text: 'A', before: 'A', after: 'B' });
  assert.equal(h.undo(), null);
  assert.deepEqual(h.redo(), { text: 'B', before: 'A', after: 'B' });
  assert.equal(h.canRedo, true);
  h.record('D');
  assert.equal(h.canRedo, false, 'a new change after undo drops what could be redone');
  assert.equal(h.redo(), null);
  assert.equal(h.undo().text, 'B');
  assert.equal(h.undo().text, 'A');
});

test('one action written twice is one step (amend); typed edits in a row are one step', () => {
  const h = new CircuitHistory('A');
  h.record('B');                       // a part added...
  h.record('B2', { amend: true });     // ...and moved to a free spot
  assert.equal(h.undo().text, 'A');
  assert.equal(h.canUndo, false);

  const t = new CircuitHistory('A');
  t.record('B');                       // a canvas change
  t.record('C', { typed: true });      // typing in diagram.json...
  t.record('D', { typed: true });      // ...more typing: the same step
  assert.equal(t.undo().text, 'B');
  assert.equal(t.redo().text, 'D');
  t.record('E', { typed: true });      // typing after an undo/redo is a new step
  assert.equal(t.undo().text, 'D');
  t.record('F');
  t.record('G', { typed: true });      // typing after a canvas change is a new step
  assert.equal(t.undo().text, 'F');
});

test(`the history keeps the last ${HISTORY_LIMIT} steps; reset clears it`, () => {
  const h = new CircuitHistory('0');
  for (let i = 1; i <= HISTORY_LIMIT + 20; i++) h.record(String(i));
  let steps = 0;
  let last;
  while ((last = h.undo())) { steps++; if (steps > 1000) break; }
  assert.equal(steps, HISTORY_LIMIT);
  assert.equal(h.current, '20');
  h.reset('X');
  assert.equal(h.canUndo || h.canRedo, false);
  assert.equal(h.current, 'X');
});

test('describeChange names what a step did, in a few words', () => {
  const d = blink();
  // a part and a wire added in one step (as when typed into diagram.json)
  const added = blink();
  added.parts.push({ type: 'wokwi-resistor', id: 'r1', top: 0, left: 0, attrs: { value: '220' } });
  added.connections.push(['r1:1', 'uno:GND.1', 'green', []]);
  assert.equal(describeChange(text(d), text(added)), 'added r1 and the wire r1:1 → uno:GND.1');

  // a part deleted with its wires
  const deleted = blink();
  deleted.parts = deleted.parts.filter((p) => p.id !== 'led1');
  deleted.connections = [];
  assert.equal(describeChange(text(d), text(deleted)), 'deleted led1 and 2 wires');

  // moved, rotated, a property, a wire colour
  const moved = blink();
  moved.parts[1].left += 40;
  assert.equal(describeChange(text(d), text(moved)), 'moved led1');
  const rotated = blink();
  rotated.parts[1].rotate = 90;
  assert.equal(describeChange(text(d), text(rotated)), 'rotated led1');
  const colour = blink();
  colour.parts[1].attrs.color = 'blue';
  assert.equal(describeChange(text(d), text(colour)), 'changed led1');
  const wire = blink();
  wire.connections[0][2] = 'red';
  assert.equal(describeChange(text(d), text(wire)), 'changed a wire colour');

  // the board swapped from ＋ (wires to pins the new board lacks are removed)
  const nano = blink();
  nano.parts[0].type = 'wokwi-arduino-nano';
  nano.connections.pop();
  assert.equal(describeChange(text(d), text(nano)), 'changed the board to Arduino Nano and deleted the wire led1:C → uno:GND.1');

  // many changes at once (typed), many parts, broken JSON, nothing that matters
  const many = blink();
  many.parts[1].left += 5;
  many.parts[1].rotate = 180;
  many.connections[0][2] = 'red';
  assert.equal(describeChange(text(d), text(many)), 'moved led1, rotated led1 and more');
  const crowd = blink();
  for (let i = 1; i <= 4; i++) crowd.parts.push({ type: 'wokwi-led', id: `led${i + 1}`, top: 0, left: 0, attrs: {} });
  assert.equal(describeChange(text(d), text(crowd)), 'added 4 parts');
  assert.equal(describeChange(text(d), '{ "parts": ['), 'an edit to diagram.json');
  assert.equal(describeChange(blinkText, text(d)), 'an edit to diagram.json', 'only the layout of the text changed');
});
