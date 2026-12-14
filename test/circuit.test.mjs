// Fast unit checks for the circuit solver, part models and HEX loader.
// No compiler needed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Netlist, parseOhms } from '../frontend/src/sim/netlist.mjs';
import { parseDiagram } from '../frontend/src/sim/diagram.mjs';
import { loadHex } from '../frontend/src/sim/intelhex.mjs';
import { Lcd1602 } from '../frontend/src/sim/parts/lcd1602.mjs';
import { Ds1307 } from '../frontend/src/sim/parts/ds1307.mjs';
import { ShiftRegister595 } from '../frontend/src/sim/parts/hc595.mjs';
import { Simulation } from '../frontend/src/sim/simulation.mjs';
import { formatAmps, formatOhms, ledBrightness, ledCurrent } from '../frontend/src/sim/led.mjs';

function net(build) {
  const n = new Netlist();
  build(n);
  n.freeze();
  return n;
}

test('strong drivers win; two opposite drivers are a conflict', () => {
  const n = net((n) => { n.wire('a', 'b'); });
  const ab = n.netOf('a');
  assert.equal(n.level(ab), 'floating');
  n.setDriver(ab, 'x', 'high');
  assert.equal(n.level(ab), 'high');
  n.setDriver(ab, 'y', 'low');
  assert.equal(n.level(ab), 'conflict');
  n.setDriver(ab, 'x', null);
  assert.equal(n.level(ab), 'low');
});

test('pull-up reads high until a closed switch connects it to ground', () => {
  let sw;
  const n = net((n) => { n.endpoint('pin'); n.endpoint('gnd'); sw = n.addSwitch('pin', 'gnd'); });
  const pin = n.netOf('pin');
  const seen = [];
  n.watch(pin, (level) => seen.push(level));
  n.setDriver(pin, 'mcu', 'pullup');
  n.setDriver(n.netOf('gnd'), 'rail', 'low');
  assert.equal(n.level(pin), 'high');
  n.setSwitch(sw, true);
  assert.equal(n.level(pin), 'low');
  n.setSwitch(sw, false);
  assert.equal(n.level(pin), 'high');
  assert.deepEqual(seen, ['high', 'low', 'high']);
});

test('a resistor passes a strong level to an undriven net, but not over a strong one', () => {
  const n = net((n) => { n.resistor('pin', 'led'); n.endpoint('other'); });
  const pin = n.netOf('pin');
  const led = n.netOf('led');
  n.setDriver(pin, 'mcu', 'high');
  assert.equal(n.level(led), 'high');
  n.setDriver(pin, 'mcu', 'low');
  assert.equal(n.level(led), 'low');
  n.setDriver(led, 'x', 'high');
  assert.equal(n.level(led), 'high');
});

test('resistor values: parsed with k/M suffixes and thousands separators', () => {
  assert.equal(parseOhms('220'), 220);
  assert.equal(parseOhms('4.7k'), 4700);
  assert.equal(parseOhms('1M'), 1e6);
  assert.equal(parseOhms('1.5 kΩ'), 1500);
  assert.equal(parseOhms('1,000,000'), 1e6);
  assert.equal(parseOhms('10 000'), 10_000);
  assert.equal(parseOhms(undefined), 1000, 'no value: 1 kΩ, as in Wokwi');
  assert.equal(parseOhms('abc'), 1000);
});

