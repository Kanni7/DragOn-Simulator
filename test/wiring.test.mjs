// Wiring check (CTO-18): each rule on a small circuit that breaks it and one that
// doesn't, and no false alarms on the example projects or a new project.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkWiring } from '../frontend/src/sim/wiring.mjs';
import { newDiagram } from '../frontend/web/catalog.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const BOARD_IDS = { 'wokwi-arduino-uno': 'uno', 'wokwi-arduino-nano': 'nano', 'wokwi-arduino-mega': 'mega' };

// circuit([[type, id, attrs], ...], [['a:pin', 'b:pin'], ...], board)
function circuit(parts, wires, board = 'wokwi-arduino-uno') {
  return {
    version: 1,
    parts: [{ type: board, id: BOARD_IDS[board], top: 0, left: 0, attrs: {} },
      ...parts.map(([type, id, attrs = {}]) => ({ type, id, top: 0, left: 0, attrs }))],
    connections: wires.map(([a, b]) => [a, b, 'green', []]),
  };
}
const check = (...args) => checkWiring(circuit(...args));
const only = (issues, rule) => issues.filter((i) => i.rule === rule);
const levels = (issues) => issues.map((i) => `${i.level}:${i.rule}`);

// A powered module wired the right way, used to build up the cases.
const SONAR = [['wokwi-hc-sr04', 'sonar']];
const SONAR_OK = [['sonar:VCC', 'uno:5V'], ['sonar:GND', 'uno:GND.1'], ['sonar:TRIG', 'uno:9'], ['sonar:ECHO', 'uno:8']];

// ---------------------------------------------------------------- no false alarms

test('examples: no errors or warnings; only Blink and Simon get the LED-resistor tip', () => {
  const tips = {};
  for (const slug of readdirSync(join(root, 'backend', 'projects'))) {
    const diagram = JSON.parse(readFileSync(join(root, 'backend', 'projects', slug, 'diagram.json'), 'utf8'));
    const issues = checkWiring(diagram);
    assert.deepEqual(issues.filter((i) => i.level !== 'tip'), [], `${slug}: ${issues.map((i) => i.text).join(' | ')}`);
    for (const i of issues) tips[slug] = i.text;
  }
  assert.deepEqual(Object.keys(tips).sort(), ['blink', 'simon-with-score']);
  assert.match(tips.blink, /^led1 has no resistor/);
  assert.match(tips['simon-with-score'], /^led-red, led-green, led-blue and led-yellow have no resistor/);
});

test('a new project (Uno, Nano, Mega) and the sandbox check circuit raise nothing but the LED tip', () => {
  for (const board of ['uno', 'nano', 'mega']) assert.deepEqual(checkWiring(newDiagram(board)), [], board);
  const issues = check(
    [['wokwi-potentiometer', 'pot1'], ['wokwi-led', 'led1'], ['wokwi-photoresistor-sensor', 'ldr1']],
    [['pot1:VCC', 'uno:5V'], ['pot1:GND', 'uno:GND.2'], ['pot1:SIG', 'uno:A0'], ['led1:A', 'uno:9'], ['led1:C', 'uno:GND.1'],
      ['ldr1:VCC', 'uno:5V'], ['ldr1:GND', 'uno:GND.3'], ['ldr1:AO', 'uno:A1']],
  );
  assert.deepEqual(levels(issues), ['tip:led-resistor']);
});

test('never throws on broken or partial diagrams', () => {
  for (const d of [null, {}, { parts: 'x' }, { parts: [], connections: [] }, { parts: [{ type: 'wokwi-led', id: 'l' }], connections: [['l:A', 'nowhere:1']] },
    circuit([['wokwi-mystery', 'm1'], ['wokwi-led', 'led1']], [['m1:X', 'led1:A'], ['led1:Z', 'uno:2'], ['uno:99', 'led1:C']])]) {
    assert.doesNotThrow(() => checkWiring(d));
  }
  assert.deepEqual(checkWiring({ parts: [{ type: 'wokwi-led', id: 'l', attrs: {} }], connections: [] }), [], 'no board: nothing to check');
});

