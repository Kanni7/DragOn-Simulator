// Drag-and-drop blocks: each test builds a block program (Blockly's save
// format, the same as blocks.json in a project), turns it into Arduino code
// with the generator the browser uses, compiles it with arduino-cli and runs
// it on a simulated Uno.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import Blockly from 'blockly/core';
import 'blockly/blocks';
import * as En from 'blockly/msg/en';
import { compileSketch } from '../backend/server/compile.mjs';
import { Simulation } from '../frontend/src/sim/simulation.mjs';
import { defineArduinoBlocks, setBlocksBoard, starterBlocks, toolbox } from '../frontend/src/blocks/blocks.mjs';
import { createArduinoGenerator, codeFromBlocks } from '../frontend/src/blocks/generator.mjs';
import { workDir, runUntil } from './helpers.mjs';

Blockly.setLocale(En);
defineArduinoBlocks(Blockly);
const generator = createArduinoGenerator(Blockly);

// ---- a small vocabulary for writing block programs

const wrap = (inputs) => Object.fromEntries(Object.entries(inputs).filter(([, v]) => v).map(([k, v]) => [k, { block: v }]));
const B = (type, fields, inputs, extra = {}) => ({ type, ...(fields ? { fields } : {}), ...(inputs ? { inputs: wrap(inputs) } : {}), ...extra });
const seq = (...blocks) => blocks.reduceRight((next, b) => (next ? { ...b, next: { block: next } } : b), null);
const n = (value) => B('math_number', { NUM: value });
const txt = (value) => B('text', { TEXT: value });
const v = (id) => ({ id });
const get = (id) => B('variables_get', { VAR: v(id) });
const set = (id, value) => B('variables_set', { VAR: v(id) }, { VALUE: value });
const change = (id, by) => B('math_change', { VAR: v(id) }, { DELTA: by });
const print = (value, mode = 'LN') => B('serial_print', { MODE: mode }, { TEXT: value });
const join = (...items) => B('text_join', null, Object.fromEntries(items.map((item, i) => [`ADD${i}`, item])), { extraState: { itemCount: items.length } });
const arith = (op, a, b) => B('math_arithmetic', { OP: op }, { A: a, B: b });
const compare = (op, a, b) => B('logic_compare', { OP: op }, { A: a, B: b });
const wait = (ms) => B('arduino_wait_ms', null, { MS: n(ms) });

function program({ setup, loop, others = [], variables = [] }) {
  return {
    blocks: { languageVersion: 0, blocks: [B('arduino_program', null, { SETUP: setup, LOOP: loop }, { x: 0, y: 0 }), ...others] },
    variables: variables.map((id) => ({ name: id, id })),
  };
}

// ---- running

const UNO = { type: 'wokwi-arduino-uno', id: 'uno', top: 0, left: 0, attrs: {} };
const part = (type, id, attrs = {}) => ({ type, id, top: 0, left: 0, attrs });
const power = (id, vcc = 'VCC', gnd = 'GND') => [[`${id}:${vcc}`, 'uno:5V'], [`${id}:${gnd}`, 'uno:GND.1']];

async function boot(t, state, parts = [], connections = []) {
  const code = codeFromBlocks(Blockly, generator, state);
  const result = await compileSketch({ 'sketch.ino': code }, { workDir });
  assert.ok(result.ok, `${result.log}\n\n${code}`);
  t.diagnostic(`compiled in ${result.ms} ms`);
  let serial = '';
  const sim = new Simulation({ hex: result.hex, diagram: { version: 1, parts: [UNO, ...parts], connections }, onSerial: (c) => { serial += c; } });
  assert.deepEqual(sim.warnings, []);
  const lines = () => serial.split('\n').filter((l) => l.endsWith('\r')).map((l) => l.slice(0, -1));
  const waitLines = (count, maxMs = 3000) => { runUntil(sim, () => lines().length >= count, maxMs, `${count} serial lines`); return lines(); };
  return { sim, code, lines, waitLines };
}

