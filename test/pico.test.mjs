// Raspberry Pi Pico: the official MicroPython firmware on rp2040js, with the
// student's program sent over USB serial and the circuit driven by the RP2040's pins.

import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Simulation, resetSimulation } from '../frontend/src/sim/simulation.mjs';
import { BOARDS, boardPinNames } from '../frontend/src/sim/boards.mjs';
import { checkWiring } from '../frontend/src/sim/wiring.mjs';
import { loadUF2 } from '../frontend/src/sim/pico.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const dir = join(root, 'frontend', 'web', 'firmware', 'pico');
let bootrom;
let firmware;

before(async () => {
  bootrom = await readFile(join(dir, 'rp2040-bootrom-b1.bin'));
  firmware = await readFile(join(dir, 'micropython-rpi-pico-v1.29.0.uf2'));
});

// Pico, LED on GP15 through 220 Ω, button from GP14 to GND, potentiometer on GP26 (ADC0).
const circuit = () => ({
  version: 1,
  parts: [
    { type: 'wokwi-pi-pico', id: 'pico', top: 0, left: 0, attrs: {} },
    { type: 'wokwi-led', id: 'led1', top: 0, left: 150, attrs: { color: 'red' } },
    { type: 'wokwi-resistor', id: 'r1', top: 0, left: 120, attrs: { value: '220' } },
    { type: 'wokwi-pushbutton', id: 'btn1', top: 100, left: 150, attrs: {} },
    { type: 'wokwi-potentiometer', id: 'pot1', top: 200, left: 150, attrs: {} },
  ],
  connections: [
    ['pico:GP15', 'r1:1', 'green', []], ['r1:2', 'led1:A', 'green', []], ['led1:C', 'pico:GND.4', 'black', []],
    ['pico:GP14', 'btn1:1.l', 'blue', []], ['btn1:2.l', 'pico:GND.5', 'black', []],
    ['pot1:VCC', 'pico:3V3', 'red', []], ['pot1:GND', 'pico:GND.6', 'black', []], ['pot1:SIG', 'pico:GP26', 'orange', []],
  ],
});

function start(program, diagram = circuit()) {
  const out = { serial: '', leds: [] };
  const sim = new Simulation({
    diagram,
    pico: { bootrom, firmware, program },
    onSerial: (text) => { out.serial += text; },
    onLedChange: (id, on, time) => out.leds.push({ id, on, time: Math.round(time) }),
  });
  return { sim, out };
}

// Run until `done()` (checked every 10 ms of simulated time), at most `maxMs`.
function runUntil(sim, done, maxMs = 5000) {
  for (let t = 0; t < maxMs && !done(); t += 10) sim.runFor(10);
  return done();
}

test('the Pico board: its pins and the firmware files', () => {
  const def = BOARDS['wokwi-pi-pico'];
  const names = boardPinNames(def);
  for (const n of ['GP0', 'GP15', 'GP22', 'GP26', 'GP28', 'GND.1', 'GND.7', 'AGND', '3V3', 'VBUS', 'VSYS', 'RUN']) assert.ok(names.includes(n), n);
  assert.ok(!names.includes('GP23') && !names.includes('GP29'), 'GP23/24/29 are used on the board, not on the header');
  assert.equal(def.pins.GP26.adc, 0);
  assert.equal(def.builtinLedPin, 'GP25');
  assert.equal(bootrom.length, 16384);
  assert.equal(bootrom[0x13], 2, 'boot ROM revision B1');
  assert.ok(loadUF2(firmware, new Uint8Array(2 * 1024 * 1024)) > 1000);
  assert.throws(() => loadUF2(new Uint8Array(1024), new Uint8Array(16)), /Not a \.uf2/);
});