// ---------------------------------------------------------------- errors

test('short circuit: 5V or 3.3V wired to GND, 3.3V to 5V; the path is marked', () => {
  const short = check([], [['uno:5V', 'uno:GND.1']]);
  assert.deepEqual(levels(short), ['error:short']);
  assert.match(short[0].text, /^Short circuit: 5V is wired straight to GND/);
  assert.deepEqual(short[0].pins, ['uno:5V', 'uno:GND.1'], 'only the two wired pins, not unused twins like IOREF');
  assert.match(check([], [['uno:3.3V', 'uno:GND.2']])[0].text, /3\.3V is wired straight to GND/);
  assert.match(check([], [['uno:3.3V', 'uno:5V']])[0].text, /3\.3V is wired to 5V/);
  assert.deepEqual(check([], [['uno:IOREF', 'uno:5V'], ['uno:GND.1', 'uno:GND.3']]), [], 'IOREF is 5V; GND pins are one');
  // Through a button's legs on one side (joined inside it): a permanent short.
  const legs = check([['wokwi-pushbutton', 'btn1']], [['uno:5V', 'btn1:1.l'], ['btn1:1.r', 'uno:GND.1']]);
  assert.equal(only(legs, 'short').length, 1);
  assert.deepEqual(only(legs, 'short')[0].pins, ['uno:5V', 'btn1:1.l', 'btn1:1.r', 'uno:GND.1']);
});

test('a button, slide switch, key or joystick press that would short the supply', () => {
  const btn = check([['wokwi-pushbutton', 'btn1']], [['uno:5V', 'btn1:1.l'], ['btn1:2.r', 'uno:GND.1']]);
  assert.deepEqual(levels(btn), ['error:switch-short']);
  assert.equal(btn[0].text, 'Pressing btn1 would wire 5V straight to GND (a short circuit).');
  assert.deepEqual(btn[0].pins, ['uno:5V', 'btn1:1.l', 'btn1:2.l', 'btn1:2.r', 'uno:GND.1']);
  assert.deepEqual(check([['wokwi-pushbutton', 'btn1']], [['uno:2', 'btn1:1.l'], ['btn1:2.l', 'uno:GND.1']]), [], 'button from a pin to GND is fine');
  // A slide switch picks 1 or 3, never both: 5V on 1 and GND on 3 is the usual HIGH/LOW selector.
  assert.deepEqual(check([['wokwi-slide-switch', 'sw1']], [['sw1:1', 'uno:5V'], ['sw1:3', 'uno:GND.1'], ['sw1:2', 'uno:7']]), []);
  assert.match(check([['wokwi-slide-switch', 'sw1']], [['sw1:2', 'uno:5V'], ['sw1:1', 'uno:GND.1']])[0].text, /^Moving sw1 would wire 5V/);
  assert.match(check([['wokwi-membrane-keypad', 'kp']], [['kp:R1', 'uno:5V'], ['kp:C2', 'uno:GND.1']])[0].text, /^Pressing a key of kp/);
  const stick = check([['wokwi-analog-joystick', 'js']], [['js:VCC', 'uno:5V'], ['js:GND', 'uno:GND.1'], ['js:SEL', 'uno:5V'], ['js:VERT', 'uno:A0']]);
  assert.deepEqual(levels(stick), ['error:switch-short'], 'SEL is a switch to the joystick\'s GND');
});

