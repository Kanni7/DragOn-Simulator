// Fast unit checks for the circuit solver, part models and HEX loader.
// No compiler needed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Netlist } from '../frontend/src/sim/netlist.mjs';
import { parseDiagram } from '../frontend/src/sim/diagram.mjs';
import { loadHex } from '../frontend/src/sim/intelhex.mjs';
import { Lcd1602 } from '../frontend/src/sim/parts/lcd1602.mjs';
import { Ds1307 } from '../frontend/src/sim/parts/ds1307.mjs';
import { ShiftRegister595 } from '../frontend/src/sim/parts/hc595.mjs';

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