test('source(): what drives a net, as a voltage behind a resistance', () => {
  let n = net((n) => { n.resistor('pin', 'a', 1e6); n.resistor('pin', 'b', 220); n.resistor('b', 'gnd', 220); n.endpoint('loose'); });
  n.setDriver(n.netOf('pin'), 'mcu', 'high');
  n.setDriver(n.netOf('gnd'), 'rail', 'low');
  const is = (src, volts, ohms, what) => assert.ok(Math.abs(src.volts - volts) < 1e-9 && Math.abs(src.ohms - ohms) < 1e-6, `${what}: ${JSON.stringify(src)}`);
  is(n.source(n.netOf('pin')), 5, 0, 'a driven pin');
  is(n.source(n.netOf('a')), 5, 1e6, 'through 1 MΩ');
  const b = n.source(n.netOf('b'));
  is(b, 2.5, 110, 'a divider: 2.5 V behind 220 Ω || 220 Ω');
  assert.equal(n.voltage(n.netOf('b')), b.volts, 'voltage() is the source\'s voltage');
  assert.equal(n.source(n.netOf('loose')), null);
  n = net((n) => { n.endpoint('pin'); });
  n.setDriver(n.netOf('pin'), 'mcu', 'pullup');
  is(n.source(n.netOf('pin')), 5, 35_000, 'INPUT_PULLUP: 5 V through the internal pull-up');
});

test('LED current and brightness: 220 Ω bright, 1 kΩ dimmer, 10 kΩ dim, 1 MΩ dark', () => {
  const pin = { volts: 5, ohms: 0 };
  const gnd = { volts: 0, ohms: 0 };
  const through = (ohms, vf = 2.0) => ledCurrent({ volts: 5, ohms }, gnd, vf);
  assert.ok(Math.abs(through(220) - 0.01364) < 1e-4);
  assert.equal(ledBrightness(through(220)), 1);
  assert.equal(ledBrightness(through(220, 3.1)), 1, 'a blue LED is fully bright with 220 Ω too');
  assert.ok(Math.abs(ledBrightness(through(1000)) - 0.61) < 0.01);
  assert.ok(Math.abs(ledBrightness(through(10_000)) - 0.19) < 0.01);
  assert.equal(ledBrightness(through(1e6)), 0, '3 µA: looks off');
  assert.equal(ledCurrent(pin, gnd, 2.0), Infinity, 'no resistor: fully on');
  assert.equal(ledCurrent(gnd, pin, 2.0), 0, 'backwards: no current');
  assert.equal(ledCurrent(pin, pin, 2.0), 0, 'both legs high: no current');
  assert.equal(ledCurrent(pin, null, 2.0), 0, 'cathode floating: no current');
  assert.equal(ledCurrent({ volts: 1.5, ohms: 0 }, gnd, 2.0), 0, 'below the forward voltage: no current');
  assert.deepEqual([formatOhms(220), formatOhms(4700), formatOhms(1e6), formatOhms(10_000)], ['220 Ω', '4.7 kΩ', '1 MΩ', '10 kΩ']);
  assert.deepEqual([formatAmps(0.064), formatAmps(0.0003), formatAmps(3e-6), formatAmps(0.0032)], ['64 mA', '0.3 mA', '3 µA', '3.2 mA']);
});

// Hand-assembled firmware, so these run without the compiler.
const PIN13_HIGH = ':06000000259A2D9AFFCFA6\n:00000001FF\n';   // sbi DDRB,5; sbi PORTB,5; rjmp .   (pin 13 OUTPUT, HIGH)
const PIN13_PULLUP = ':040000002D9AFFCF67\n:00000001FF\n';     // sbi PORTB,5; rjmp .              (pin 13 INPUT_PULLUP)

function runCircuit(hex, parts, connections) {
  const events = [];
  const all = [{ type: 'wokwi-arduino-uno', id: 'uno', top: 0, left: 0, attrs: {} },
    ...parts.map(([type, id, attrs = {}]) => ({ type, id, top: 0, left: 0, attrs }))];
  const sim = new Simulation({ hex, diagram: { version: 1, parts: all, connections }, onLedChange: (id, on) => events.push(`${id}:${on}`) });
  assert.deepEqual(sim.warnings, []);
  sim.runFor(50);
  return { sim, events, state: (id) => sim.partStates(40)[id] };
}