test('a module with its supply reversed: an error for chips, a warning for simple modules, fine for a pot', () => {
  const issues = check(SONAR, [['sonar:VCC', 'uno:GND.1'], ['sonar:GND', 'uno:5V'], ['sonar:TRIG', 'uno:9'], ['sonar:ECHO', 'uno:8']]);
  assert.deepEqual(levels(issues), ['error:reversed']);
  assert.match(issues[0].text, /^sonar has its supply reversed: VCC goes to GND and GND to 5V/);
  assert.deepEqual(issues[0].pins, ['sonar:VCC', 'sonar:GND']);
  const reversed = (type, extra) => check([[type, 'm']], [['m:VCC', 'uno:GND.1'], ['m:GND', 'uno:5V'], ...extra]);
  const ntc = reversed('wokwi-ntc-temperature-sensor', [['m:OUT', 'uno:A0']]);
  assert.deepEqual(ntc.map((i) => i.text), ['m has VCC and GND swapped (VCC goes to GND and GND to 5V). Swap them back.']);
  assert.deepEqual(levels(reversed('wokwi-pir-motion-sensor', [['m:OUT', 'uno:2']])), ['warning:reversed']);
  assert.deepEqual(levels(reversed('wokwi-analog-joystick', [['m:VERT', 'uno:A0']])), ['warning:reversed']);
  assert.deepEqual(reversed('wokwi-potentiometer', [['m:SIG', 'uno:A0']]), [], 'a pot works either way round');
  assert.deepEqual(reversed('wokwi-slide-potentiometer', [['m:SIG', 'uno:A0']]), []);
});

// ---------------------------------------------------------------- warnings