test('every block in the toolbox loads, and a new project blinks pin 13', async (t) => {
  const workspace = new Blockly.Workspace();
  let count = 0;
  for (const category of toolbox().contents) {
    if (!Array.isArray(category.contents)) continue;
    for (const item of category.contents) {
      Blockly.serialization.blocks.append(item, workspace);
      count++;
    }
  }
  workspace.dispose();
  t.diagnostic(`${count} toolbox blocks`);
  assert.ok(count >= 45);

  const run = await boot(t, starterBlocks());
  assert.match(run.code, /pinMode\(13, OUTPUT\);/);
  // Sample in the middle of each 500 ms half-period.
  run.sim.runFor(250);
  const levels = [];
  for (let i = 0; i < 4; i++) {
    levels.push(run.sim.pinLevel('13'));
    run.sim.runFor(500);
  }
  assert.deepEqual(levels, ['high', 'low', 'high', 'low']);
});

test('pin drop-downs follow the board and keep pins the board lacks', () => {
  const workspace = new Blockly.Workspace();
  const pinsOf = (b) => b.getField('PIN').getOptions().map(([, value]) => value);
  setBlocksBoard('mega');
  const write = workspace.newBlock('pin_digital_write');
  write.setFieldValue('53', 'PIN');
  assert.equal(write.getFieldValue('PIN'), '53');
  assert.ok(pinsOf(write).includes('A15'));
  setBlocksBoard('uno');
  assert.ok(!pinsOf(workspace.newBlock('pin_digital_write')).includes('53'));
  assert.ok(pinsOf(write).includes('53'), 'a saved Mega pin stays selectable on an Uno');
  assert.deepEqual(pinsOf(workspace.newBlock('pin_analog_write')), ['3', '5', '6', '9', '10', '11']);
  const other = workspace.newBlock('pin_digital_write');
  other.setFieldValue('nonsense', 'PIN');
  assert.equal(other.getFieldValue('PIN'), '13', 'invalid pins are refused');
  workspace.dispose();
});