test('an LED lights from the current its resistor lets through', () => {
  const { events, state } = runCircuit(PIN13_HIGH, [
    ['wokwi-led', 'l220'], ['wokwi-resistor', 'r220', { value: '220' }],
    ['wokwi-led', 'l1k'], ['wokwi-resistor', 'r1k', { value: '1k' }],
    ['wokwi-led', 'l10k'], ['wokwi-resistor', 'r10k', { value: '10k' }],
    ['wokwi-led', 'l1m'], ['wokwi-resistor', 'r1m', { value: '1M' }],
    ['wokwi-led', 'lk1m'], ['wokwi-resistor', 'rk1m', { value: '1M' }],
    ['wokwi-led', 'blue', { color: 'blue' }], ['wokwi-resistor', 'rblue', { value: '220' }],
    ['wokwi-led', 'bare'],
  ], [
    ...['220', '1k', '10k', '1m', 'blue'].flatMap((v) => {
      const [l, r] = v === 'blue' ? ['blue', 'rblue'] : [`l${v}`, `r${v}`];
      return [['uno:13', `${r}:1`], [`${r}:2`, `${l}:A`], [`${l}:C`, 'uno:GND.1']];
    }),
    ['uno:13', 'lk1m:A'], ['lk1m:C', 'rk1m:1'], ['rk1m:2', 'uno:GND.2'],     // the resistor on the cathode side
    ['uno:13', 'bare:A'], ['bare:C', 'uno:GND.3'],
  ]);
  assert.deepEqual(state('l220'), { on: true, brightness: 1 });
  assert.deepEqual(state('bare'), { on: true, brightness: 1 }, 'no resistor: fully on (the wiring check gives a tip)');
  assert.deepEqual(state('blue'), { on: true, brightness: 1 });
  const b1k = state('l1k').brightness;
  const b10k = state('l10k').brightness;
  assert.ok(b1k > 0.5 && b1k < 0.7, `1 kΩ: ${b1k}`);
  assert.ok(b10k > 0.1 && b10k < 0.3, `10 kΩ: ${b10k}`);
  assert.deepEqual(state('l1m'), { on: false, brightness: 0 }, '1 MΩ: about 3 µA, dark');
  assert.deepEqual(state('lk1m'), { on: false, brightness: 0 }, '1 MΩ on the cathode side: dark too');
  assert.ok(!events.includes('l1m:true') && !events.includes('lk1m:true'));
  assert.ok(events.includes('l10k:true'));
});

test('an LED on a pin left as INPUT_PULLUP glows faintly; a potentiometer dims an LED', () => {
  const pullup = runCircuit(PIN13_PULLUP, [['wokwi-led', 'led1']], [['uno:13', 'led1:A'], ['led1:C', 'uno:GND.1']]);
  const glow = pullup.state('led1');
  assert.ok(glow.on && glow.brightness > 0.05 && glow.brightness < 0.15, `pull-up: ${JSON.stringify(glow)}`);

  const { sim, state } = runCircuit(PIN13_PULLUP, [['wokwi-potentiometer', 'pot', { value: '1023' }], ['wokwi-resistor', 'r1', { value: '220' }], ['wokwi-led', 'led1']],
    [['pot:VCC', 'uno:5V'], ['pot:GND', 'uno:GND.1'], ['pot:SIG', 'r1:1'], ['r1:2', 'led1:A'], ['led1:C', 'uno:GND.2']]);
  assert.equal(state('led1').brightness, 1);
  sim.input('pot', { type: 'value', value: 512 });          // 2.5 V: (2.5 - 2.0) / 220 = 2.3 mA
  sim.runFor(50);
  const half = state('led1').brightness;
  assert.ok(half > 0.4 && half < 0.65, `wiper at 2.5 V: ${half}`);
  sim.input('pot', { type: 'value', value: 560 });          // 2.7 V: brighter, with no logic level change
  sim.runFor(50);
  assert.ok(state('led1').brightness > half);
  sim.input('pot', { type: 'value', value: 300 });          // 1.5 V: below the forward voltage
  sim.runFor(50);
  assert.deepEqual(state('led1'), { on: false, brightness: 0 });
});