test('modules without power or ground; powered from a pin or through a switch is fine', () => {
  assert.deepEqual(check(SONAR, SONAR_OK), []);
  const noVcc = check(SONAR, SONAR_OK.filter(([a]) => a !== 'sonar:VCC'));
  assert.deepEqual(noVcc.map((i) => i.text), ['sonar has no power: connect VCC to 5V (or 3.3V).']);
  assert.deepEqual(noVcc[0].pins, ['sonar:VCC']);
  assert.match(check(SONAR, SONAR_OK.filter(([a]) => a !== 'sonar:GND'))[0].text, /^sonar: GND isn't connected/);
  assert.match(check(SONAR, SONAR_OK.filter(([a]) => a !== 'sonar:VCC' && a !== 'sonar:GND'))[0].text, /^sonar has no power: connect VCC to 5V and GND to GND/);
  assert.match(check(SONAR, [['sonar:VCC', 'uno:GND.2'], ...SONAR_OK.slice(1)])[0].text, /^sonar: VCC goes to GND, so it has no power/);
  assert.match(check(SONAR, [SONAR_OK[0], ['sonar:GND', 'uno:5V'], ...SONAR_OK.slice(2)])[0].text, /^sonar: GND goes to 5V/);
  assert.deepEqual(check(SONAR, [['sonar:VCC', 'uno:7'], ...SONAR_OK.slice(1)]), [], 'VCC from an Arduino pin');
  assert.deepEqual(check([...SONAR, ['wokwi-slide-switch', 'power']], [['sonar:VCC', 'power:2'], ['power:1', 'uno:5V'], ...SONAR_OK.slice(1)]), [], 'a power switch');
  assert.deepEqual(check([['wokwi-servo', 's1'], ['wokwi-servo', 's2']], [['s1:V+', 'uno:5V'], ['s1:GND', 'uno:GND.1'], ['s2:V+', 's1:V+'], ['s2:GND', 's1:GND'],
    ['s1:PWM', 'uno:9'], ['s2:PWM', 'uno:10']]), [], 'power chained from part to part');
  assert.deepEqual(check(SONAR, []), [], 'a part wired to nothing is left to diagram.json\'s "not connected" warning');
  assert.deepEqual(check([...SONAR, ['wokwi-resistor', 'r1']], [['sonar:VCC', 'r1:1'], ['r1:2', 'uno:5V'], ...SONAR_OK.slice(1)]), [], 'through a resistor');
  // The joystick's own SEL button does not connect its GND pin to anything.
  const stick = check([['wokwi-analog-joystick', 'js']], [['js:VCC', 'uno:5V'], ['js:SEL', 'uno:2'], ['js:VERT', 'uno:A0']]);
  assert.deepEqual(stick.map((i) => i.text), ["js: GND isn't connected. Connect it to GND."]);
  // KY-040: VCC only feeds its pull-ups, so it is optional; GND is the encoder's common pin.
  assert.deepEqual(check([['wokwi-ky-040', 'enc']], [['enc:CLK', 'uno:2'], ['enc:DT', 'uno:3'], ['enc:GND', 'uno:GND.1']]), []);
  assert.deepEqual(check([['wokwi-ky-040', 'enc']], [['enc:CLK', 'uno:2'], ['enc:DT', 'uno:3']]).map((i) => i.text), ["enc: GND isn't connected."]);
});

test('pins a part needs: required, and at least one of a group', () => {
  assert.deepEqual(check(SONAR, SONAR_OK.slice(0, 3)).map((i) => i.text), ["sonar: ECHO isn't connected."]);
  assert.deepEqual(check(SONAR, SONAR_OK.slice(0, 2)).map((i) => i.text), ["sonar: TRIG and ECHO aren't connected."]);
  assert.deepEqual(check([['wokwi-photoresistor-sensor', 'ldr']], [['ldr:VCC', 'uno:5V'], ['ldr:GND', 'uno:GND.1']]).map((i) => i.text),
    ['ldr: connect AO or DO to the Arduino.']);
  assert.deepEqual(check([['wokwi-analog-joystick', 'js']], [['js:VCC', 'uno:5V'], ['js:GND', 'uno:GND.1']]).map((i) => i.text),
    ['js: connect VERT, HORZ or SEL to the Arduino (at least one).']);
  assert.deepEqual(check([['wokwi-photoresistor-sensor', 'ldr']], [['ldr:VCC', 'uno:5V'], ['ldr:GND', 'uno:GND.1'], ['ldr:DO', 'uno:2']]), [], 'DO alone is fine');
  const lcd = check([['wokwi-lcd1602', 'lcd', { pins: 'i2c' }]], [['lcd:VCC', 'uno:5V'], ['lcd:GND', 'uno:GND.1'], ['lcd:SDA', 'uno:A4']]);
  assert.deepEqual(lcd.map((i) => i.text), ["lcd: SCL isn't connected."], 'the I2C LCD has its own pins');
});

test('both legs on one point; pushbutton wired on one side only', () => {
  assert.deepEqual(levels(check([['wokwi-resistor', 'r1']], [['r1:1', 'uno:7'], ['r1:2', 'uno:7']])), ['warning:same-net']);
  const led = check([['wokwi-led', 'led1']], [['led1:A', 'uno:GND.1'], ['led1:C', 'uno:GND.2']]);
  assert.deepEqual(levels(led), ['warning:same-net'], 'GND pins are one point');
  const sameSide = check([['wokwi-pushbutton', 'btn1']], [['uno:2', 'btn1:1.l'], ['btn1:1.r', 'uno:GND.1']]);
  assert.deepEqual(levels(sameSide), ['warning:button-side']);
  assert.match(sameSide[0].text, /^btn1: both wires are on the same side of the button \(1\.l and 1\.r are joined inside it\)/);
  assert.deepEqual(sameSide[0].pins, ['btn1:1.l', 'btn1:1.r']);
  assert.match(check([['wokwi-pushbutton', 'btn1']], [['uno:2', 'btn1:2.r']])[0].text, /^btn1: only one side is connected\. Wire 1\.l or 1\.r too/);
  // Pong's wiring: a GND wire hops from one button to the other.
  assert.deepEqual(check([['wokwi-pushbutton', 'b1'], ['wokwi-pushbutton', 'b2']],
    [['b1:2.l', 'b2:2.l'], ['b1:2.l', 'uno:GND.1'], ['b1:1.r', 'uno:2'], ['b2:1.r', 'uno:3']]), []);
});

test('LEDs, RGB LEDs, bar graphs and 7-segment displays the wrong way round', () => {
  const led = (a, c, extra = [], more = []) => check([['wokwi-led', 'led1'], ...extra], [['led1:A', a], ['led1:C', c], ...more]);
  assert.deepEqual(levels(led('uno:GND.1', 'uno:13')), ['warning:led-direction']);
  assert.match(led('uno:GND.1', 'uno:13')[0].text, /^led1 is the wrong way round: current can't flow from A to C, so it never lights\. Swap its legs/);
  assert.deepEqual(levels(led('uno:13', 'uno:5V')), ['warning:led-direction'], 'cathode on 5V');
  assert.deepEqual(levels(led('uno:5V', 'uno:13')), ['tip:led-resistor'], 'anode on 5V, cathode on a pin: lights when the pin is LOW');
  const r = [['wokwi-resistor', 'r1']];
  assert.deepEqual(led('r1:1', 'uno:GND.1', r, [['r1:2', 'uno:13']]), [], 'pin → resistor → LED → GND');
  assert.deepEqual(levels(led('r1:1', 'uno:13', r, [['r1:2', 'uno:GND.1']])), ['warning:led-direction'], 'backwards through the resistor');
  assert.match(led('r1:1', 'uno:GND.1', r, [['r1:2', 'uno:GND.2']])[0].text, /^led1: both legs go to GND/);
  const across = led('uno:5V', 'uno:GND.1');
  assert.deepEqual(levels(across), ['warning:led-resistor']);
  assert.match(across[0].text, /^led1 goes straight from 5V to GND with no resistor: on a real board it burns out/);

  const rgb = (common, com) => check([['wokwi-rgb-led', 'rgb', { common }]], [['rgb:COM', com], ['rgb:R', 'uno:9'], ['rgb:G', 'uno:10'], ['rgb:B', 'uno:11']]);
  assert.deepEqual(levels(rgb('cathode', 'uno:GND.1')), ['tip:led-resistor']);
  assert.deepEqual(levels(rgb('anode', 'uno:5V')), ['tip:led-resistor']);
  assert.match(rgb('cathode', 'uno:5V')[0].text, /^rgb is a common-cathode RGB LED, but COM goes to 5V/);
  assert.match(rgb('anode', 'uno:GND.1')[0].text, /^rgb is a common-anode RGB LED, but COM goes to GND/);
  assert.match(rgb(undefined, 'uno:5V')[0].text, /common-cathode/, 'common cathode by default, as in the model');

  const bar = check([['wokwi-led-bar-graph', 'bar']], [['bar:A1', 'uno:GND.1'], ['bar:C1', 'uno:2']]);
  assert.match(bar[0].text, /^bar \(LED 1\) is the wrong way round/);
  const seg = (attrs, com) => check([['wokwi-7segment', 'seg', attrs]], [['seg:COM.1', com], ['seg:A', 'uno:2']]);
  assert.deepEqual(seg({}, 'uno:5V'), []);
  assert.match(seg({}, 'uno:GND.1')[0].text, /^seg is a common-anode display, but COM\.1 goes to GND/);
  assert.match(seg({ common: 'cathode' }, 'uno:5V')[0].text, /^seg is a common-cathode display, but COM\.1 goes to 5V/);
  assert.deepEqual(seg({ common: 'cathode' }, 'uno:GND.1'), []);
});

test('LED resistor value: too large to light it, dim, or too small for a real LED', () => {
  // pin 13 → resistor → LED → GND, or the resistor on the cathode side.
  const led = (value, { color, cathodeSide } = {}) => check([['wokwi-led', 'led1', color ? { color } : {}], ['wokwi-resistor', 'r1', { value }]],
    cathodeSide ? [['uno:13', 'led1:A'], ['led1:C', 'r1:1'], ['r1:2', 'uno:GND.1']] : [['uno:13', 'r1:1'], ['r1:2', 'led1:A'], ['led1:C', 'uno:GND.1']]);
  for (const ok of ['220', '330', '1k', '150']) assert.deepEqual(led(ok), [], ok);
  const dark = led('1M');
  assert.deepEqual(levels(dark), ['warning:led-dark']);
  assert.equal(dark[0].text, "led1 won't light: 1 MΩ in series lets only about 3 µA through it, and an LED needs a few mA. Use a 220 Ω resistor.");
  assert.deepEqual(dark[0].pins, ['led1:A', 'led1:C']);
  assert.deepEqual(levels(led('1M', { cathodeSide: true })), ['warning:led-dark'], 'the resistor on the cathode side');
  assert.deepEqual(levels(led('1,000,000')), ['warning:led-dark'], 'written with commas');
  const dim = led('10k');
  assert.deepEqual(levels(dim), ['tip:led-dim']);
  assert.equal(dim[0].text, 'led1 will be dim: 10 kΩ in series lets only about 0.3 mA through it. For full brightness use 220 Ω.');
  assert.deepEqual(levels(led('2.2k', { color: 'blue' })), ['tip:led-dim'], 'a blue LED drops more voltage: 0.9 mA through 2.2 kΩ');
  assert.deepEqual(levels(led('2.2k')), [], 'a red one gets 1.4 mA');
  const strong = led('47');
  assert.deepEqual(levels(strong), ['tip:led-current']);
  assert.equal(strong[0].text, 'led1: with only 47 Ω in series about 64 mA flows through it: fine in the simulator, but more than an LED or an Arduino pin should carry (20 mA). Use 220 Ω.');
  assert.match(check([['wokwi-led', 'led1'], ['wokwi-resistor', 'r1', { value: '47' }]], [['uno:5V', 'r1:1'], ['r1:2', 'led1:A'], ['led1:C', 'uno:GND.1']])[0].text,
    /more than an LED should carry/, 'from 5V: no Arduino pin involved');
  // Resistors on both sides add up; a pushbutton in the way counts as pressed.
  assert.deepEqual(levels(check([['wokwi-led', 'led1'], ['wokwi-resistor', 'r1', { value: '500k' }], ['wokwi-resistor', 'r2', { value: '500k' }]],
    [['uno:13', 'r1:1'], ['r1:2', 'led1:A'], ['led1:C', 'r2:1'], ['r2:2', 'uno:GND.1']])), ['warning:led-dark']);
  const button = check([['wokwi-led', 'led1'], ['wokwi-resistor', 'r1', { value: '1M' }], ['wokwi-pushbutton', 'btn1']],
    [['uno:5V', 'btn1:1.l'], ['btn1:2.l', 'r1:1'], ['r1:2', 'led1:A'], ['led1:C', 'uno:GND.1']]);
  assert.deepEqual(levels(button), ['warning:led-dark']);
  // RGB LED channels and bar graph segments are checked one by one.
  const rgb = check([['wokwi-rgb-led', 'rgb'], ['wokwi-resistor', 'rr', { value: '220' }], ['wokwi-resistor', 'rb', { value: '1M' }]],
    [['rgb:COM', 'uno:GND.1'], ['uno:9', 'rr:1'], ['rr:2', 'rgb:R'], ['uno:11', 'rb:1'], ['rb:2', 'rgb:B']]);
  assert.deepEqual(rgb.map((i) => i.text), ["rgb (blue) won't light: 1 MΩ in series lets only about 1.9 µA through it, and an LED needs a few mA. Use a 220 Ω resistor."]);
  const bar = check([['wokwi-led-bar-graph', 'bar'], ['wokwi-resistor', 'r1', { value: '1M' }]], [['uno:2', 'r1:1'], ['r1:2', 'bar:A3'], ['bar:C3', 'uno:GND.1']]);
  assert.match(bar[0].text, /^bar \(LED 3\) won't light/);
  // No resistor: still the existing tip, not these.
  assert.deepEqual(levels(check([['wokwi-led', 'led1']], [['led1:A', 'uno:13'], ['led1:C', 'uno:GND.1']])), ['tip:led-resistor']);
});

test('74HC595: OE on 5V turns the outputs off; MR on GND keeps it cleared', () => {
  const sr = (oe, mr) => check([['wokwi-74hc595', 'sr']], [['sr:VCC', 'uno:5V'], ['sr:GND', 'uno:GND.1'], ['sr:DS', 'uno:2'], ['sr:SHCP', 'uno:3'],
    ['sr:STCP', 'uno:4'], ['sr:OE', oe], ['sr:MR', mr]]);
  assert.deepEqual(sr('uno:GND.1', 'uno:5V'), []);
  assert.deepEqual(sr('uno:5V', 'uno:GND.1').map((i) => i.text), [
    'sr: OE goes to 5V, which turns its outputs off. Connect OE to GND.', 'sr: MR goes to GND, which keeps it cleared. Connect MR to 5V.']);
  assert.deepEqual(sr('uno:6', 'uno:7'), [], 'driven by the sketch');
});

test('analog outputs need an analog pin; a Nano\'s A6/A7 can\'t drive parts', () => {
  const pot = (pin, board) => {
    const id = BOARD_IDS[board ?? 'wokwi-arduino-uno'];
    return checkWiring(circuit([['wokwi-potentiometer', 'pot']], [['pot:VCC', `${id}:5V`], ['pot:GND', `${id}:GND.1`], ['pot:SIG', `${id}:${pin}`]], board));
  };
  assert.deepEqual(pot('A0'), []);
  assert.equal(pot('7')[0].text, 'pot: SIG goes to pin 7, but analogRead() only reads A0–A5. Move it to an analog pin.');
  assert.deepEqual(pot('7')[0].pins, ['pot:SIG', 'uno:7']);
  assert.match(pot('7', 'wokwi-arduino-nano')[0].text, /A0–A7/);
  assert.match(pot('7', 'wokwi-arduino-mega')[0].text, /A0–A15/);
  assert.deepEqual(pot('A12', 'wokwi-arduino-mega'), [], 'the Mega reads A8-A15 too');
  assert.deepEqual(pot('A6', 'wokwi-arduino-nano'), [], 'A6 is fine for analogRead()');
  const nanoLed = checkWiring(circuit([['wokwi-led', 'led1'], ['wokwi-resistor', 'r1']],
    [['led1:A', 'nano:A6'], ['led1:C', 'r1:1'], ['r1:2', 'nano:GND.1']], 'wokwi-arduino-nano'));
  assert.deepEqual(levels(nanoLed), ['warning:analog-only']);
  assert.match(nanoLed[0].text, /^led1: A goes to A6, which on the Arduino Nano is an analog input only/);
  const echo = checkWiring(circuit(SONAR, [['sonar:VCC', 'nano:5V'], ['sonar:GND', 'nano:GND.1'], ['sonar:TRIG', 'nano:9'], ['sonar:ECHO', 'nano:A7']], 'wokwi-arduino-nano'));
  assert.deepEqual(echo.map((i) => i.text), ["sonar: ECHO goes to A7, which on the Arduino Nano is an analog input only: it can't drive ECHO or read it with digitalRead(). Use another pin."]);
  assert.deepEqual(echo[0].pins, ['sonar:ECHO', 'nano:A7']);
});

test('I2C and SPI parts must reach the board\'s hardware pins; swapped lines are named', () => {
  const oled = (sda, scl, board = 'wokwi-arduino-uno') => {
    const id = BOARD_IDS[board];
    return checkWiring(circuit([['board-ssd1306', 'oled']], [['oled:VCC', `${id}:5V`], ['oled:GND', `${id}:GND.1`], ['oled:SDA', `${id}:${sda}`], ['oled:SCL', `${id}:${scl}`]], board));
  };
  assert.deepEqual(oled('A4', 'A5'), []);
  assert.deepEqual(oled('A4.2', 'A5.2'), [], 'the second SDA/SCL header is the same pin');
  assert.equal(oled('A5', 'A4')[0].text, 'oled: SDA and SCL are swapped.');
  assert.equal(oled('2', 'A5')[0].text, "oled: SDA must go to the Arduino Uno's I2C pins: SDA to A4 and SCL to A5.");
  assert.deepEqual(oled('20', '21', 'wokwi-arduino-mega'), []);
  assert.deepEqual(oled('SDA', 'SCL', 'wokwi-arduino-mega'), []);
  assert.match(oled('A4', 'A5', 'wokwi-arduino-mega')[0].text, /SDA to pin 20 and SCL to pin 21/);
  const sd = (di, dout) => check([['wokwi-microsd-card', 'sd']], [['sd:VCC', 'uno:5V'], ['sd:GND', 'uno:GND.1'], ['sd:CS', 'uno:4'], ['sd:SCK', 'uno:13'],
    ['sd:DI', `uno:${di}`], ['sd:DO', `uno:${dout}`]]);
  assert.deepEqual(sd('11', '12'), []);
  assert.equal(sd('12', '11')[0].text, 'sd: DI and DO are swapped.');
  assert.equal(sd('7', '12')[0].text, "sd: DI must go to the Arduino Uno's SPI pins: SCK to pin 13, DI to pin 11 and DO to pin 12.");
  // DI on MISO and DO on SCK is not a simple swap.
  const scrambled = check([['wokwi-microsd-card', 'sd']], [['sd:VCC', 'uno:5V'], ['sd:GND', 'uno:GND.1'], ['sd:CS', 'uno:4'], ['sd:SCK', 'uno:11'],
    ['sd:DI', 'uno:12'], ['sd:DO', 'uno:13']]);
  assert.deepEqual(scrambled.map((i) => i.text), ["sd: SCK, DI and DO must go to the Arduino Uno's SPI pins: SCK to pin 13, DI to pin 11 and DO to pin 12."]);
  const dht = check([['wokwi-dht22', 'dht']], [['dht:VCC', 'uno:5V'], ['dht:GND', 'uno:GND.1'], ['dht:SDA', 'uno:2']]);
  assert.deepEqual(dht, [], 'the DHT22\'s pin named SDA is not I2C');
});

test('Arduino pins wired together; RESET wired to GND', () => {
  const joined = check([], [['uno:2', 'uno:3']]);
  assert.deepEqual(joined.map((i) => i.text), ['pin 2 and pin 3 are wired together: if the sketch makes them outputs, they fight each other.']);
  assert.deepEqual(joined[0].pins, ['uno:2', 'uno:3']);
  assert.deepEqual(check([['wokwi-led', 'a'], ['wokwi-led', 'b']], [['uno:A4', 'a:A'], ['uno:A4.2', 'b:A'], ['a:C', 'uno:GND.1'], ['b:C', 'uno:GND.2']])
    .filter((i) => i.level !== 'tip'), [], 'A4 and A4.2 are one pin');
  assert.equal(check([], [['uno:RESET', 'uno:GND.1']])[0].text, 'RESET is wired to GND: the Arduino stays in reset, so the sketch never runs.');
  assert.deepEqual(check([['wokwi-pushbutton', 'rst']], [['uno:RESET', 'rst:1.l'], ['rst:2.l', 'uno:GND.1']]), [], 'a reset button is fine');
});

test('issues come most serious first, without repeats', () => {
  const issues = check([['wokwi-led', 'led1'], ...SONAR], [['uno:5V', 'uno:GND.1'], ['led1:A', 'uno:13'], ['led1:C', 'uno:GND.2'], ...SONAR_OK.slice(1)]);
  const order = issues.map((i) => i.level);
  assert.deepEqual(order, [...order].sort((a, b) => ['error', 'warning', 'tip'].indexOf(a) - ['error', 'warning', 'tip'].indexOf(b)));
  assert.equal(new Set(issues.map((i) => i.text)).size, issues.length);
  assert.equal(issues[0].level, 'error');
});
