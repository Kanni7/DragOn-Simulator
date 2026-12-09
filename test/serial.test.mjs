// Serial monitor input: text typed in the UI reaches the sketch through the
// USART receiver, one byte per character time, in order and without loss.

import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProject, start, runUntil } from './helpers.mjs';

const ECHO = `
void setup() {
  Serial.begin(9600);
  Serial.println("ready");
}

void loop() {
  if (Serial.available()) {
    String line = Serial.readStringUntil('\\n');
    Serial.print("got [");
    Serial.print(line);
    Serial.println("]");
  }
}
`;

test('serial input reaches the sketch', async (t) => {
  const build = await buildProject(t, 'blink', () => ({ 'blink.ino': ECHO }));
  const { sim, events } = start(build);

  // Typed before Serial.begin(): held back until the receiver is enabled.
  sim.serialWrite('early\n');
  runUntil(sim, () => events.serial.includes('got [early]'), 1500, 'early line echoed');
  assert.ok(events.serial.startsWith('ready\r\n'), JSON.stringify(events.serial));

  // A line longer than the 64-byte receive buffer, sent in one go.
  const long = 'The quick brown fox jumps over the lazy dog 0123456789 ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  sim.serialWrite(`${long}\nsecond\n`);
  runUntil(sim, () => events.serial.includes('got [second]\r\n'), 3000, 'both lines echoed');
  assert.ok(events.serial.includes(`got [${long}]\r\ngot [second]\r\n`), JSON.stringify(events.serial));

  // 9600 baud, 10 bits per character: about 1.04 ms per byte.
  const before = sim.timeMs;
  sim.serialWrite('x'.repeat(20));
  sim.serialWrite('\n');
  runUntil(sim, () => events.serial.includes(`got [${'x'.repeat(20)}]`), 1500, '20 characters echoed');
  const ms = sim.timeMs - before;
  assert.ok(ms >= 21 && ms < 80, `21 characters took ${ms.toFixed(1)} ms`);
  sim.stop();
});