test('RGB LED: each colour through its own resistor', () => {
  const { state } = runCircuit(PIN13_HIGH, [['wokwi-rgb-led', 'rgb'], ['wokwi-resistor', 'rr', { value: '220' }], ['wokwi-resistor', 'rg', { value: '10k' }], ['wokwi-resistor', 'rb', { value: '1M' }]],
    [['rgb:COM', 'uno:GND.1'], ['uno:13', 'rr:1'], ['rr:2', 'rgb:R'], ['uno:13', 'rg:1'], ['rg:2', 'rgb:G'], ['uno:13', 'rb:1'], ['rb:2', 'rgb:B']]);
  const { r, g, b } = state('rgb');
  assert.equal(r, 1);
  assert.ok(g > 0.05 && g < 0.3, `green through 10 kΩ: ${g}`);
  assert.equal(b, 0, 'blue through 1 MΩ: dark');
});

test('diagram parser reports unknown pins, parts and loose parts', () => {
  const { warnings } = parseDiagram({
    parts: [
      { type: 'wokwi-arduino-uno', id: 'uno' },
      { type: 'wokwi-led', id: 'led1' },
      { type: 'wokwi-led', id: 'led2' },
      { type: 'wokwi-mystery', id: 'm' },
    ],
    connections: [['uno:99', 'led1:A'], ['led1:X', 'uno:GND.1'], ['nope:1', 'uno:5V']],
  });
  assert.ok(warnings.some((w) => w.includes('no pin "99"')));
  assert.ok(warnings.some((w) => w.includes('no pin "X"')));
  assert.ok(warnings.some((w) => w.includes('unknown part "nope"')));
  assert.ok(warnings.some((w) => w.includes('"led2" is not connected')));
  assert.ok(warnings.some((w) => w.includes('wokwi-mystery')));
});

test('HEX loader rejects a bad checksum and loads a good record', () => {
  const flash = new Uint8Array(16);
  loadHex(':0400000001020304F2\n:00000001FF\n', flash);
  assert.deepEqual([...flash.slice(0, 4)], [1, 2, 3, 4]);
  assert.throws(() => loadHex(':0400000001020304F3\n', new Uint8Array(16)), /checksum/);
});

// Drive the LCD model directly with the LiquidCrystal 4-bit init sequence.
test('HD44780 model: 4-bit init, text, cursor moves and custom characters', () => {
  const levels = {};
  const watchers = {};
  const lcd = new Lcd1602({ level: (p) => levels[p] ?? 'floating', watch: (p, cb) => { watchers[p] = cb; } });
  lcd.attach();
  const pulse = () => { levels.E = 'high'; watchers.E('high'); levels.E = 'low'; watchers.E('low'); };
  const nibble = (rs, v) => {
    levels.RS = rs ? 'high' : 'low';
    for (let i = 0; i < 4; i++) levels[`D${4 + i}`] = (v >> i) & 1 ? 'high' : 'low';
    pulse();
  };
  const byte = (rs, v) => { nibble(rs, v >> 4); nibble(rs, v & 0x0f); };
  levels.RW = 'low';
  nibble(0, 0x3); nibble(0, 0x3); nibble(0, 0x3); nibble(0, 0x2);
  byte(0, 0x28); byte(0, 0x0c); byte(0, 0x01); byte(0, 0x06);
  for (const ch of 'Hello') byte(1, ch.charCodeAt(0));
  byte(0, 0x80 | 0x40 | 3);          // row 1, column 3
  byte(1, 'W'.charCodeAt(0));
  byte(0, 0x40 | (1 << 3));          // CGRAM char 1
  for (const row of [0b01110, 0b10001]) byte(1, row);
  byte(0, 0x80 | 15);
  byte(1, 1);
  assert.deepEqual(lcd.text(), ['Hello          {1}', '   W            ']);
  assert.deepEqual([...lcd.cgram.slice(8, 10)], [0b01110, 0b10001]);
});