test('variables, maths, text, loops, conditions and functions', async (t) => {
  const run = await boot(t, program({
    variables: ['total', 'i', 'name', 'avg', 'flag', 'start', 'a', 'b', 'who'],
    others: [
      B('procedures_defreturn', { NAME: 'average' }, { RETURN: arith('DIVIDE', arith('ADD', get('a'), get('b')), n(2)) },
        { x: 400, y: 0, extraState: { params: [{ name: 'a', id: 'a' }, { name: 'b', id: 'b' }] } }),
      B('procedures_defnoreturn', { NAME: 'greet' }, { STACK: print(join(txt('Hi '), get('who'))) },
        { x: 400, y: 300, extraState: { params: [{ name: 'who', id: 'who' }] } }),
    ],
    setup: seq(
      set('total', n(0)),
      B('controls_for', { VAR: v('i') }, { FROM: n(1), TO: n(10), BY: n(1), DO: change('total', get('i')) }),
      print(get('total')),
      set('avg', B('procedures_callreturn', null, { ARG0: n(3), ARG1: n(4) }, { extraState: { name: 'average', params: ['a', 'b'] } })),
      print(get('avg')),
      B('procedures_callnoreturn', null, { ARG0: txt('Ann') }, { extraState: { name: 'greet', params: ['who'] } }),
      set('name', txt('Bob')),
      print(B('text_length', null, { VALUE: get('name') })),
      print(B('math_modulo', null, { DIVIDEND: n(17), DIVISOR: n(5) })),
      print(arith('MULTIPLY', n(1000), n(60))),
      print(arith('DIVIDE', n(7), n(2))),
      B('controls_repeat_ext', null, { TIMES: n(3), DO: print(txt('x'), 'SAME') }),
      print(txt('')),
      print(B('logic_operation', { OP: 'AND' }, { A: compare('GT', n(5), n(3)), B: B('logic_negate', null, { BOOL: B('logic_boolean', { BOOL: 'FALSE' }) }) })),
      B('controls_if', null, { IF0: compare('EQ', get('name'), txt('Bob')), DO0: print(txt('same')), ELSE: print(txt('different')) }, { extraState: { hasElse: true } }),
      set('flag', B('logic_boolean', { BOOL: 'TRUE' })),
      print(get('flag')),
      print(B('math_round', { OP: 'ROUND' }, { NUM: n(2.6) })),
      print(B('math_constrain', null, { VALUE: n(150), LOW: n(0), HIGH: n(100) })),
      B('controls_whileUntil', { MODE: 'WHILE' }, { BOOL: compare('GT', get('total'), n(50)), DO: change('total', n(-10)) }),
      print(get('total')),
      set('start', n(3)),
      B('controls_for', { VAR: v('i') }, { FROM: get('start'), TO: n(1), BY: n(1), DO: print(get('i'), 'SAME') }),
      print(txt('')),
      print(B('math_random_int', null, { FROM: n(1), TO: n(6) })),
      print(B('math_map', null, { VALUE: n(512), FROM_LOW: n(0), FROM_HIGH: n(1023), TO_LOW: n(0), TO_HIGH: n(255) })),
    ),
  }));
  assert.match(run.code, /^float avg = 0;$/m);
  assert.match(run.code, /^String name = "";$/m);
  assert.match(run.code, /^bool flag = false;$/m);
  assert.match(run.code, /^long total = 0;$/m);
  const lines = run.waitLines(17);
  const random = Number(lines.splice(15, 1)[0]);
  assert.ok(random >= 1 && random <= 6 && Number.isInteger(random), `random ${random}`);
  assert.deepEqual(lines, ['55', '3.50', 'Hi Ann', '3', '2', '60000', '3.50', 'xxx', 'true', 'same', 'true', '3', '100', '45', '321', '127']);
});

test('button, potentiometer and PWM LED; wait until', async (t) => {
  const run = await boot(t, program({
    setup: seq(print(txt('press')), B('control_wait_until', null, { COND: B('pin_button', { PIN: '2' }) }), print(txt('pressed'))),
    loop: seq(
      B('controls_if', null, {
        IF0: B('pin_button', { PIN: '2' }),
        DO0: B('pin_analog_write', { PIN: '9' }, { VALUE: B('math_map', null, { VALUE: B('pin_analog_read', { PIN: 'A0' }), FROM_LOW: n(0), FROM_HIGH: n(1023), TO_LOW: n(0), TO_HIGH: n(255) }) }),
        ELSE: B('pin_analog_write', { PIN: '9' }, { VALUE: n(0) }),
      }, { extraState: { hasElse: true } }),
      wait(10),
    ),
  }), [
    part('wokwi-pushbutton', 'btn1'), part('wokwi-potentiometer', 'pot1', { value: '767' }), part('wokwi-led', 'led1'),
  ], [
    ['btn1:1.l', 'uno:2'], ['btn1:2.l', 'uno:GND.1'], ...power('pot1'), ['pot1:SIG', 'uno:A0'], ['led1:A', 'uno:9'], ['led1:C', 'uno:GND.1'],
  ]);
  assert.match(run.code, /pinMode\(2, INPUT_PULLUP\);/);
  run.sim.input('pot1', { type: 'value', value: 767 });
  assert.deepEqual(run.waitLines(1), ['press']);
  run.sim.runFor(200);
  assert.deepEqual(run.lines(), ['press'], 'waits for the button');
  run.sim.input('btn1', { type: 'press' });
  run.waitLines(2, 200);
  run.sim.runFor(100);
  const lit = run.sim.partStates()['led1'];
  assert.ok(lit.on && Math.abs(lit.brightness - Math.min(1, (191 / 255) * 1.2)) < 0.05, JSON.stringify(lit));
  run.sim.input('btn1', { type: 'release' });
  run.sim.runFor(100);
  assert.equal(run.sim.partStates()['led1'].on, false);
});