test('main.py runs on MicroPython: output, the on-board LED and an LED on GP15', () => {
  const { sim, out } = start([
    'from machine import Pin',
    'import time',
    'led = Pin(25, Pin.OUT)',
    'ext = Pin(15, Pin.OUT)',
    'print("Hello from the Pico")',
    'for i in range(4):',
    '    led.toggle()',
    '    ext.toggle()',
    '    time.sleep_ms(250)',
    'print("done", 6 * 7)',
  ].join('\n'));
  assert.ok(runUntil(sim, () => out.serial.includes('>>> ')), out.serial);
  // Only the program's output, then MicroPython's banner and prompt (as a real Pico prints after main.py).
  assert.match(out.serial, /^Hello from the Pico\r\ndone 42\r\n/);
  assert.match(out.serial, /MicroPython v1\.29\.0 on 2026-08-24; Raspberry Pi Pico with RP2040\r\nType "help\(\)" for more information\.\r\n>>> $/);
  assert.doesNotMatch(out.serial, /raw REPL|OK/);
  // GP15's LED went on and off every 250 ms.
  const changes = out.leds.filter((e) => e.id === 'led1');
  assert.deepEqual(changes.map((e) => e.on), [true, false, true, false]);
  const gaps = changes.slice(1).map((e, i) => e.time - changes[i].time);
  for (const gap of gaps) assert.ok(Math.abs(gap - 250) <= 2, `gap ${gap} ms`);
  assert.equal(sim.pinLevel('GP15'), 'low');
});

test('the on-board LED shows on the board part', () => {
  const { sim, out } = start('from machine import Pin\nPin(25, Pin.OUT).value(1)\nprint("on")');
  assert.ok(runUntil(sim, () => out.serial.includes('>>> ')));
  assert.equal(sim.partStates(40).pico.led13, true);
});

test('a button with the internal pull-up, and the potentiometer on ADC0', () => {
  const { sim, out } = start([
    'from machine import Pin, ADC',
    'import time',
    'b = Pin(14, Pin.IN, Pin.PULL_UP)',
    'pot = ADC(26)',
    'print("button", b.value())',
    'while b.value() == 1:',
    '    time.sleep_ms(5)',
    'print("pressed", b.value())',
    'print("adc", pot.read_u16())',
  ].join('\n'));
  sim.input('pot1', { type: 'value', value: 512 });
  assert.ok(runUntil(sim, () => out.serial.includes('button 1')), out.serial);
  sim.runFor(50);
  assert.ok(!out.serial.includes('pressed'));
  sim.input('btn1', { type: 'press' });
  assert.ok(runUntil(sim, () => out.serial.includes('>>> ')), out.serial);
  assert.match(out.serial, /pressed 0/);
  const value = Number(/adc (\d+)/.exec(out.serial)[1]);
  assert.ok(Math.abs(value - 32768) < 400, `ADC read ${value}`);   // half of 3.3 V
});

test('an error shows MicroPython\'s traceback, then the prompt', () => {
  const { sim, out } = start('print("before")\nprint(1 / 0)\nprint("after")');
  assert.ok(runUntil(sim, () => out.serial.includes('>>> ')));
  assert.match(out.serial, /^before\r\nTraceback \(most recent call last\):\r\n {2}File "<stdin>", line 2, in <module>\r\nZeroDivisionError: divide by zero\r\n/);
  assert.ok(!out.serial.includes('after'));
});

test('the REPL: typed lines run after the program, Ctrl-C stops a running loop', () => {
  const { sim, out } = start('import time\nn = 0\nwhile True:\n    n += 1\n    time.sleep_ms(10)');
  sim.runFor(300);
  assert.equal(out.serial, '');
  sim.serialWrite('\x03');
  assert.ok(runUntil(sim, () => out.serial.includes('>>> ')), out.serial);
  assert.match(out.serial, /KeyboardInterrupt/);
  out.serial = '';
  sim.serialWrite('print(n > 10, 6 * 7)\n');
  assert.ok(runUntil(sim, () => /42\r\n>>> $/.test(out.serial)), JSON.stringify(out.serial));
  assert.match(out.serial, /True 42/);
});