test('DS1307 model: BCD time read, time set, and RAM', () => {
  let ms = 0;
  const rtc = new Ds1307({ timeMs: () => ms, startTime: new Date(2026, 11, 7, 23, 59, 58) });
  const read = (reg, count) => {
    rtc.i2cConnect(true); rtc.i2cWrite(reg); rtc.i2cStop();
    rtc.i2cConnect(false);
    const out = Array.from({ length: count }, () => rtc.i2cRead(true));
    rtc.i2cStop();
    return out;
  };
  assert.deepEqual(read(0, 3), [0x58, 0x59, 0x23]);
  ms = 2500;
  assert.deepEqual(read(0, 7), [0x00, 0x00, 0x00, 3, 0x08, 0x12, 0x26]); // Tue 8 Dec 2026 00:00:00
  rtc.i2cConnect(true); rtc.i2cWrite(0); for (const b of [0x30, 0x15, 0x07]) rtc.i2cWrite(b); rtc.i2cStop();
  assert.deepEqual(read(0, 3), [0x30, 0x15, 0x07]);
  rtc.i2cConnect(true); rtc.i2cWrite(8 + 2); rtc.i2cWrite(42); rtc.i2cStop();
  assert.equal(rtc.nvram(2), 42);
});

// Drive the 74HC595 model's pins directly (datasheet function table).
test('74HC595 model: shifts on SHCP, outputs change only on STCP, MR clears, OE floats outputs', () => {
  const levels = { VCC: 'high', GND: 'low', MR: 'high', OE: 'low', SHCP: 'low', STCP: 'low', DS: 'low' };
  const watchers = {};
  const out = {};
  const queue = [];
  const warnings = [];
  const sr = new ShiftRegister595({
    id: 'sr',
    level: (p) => levels[p] ?? 'floating',
    watch: (p, cb) => { watchers[p] = cb; },
    drive: (p, v) => { out[p] = v; },
    after: (_cycles, fn) => queue.push(fn),
    warn: (w) => warnings.push(w),
  });
  sr.attach();
  const set = (p, v) => { levels[p] = v; watchers[p]?.(v); };
  const settle = () => { while (queue.length) queue.shift()(); };
  const outputs = () => ['Q7', 'Q6', 'Q5', 'Q4', 'Q3', 'Q2', 'Q1', 'Q0']
    .map((p) => (out[p] === 'high' ? 1 : out[p] === 'low' ? 0 : 'z')).join('');
  const shiftIn = (bits) => {
    for (const b of bits) {
      set('DS', b === '1' ? 'high' : 'low');
      set('SHCP', 'high');
      settle();
      set('SHCP', 'low');
    }
  };
  const latch = () => { set('STCP', 'high'); settle(); set('STCP', 'low'); };

  shiftIn('10110010');
  assert.equal(outputs(), '00000000', 'outputs wait for the latch pulse');
  assert.equal(out.Q7S, 'high', 'Q7S shows the first bit shifted in');
  latch();
  assert.equal(outputs(), '10110010');
  set('OE', 'high'); settle();
  assert.equal(outputs(), 'zzzzzzzz', 'OE high: outputs float');
  set('OE', 'low'); settle();
  assert.equal(outputs(), '10110010', 'OE low: latch shown again');
  set('MR', 'low'); settle();
  assert.equal(out.Q7S, 'low');
  assert.equal(outputs(), '10110010', 'MR clears the shift register, not the latch');
  shiftIn('1');                       // ignored while MR is low
  set('MR', 'high');
  latch();
  assert.equal(outputs(), '00000000');
  assert.deepEqual(warnings, []);
});