test('servo, I2C LCD, NeoPixels, DHT22, HC-SR04 and buzzer blocks', async (t) => {
  const run = await boot(t, program({
    setup: seq(
      B('lcd_setup', { ADDR: '0x27', SIZE: '16x2' }),
      B('neopixel_setup', { PIN: '6', COUNT: 4 }),
      B('servo_write', { PIN: '9' }, { ANGLE: n(45) }),
      B('lcd_print', null, { TEXT: txt('Hi blocks'), COL: n(0), ROW: n(0) }),
      B('lcd_print', null, { TEXT: B('sound_note', { NOTE: '440' }), COL: n(3), ROW: n(1) }),
      B('neopixel_set', null, { INDEX: n(1), COLOUR: B('colour_pick', { COLOUR: '0,255,0' }) }),
      B('neopixel_set', null, { INDEX: n(3), COLOUR: B('colour_rgb', null, { R: n(10), G: n(20), B: n(30) }) }),
      B('neopixel_show'),
    ),
    loop: seq(
      wait(2100),
      print(join(txt('T='), B('sensor_dht', { PIN: '2', WHAT: 'T' }), txt(' H='), B('sensor_dht', { PIN: '2', WHAT: 'H' }))),
      print(join(txt('D='), B('math_round', { OP: 'ROUND' }, { NUM: B('sensor_distance', { TRIG: '3', ECHO: '4' }) }))),
      B('sound_tone_for', { PIN: '8' }, { FREQ: n(440), MS: n(300) }),
    ),
  }), [
    part('wokwi-servo', 'servo1'), part('wokwi-lcd1602', 'lcd1', { pins: 'i2c' }), part('wokwi-led-ring', 'ring1', { pixels: '4' }),
    part('wokwi-dht22', 'dht1', { temperature: '24', humidity: '40' }), part('wokwi-hc-sr04', 'sonar', { distance: '100' }), part('wokwi-buzzer', 'bz1'),
  ], [
    ['servo1:PWM', 'uno:9'], ['servo1:V+', 'uno:5V'], ['servo1:GND', 'uno:GND.1'],
    ['lcd1:GND', 'uno:GND.1'], ['lcd1:VCC', 'uno:5V'], ['lcd1:SDA', 'uno:A4'], ['lcd1:SCL', 'uno:A5'],
    ...power('ring1'), ['ring1:DIN', 'uno:6'],
    ...power('dht1'), ['dht1:SDA', 'uno:2'],
    ...power('sonar'), ['sonar:TRIG', 'uno:3'], ['sonar:ECHO', 'uno:4'],
    ['bz1:1', 'uno:GND.1'], ['bz1:2', 'uno:8'],
  ]);
  run.sim.runFor(1500);   // LiquidCrystal_I2C's init() waits 1 s
  assert.ok(Math.abs(run.sim.part('servo1').state().angle - 45) <= 1, `servo ${run.sim.part('servo1').state().angle}`);
  assert.deepEqual(run.sim.part('lcd1').text(), ['Hi blocks       ', '   440          ']);
  assert.deepEqual([...run.sim.part('ring1').state().pixels], [0, 0, 0, 0, 255, 0, 0, 0, 0, 10, 20, 30]);
  const [climate, distance] = run.waitLines(2, 4000);
  assert.equal(climate, 'T=24.00 H=40.00');
  assert.match(distance, /^D=(99|100|101)$/, 'HC-SR04 set to 100 cm (pulseIn() is accurate to about 1 cm)');
  run.sim.runFor(100);
  const buzzer = run.sim.partStates()['bz1'];
  assert.ok(buzzer.playing && Math.abs(buzzer.frequency - 440) < 5, JSON.stringify(buzzer));
});