test('an empty main.py goes straight to the prompt; Reset runs the program again', () => {
  const empty = start('  \n');
  assert.ok(runUntil(empty.sim, () => empty.out.serial.includes('>>> ')));

  const { sim, out } = start('print("run")');
  assert.ok(runUntil(sim, () => out.serial.includes('>>> ')));
  out.serial = '';
  const again = resetSimulation(sim);
  assert.ok(runUntil(again, () => out.serial.includes('>>> ')));
  assert.match(out.serial, /^run\r\n/);
});

test('real time: a second of sleep takes a second of simulated time', () => {
  const { sim, out } = start('import time\nt = time.ticks_ms()\ntime.sleep(1)\nprint("slept", time.ticks_diff(time.ticks_ms(), t))');
  const wall = performance.now();
  assert.ok(runUntil(sim, () => out.serial.includes('>>> ')));
  const slept = Number(/slept (\d+)/.exec(out.serial)[1]);
  assert.ok(slept >= 1000 && slept <= 1002, `slept ${slept} ms`);
  assert.ok(sim.timeMs >= 1000);
  // Sleeping costs almost nothing: the emulator skips to the next timer event.
  assert.ok(performance.now() - wall < 5000);
});

test('wiring checks know the Pico\'s 3.3 V and ground pins', () => {
  const issues = checkWiring(circuit());
  assert.ok(!issues.some((i) => i.level === 'error'), JSON.stringify(issues));
  const short = circuit();
  short.connections.push(['pico:3V3', 'pico:GND.1', 'red', []]);
  assert.ok(checkWiring(short).some((i) => i.level === 'error' && /Short circuit/.test(i.text)));
});

test('the example project "Pico: blink and button": LEDs take turns, presses are counted', async () => {
  const { loadProject } = await import('../backend/server/projects.mjs');
  const project = await loadProject('pico-blink-button');
  assert.equal(project.meta.main, 'main.py');
  assert.equal(project.meta.board, 'pico');
  const diagram = JSON.parse(project.diagram);
  assert.deepEqual(checkWiring(diagram), []);
  const { sim, out } = start(project.files['main.py'], diagram);
  assert.ok(runUntil(sim, () => out.serial.includes('Hello from MicroPython on the Pico!')), out.serial);
  const seen = new Set();
  for (let i = 0; i < 12; i++) {
    sim.runFor(100);
    const s = sim.partStates(40);
    seen.add(`${s.pico.led13 ? 'P' : '-'}${s.led1.on ? 'R' : '-'}`);
  }
  assert.deepEqual([...seen].sort(), ['-R', 'P-'], 'the two LEDs take turns, never both on or both off');
  for (let n = 1; n <= 3; n++) {
    sim.input('btn1', { type: 'press' });
    sim.runFor(60);
    sim.input('btn1', { type: 'release' });
    sim.runFor(60);
  }
  assert.match(out.serial, /Button pressed 1 times\r\nButton pressed 2 times\r\nButton pressed 3 times\r\n/);
});

test('PWM: the LED is as bright as the duty cycle', () => {
  const brightness = (duty) => {
    const { sim, out } = start(`from machine import Pin, PWM\np = PWM(Pin(15))\np.freq(1000)\np.duty_u16(${duty})\nprint("set")\nimport time\ntime.sleep(5)`);
    assert.ok(runUntil(sim, () => out.serial.includes('set')));
    sim.runFor(200);
    return sim.partStates(40).led1.brightness;
  };
  const full = brightness(65535);
  const half = brightness(32768);
  const eighth = brightness(8192);
  assert.ok(full > 0.8, `full ${full}`);   // 220 Ω from 3.3 V
  assert.ok(Math.abs(half / full - 0.6) < 0.1, `half ${half}`);
  assert.ok(Math.abs(eighth / full - 0.15) < 0.05, `eighth ${eighth}`);
  assert.equal(brightness(0), 0);
});
