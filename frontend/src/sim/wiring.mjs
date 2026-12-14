// Wiring check: finds mistakes in a circuit before it runs, pin by pin.
// Shared by the browser (checked live while wiring) and the Node tests.
//
// checkWiring(diagram) returns a list of issues, most serious first:
//   { level, rule, text, pins: ['part:pin', ...] }
// level 'error':   the circuit would damage a real board (a short circuit, a chip's supply
//                  reversed). The page refuses to run until it is fixed.
// level 'warning': the circuit can't work as wired (no power, an LED the wrong way
//                  round or behind a resistor too large to light it, a sensor on a pin
//                  that can't read it, I2C on the wrong pins…).
// level 'tip':     works here, but on a real board it needs a change (an LED without
//                  a resistor, or one too small); or an LED will be dim. LEDs without
//                  a resistor are grouped into one line.
// `pins` are the endpoints to mark on the canvas, named as in diagram.json.
//
// The analysis is static: it follows wires (and the links inside parts and boards),
// looks through resistors where that matters, and tries each switch closed. It never
// guesses what the sketch does with a pin.

import { BOARDS, boardPinNames, canonicalPin } from './boards.mjs';
import { PART_TYPES, partPins } from './parts/index.mjs';
import { parseDiagram } from './diagram.mjs';
import { parseOhms } from './netlist.mjs';
import {
  forwardVolts, formatAmps, formatOhms, RGB_FORWARD_VOLTS, LED_DIM_AMPS, LED_MAX_AMPS, LED_MIN_AMPS,
} from './led.mjs';

// ---------------------------------------------------------------- what each part needs
// power / ground:  supply pins (power from 5V, 3.3V or VIN; or an Arduino pin).
// reverse:         power and ground swapped: 'error' (default: it has chips that reverse
//                  polarity can destroy), 'warning' (it just works wrongly), 'ok' (a pot).
// required:        pins the part can't work without.
// anyOf:           groups where at least one pin must be connected.
// leds:            [anode, cathode] pairs (checked for direction; `tip` adds the resistor tip).
// twoPin:          a two-legged part that does nothing with both legs on one net.
// sides:           a pushbutton's two sides (each joined inside the button).
// switches:        contacts a switch or key can close.
// analogOut:       outputs only analogRead() can read.
// digital:         pins that need a digital Arduino pin (a Nano's A6/A7 are analog inputs only).
// outputs:         outputs that drive a net like an Arduino pin (74HC595 Q0-Q7).
// i2c / spi:       bus pins that must reach the board's hardware I2C / SPI pins.

const PUSHBUTTON = { sides: [['1.l', '1.r'], ['2.l', '2.r']], switches: [['1.l', '2.l']] };
// A potentiometer is a resistor track: wired either way round it works (it just turns the other way).
const POT = { power: 'VCC', ground: 'GND', reverse: 'ok', required: ['SIG'], analogOut: ['SIG'] };

const SPECS = {
  'wokwi-led': () => ({ leds: [['A', 'C']], required: ['A', 'C'], twoPin: ['A', 'C'], tip: true, digital: ['A', 'C'] }),
  'wokwi-rgb-led': (attrs) => {
    const anode = String(attrs?.common ?? 'cathode') === 'anode';
    return {
      leds: ['R', 'G', 'B'].map((c) => (anode ? ['COM', c] : [c, 'COM'])),
      required: ['COM'], anyOf: [['R', 'G', 'B']], tip: true, digital: ['R', 'G', 'B', 'COM'], common: anode ? 'anode' : 'cathode',
    };
  },
  'wokwi-led-bar-graph': () => ({ leds: Array.from({ length: 10 }, (_, i) => [`A${i + 1}`, `C${i + 1}`]) }),
  'wokwi-resistor': () => ({ twoPin: ['1', '2'] }),
  'wokwi-buzzer': () => ({ required: ['1', '2'], twoPin: ['1', '2'], digital: ['1', '2'] }),
  'wokwi-pushbutton': () => PUSHBUTTON,
  'wokwi-pushbutton-6mm': () => PUSHBUTTON,
  'wokwi-slide-switch': () => ({ required: ['2'], anyOf: [['1', '3']], switches: [['2', '1'], ['2', '3']] }),
  'wokwi-dip-switch-8': () => ({ switches: Array.from({ length: 8 }, (_, i) => [`${i + 1}a`, `${i + 1}b`]) }),
  'wokwi-tilt-switch': () => ({ power: 'VCC', ground: 'GND', reverse: 'warning', required: ['OUT'] }),
  'wokwi-potentiometer': () => POT,
  'wokwi-slide-potentiometer': () => POT,
  'wokwi-analog-joystick': () => ({
    power: 'VCC', ground: 'GND', reverse: 'warning', anyOf: [['VERT', 'HORZ', 'SEL']], analogOut: ['VERT', 'HORZ'], switches: [['SEL', 'GND']],
  }),
  'wokwi-photoresistor-sensor': () => ({ power: 'VCC', ground: 'GND', anyOf: [['AO', 'DO']], analogOut: ['AO'] }),
  'wokwi-ntc-temperature-sensor': () => ({ power: 'VCC', ground: 'GND', reverse: 'warning', required: ['OUT'], analogOut: ['OUT'] }),
  // The HC-SR501 PIR module has a reverse-polarity diode.
  'wokwi-pir-motion-sensor': () => ({ power: 'VCC', ground: 'GND', reverse: 'warning', required: ['OUT'] }),
  'wokwi-hc-sr04': () => ({ power: 'VCC', ground: 'GND', required: ['TRIG', 'ECHO'], digital: ['TRIG', 'ECHO'] }),
  'wokwi-dht22': () => ({ power: 'VCC', ground: 'GND', required: ['SDA'], digital: ['SDA'] }),
  'wokwi-servo': () => ({ power: 'V+', ground: 'GND', required: ['PWM'], digital: ['PWM'] }),
  'wokwi-membrane-keypad': () => ({
    switches: [1, 2, 3, 4].flatMap((r) => [1, 2, 3, 4].map((c) => [`R${r}`, `C${c}`])), digital: ['R1', 'R2', 'R3', 'R4', 'C1', 'C2', 'C3', 'C4'],
  }),
  'wokwi-lcd1602': (attrs) => lcd(attrs),
  'wokwi-lcd2004': (attrs) => lcd(attrs),
  'wokwi-7segment': (attrs) => {
    const digits = Number(attrs?.digits ?? 1);
    const commons = digits === 1 ? ['COM.1', 'COM.2'] : Array.from({ length: digits }, (_, i) => `DIG${i + 1}`);
    return { sevenSeg: { anode: (attrs?.common ?? 'anode') !== 'cathode', commons } };
  },
  'wokwi-ds1307': () => ({ power: '5V', ground: 'GND', required: ['SDA', 'SCL'], i2c: { sda: 'SDA', scl: 'SCL' } }),
  'wokwi-74hc595': () => ({
    power: 'VCC', ground: 'GND', required: ['DS', 'SHCP', 'STCP', 'OE', 'MR'], digital: ['DS', 'SHCP', 'STCP'],
    outputs: ['Q0', 'Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7', 'Q7S'], shiftRegister: true,
  }),
  'board-ssd1306': () => ({ power: 'VCC', ground: 'GND', required: ['SDA', 'SCL'], i2c: { sda: 'SDA', scl: 'SCL' } }),
  'wokwi-tm1637-7segment': () => ({ power: 'VCC', ground: 'GND', required: ['CLK', 'DIO'], digital: ['CLK', 'DIO'] }),
  'wokwi-max7219-matrix': () => ({ power: 'V+', ground: 'GND', required: ['DIN', 'CS', 'CLK'], digital: ['DIN', 'CS', 'CLK'] }),
  // VCC only feeds the module's pull-ups (INPUT_PULLUP does without it); GND is the encoder's common pin.
  'wokwi-ky-040': () => ({ required: ['CLK', 'DT', 'GND'], switches: [['SW', 'GND']] }),
  'board-ili9341-cap-touch': () => ({
    // MISO too: the simulated display answers only when SCK, MOSI and MISO are on the hardware SPI pins.
    power: 'VCC', ground: 'GND', required: ['CS', 'D/C', 'MOSI', 'SCK', 'MISO'], digital: ['CS', 'D/C', 'MOSI', 'SCK'],
    spi: { sck: 'SCK', mosi: 'MOSI', miso: 'MISO' }, i2c: { sda: 'SDA', scl: 'SCL' },   // I2C: the touch controller, if wired
  }),
  'wokwi-microsd-card': () => ({
    power: 'VCC', ground: 'GND', required: ['CS', 'DI', 'DO', 'SCK'], digital: ['CS', 'DI', 'SCK'], spi: { sck: 'SCK', mosi: 'DI', miso: 'DO' },
  }),
  'wokwi-neopixel': () => ({ power: 'VDD', ground: 'VSS', required: ['DIN'], digital: ['DIN'], outputs: ['DOUT'] }),
  'wokwi-led-ring': () => ({ power: 'VCC', ground: 'GND', required: ['DIN'], digital: ['DIN'], outputs: ['DOUT'] }),
  'wokwi-neopixel-matrix': () => ({ power: 'VCC', ground: 'GND', required: ['DIN'], digital: ['DIN'], outputs: ['DOUT'] }),
};

function lcd(attrs) {
  if (attrs?.pins === 'i2c') return { power: 'VCC', ground: 'GND', required: ['SDA', 'SCL'], i2c: { sda: 'SDA', scl: 'SCL' } };
  const data = ['RS', 'E', 'D4', 'D5', 'D6', 'D7'];
  return { power: 'VDD', ground: 'VSS', required: data, digital: data };
}

export const wiringSpec = (type, attrs) => SPECS[type]?.(attrs) ?? null;

// ---------------------------------------------------------------- board pins

// "5V" (5V, 5V.1, 5V.2, IOREF), "3.3V", "VIN", "GND", or null for I/O and other pins.
function railOf(def, pin) {
  if (def.ground.includes(pin)) return 'GND';
  if (!def.power.includes(pin)) return null;
  if (pin === '3.3V' || pin === '3V3') return '3.3V';
  if (pin === 'VIN') return 'VIN';
  return '5V';
}

const isIoPin = (def, pin) => pin in def.pins || pin in def.analogOnly;
const isAnalogPin = (pin) => /^A\d+$/.test(pin);
const isResetPin = (pin) => /^(RESET(\.\d+)?|RUN)$/.test(pin);

// "pin 7", "A0", "5V", "GND" (header numbers dropped).
export function pinLabel(pin) {
  return /^\d+$/.test(pin) ? `pin ${pin}` : pin.replace(/\.\d+$/, '');
}

function analogRange(def) {
  const adc = Object.keys(def.pins).filter((p) => def.pins[p].adc !== undefined && !isAnalogPin(p));
  if (adc.length) return `${adc[0]}–${adc.at(-1)}`;
  const max = Math.max(...boardPinNames(def).filter(isAnalogPin).map((p) => Number(p.slice(1))));
  return `A0–A${max}`;
}

const join = (items, word) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} ${word} ${items.at(-1)}`);
const list = (items) => join(items, 'and');
const listOr = (items) => join(items, 'or');

// ---------------------------------------------------------------- the check

export function checkWiring(diagram) {
  const { board, byId, connections } = parseDiagram(diagram);
  if (!board) return [];
  const def = BOARDS[board.type];
  const B = board.id;
  const c = new Circuit();
  // Words for messages: the logic supply pin and what to call the board.
  const SUPPLY = def.logicVolts === 3.3 ? '3V3' : '5V';
  const BOARD = def.mcu === 'rp2040' ? 'Pico' : 'Arduino';
  const A_BOARD = BOARD === 'Pico' ? 'a Pico' : 'an Arduino';
  const analogPin = (p) => isAnalogPin(p) || def.pins[p]?.adc !== undefined;
  const readsAnalog = def.mcu === 'rp2040' ? 'ADC() only reads' : 'analogRead() only reads';

  // Board: every header pin; aliases are the same pin; each supply rail is one net.
  const railPins = { GND: [], '5V': [], '3.3V': [], VIN: [] };
  for (const pin of boardPinNames(def)) {
    const ep = `${B}:${pin}`;
    c.add(ep);
    const canon = canonicalPin(def, pin);
    if (canon !== pin) c.link(ep, `${B}:${canon}`);
    const rail = railOf(def, pin);
    if (rail) railPins[rail].push(ep);
  }
  for (const eps of Object.values(railPins)) for (const ep of eps.slice(1)) c.link(eps[0], ep);

  // Parts: their pins and the links inside them.
  const parts = [];
  for (const part of byId.values()) {
    if (part === board) continue;
    const pins = partPins(part.type, part.attrs);
    if (!pins) continue;
    for (const pin of pins) c.add(`${part.id}:${pin}`);
    for (const [a, b] of PART_TYPES[part.type].wires ?? []) c.link(`${part.id}:${a}`, `${part.id}:${b}`);
    parts.push({ part, spec: wiringSpec(part.type, part.attrs) ?? {} });
  }
  for (const conn of connections) c.wire(conn[0], conn[1]);

  // What each net holds: rails, Arduino I/O pins, driving outputs, and the endpoints.
  const info = new Map();
  const netInfo = (net) => {
    if (!info.has(net)) info.set(net, { rails: new Set(), io: new Set(), outputs: [], eps: [] });
    return info.get(net);
  };
  for (const ep of c.endpoints()) netInfo(c.net(ep)).eps.push(ep);
  for (const [rail, eps] of Object.entries(railPins)) for (const ep of eps) netInfo(c.net(ep)).rails.add(rail);
  for (const pin of boardPinNames(def)) {
    const canon = canonicalPin(def, pin);
    if (isIoPin(def, canon)) netInfo(c.net(`${B}:${pin}`)).io.add(canon);
  }
  for (const { part, spec } of parts) for (const pin of spec.outputs ?? []) netInfo(c.net(`${part.id}:${pin}`)).outputs.push(`${part.id}:${pin}`);
  const at = (ep) => netInfo(c.net(ep));
  const isPower = (n) => n.rails.has('5V') || n.rails.has('3.3V') || n.rails.has('VIN');
  const isGround = (n) => n.rails.has('GND');
  // Something on the net other than this part's own pins (the part is wired to it).
  const connected = (part, pin) => at(`${part.id}:${pin}`).eps.some((ep) => !ep.startsWith(`${part.id}:`));
  const used = (part) => connections.some((conn) => conn[0].startsWith(`${part.id}:`) || conn[1].startsWith(`${part.id}:`));
  // Endpoints wired in diagram.json (the ones drawn on the canvas) on this pin's net.
  const boardEps = (net, test) => netInfo(net).eps.filter((ep) => ep.startsWith(`${B}:`) && test(ep.slice(B.length + 1)));

  const resistorEdges = [];
  for (const { part } of parts) {
    if (part.type !== 'wokwi-resistor') continue;
    const a = c.net(`${part.id}:1`);
    const b = c.net(`${part.id}:2`);
    if (a !== b) resistorEdges.push([a, b, parseOhms(part.attrs?.value)]);
  }
  // Rails, Arduino pins and driving outputs reachable from a net through resistors.
  const sourcesThroughResistors = (start) => {
    const seen = new Set([start]);
    const queue = [start];
    const found = { gnd: false, power: false, io: false };
    while (queue.length) {
      const net = queue.shift();
      const n = netInfo(net);
      if (isGround(n)) found.gnd = true;
      if (isPower(n)) found.power = true;
      if (n.io.size || n.outputs.length) found.io = true;
      for (const [a, b] of resistorEdges) {
        const next = a === net ? b : b === net ? a : null;
        if (next !== null && !seen.has(next)) { seen.add(next); queue.push(next); }
      }
    }
    return found;
  };

  // Pins to mark: a part's own pins, and the board pins that have a wire (not an unused twin header pin).
  const wired = new Set(connections.flatMap((conn) => [conn[0], conn[1]]));
  const markable = (ep) => !ep.startsWith(`${B}:`) || wired.has(ep);
  const issues = [];
  const add = (level, rule, text, pins = []) => issues.push({ level, rule, text, pins: [...new Set(pins)].filter(markable) });

  // Nets that a switch, button or key joins when closed.
  const switchEdges = [];
  for (const { part, spec } of parts) {
    for (const [a, b] of spec.switches ?? []) switchEdges.push([c.net(`${part.id}:${a}`), c.net(`${part.id}:${b}`), part.id]);
  }
  // Is a rail or an Arduino pin reachable through resistors and other parts' switches (a power switch)?
  const reachesSupply = (start, self) => {
    const seen = new Set([start]);
    const queue = [start];
    while (queue.length) {
      const net = queue.shift();
      const n = netInfo(net);
      if (n.rails.size || n.io.size || n.outputs.length) return true;
      for (const [a, b, owner] of [...resistorEdges, ...switchEdges]) {
        const next = a === net ? b : b === net ? a : null;
        if (next !== null && owner !== self && !seen.has(next)) { seen.add(next); queue.push(next); }
      }
    }
    return false;
  };

  // ---- errors: the supply shorted
  const powerName = (n) => ['5V', '3.3V', 'VIN'].find((r) => n.rails.has(r));
  const shorted = new Set();
  for (const [net, n] of info) {
    if (isGround(n) && isPower(n)) {
      shorted.add(net);
      const path = c.path(railPins[powerName(n)].filter((ep) => c.net(ep) === net), railPins.GND);
      add('error', 'short', `Short circuit: ${powerName(n)} is wired straight to GND. On a real board this cuts the power or damages it.`, path);
    } else if (n.rails.has('3.3V') && (n.rails.has('5V') || n.rails.has('VIN'))) {
      shorted.add(net);
      const other = n.rails.has('5V') ? '5V' : 'VIN';
      add('error', 'short', `Short circuit: 3.3V is wired to ${other}.`, c.path(railPins['3.3V'], railPins[other]));
    }
  }
  // A switch or key that would short the supply when closed.
  for (const { part, spec } of parts) {
    for (const [a, b] of spec.switches ?? []) {
      const na = at(`${part.id}:${a}`);
      const nb = at(`${part.id}:${b}`);
      if (na === nb || shorted.has(c.net(`${part.id}:${a}`)) || shorted.has(c.net(`${part.id}:${b}`))) continue;
      const pg = (isPower(na) && isGround(nb)) || (isGround(na) && isPower(nb));
      if (!pg) continue;
      const verb = part.type === 'wokwi-slide-switch' ? 'Moving' : part.type === 'wokwi-membrane-keypad' ? 'Pressing a key of' : 'Pressing';
      const power = powerName(isPower(na) ? na : nb);
      const powerSide = isPower(na) ? a : b;
      const groundSide = isPower(na) ? b : a;
      add('error', 'switch-short', `${verb} ${part.id} would wire ${power} straight to GND (a short circuit).`, [
        ...c.path(railPins[power], [`${part.id}:${powerSide}`]), ...c.path([`${part.id}:${groundSide}`], railPins.GND),
      ]);
    }
  }

  // ---- supply pins of modules
  const supplyState = (part, pin) => {
    const n = at(`${part.id}:${pin}`);
    if (isPower(n) && isGround(n)) return 'short';
    if (isPower(n)) return 'power';
    if (isGround(n)) return 'ground';
    if (n.io.size || n.outputs.length) return 'io';     // powered from an Arduino pin
    if (reachesSupply(c.net(`${part.id}:${pin}`), part.id)) return 'indirect';   // through a switch or a resistor
    return 'none';
  };
  for (const { part, spec } of parts) {
    if (!spec.power || !used(part)) continue;
    const vcc = supplyState(part, spec.power);
    const gnd = supplyState(part, spec.ground);
    const pv = `${part.id}:${spec.power}`;
    const pg = `${part.id}:${spec.ground}`;
    if (vcc === 'short' || gnd === 'short') continue;
    if (vcc === 'ground' && gnd === 'power') {
      const reverse = spec.reverse ?? 'error';
      const swap = `${spec.power} goes to GND and ${spec.ground} to ${powerName(at(pg))}`;
      if (reverse === 'error') add('error', 'reversed', `${part.id} has its supply reversed: ${swap}. On a real board this can destroy it.`, [pv, pg]);
      if (reverse === 'warning') add('warning', 'reversed', `${part.id} has ${spec.power} and ${spec.ground} swapped (${swap}). Swap them back.`, [pv, pg]);
      continue;
    }
    if (vcc === 'none' && gnd === 'none') {
      add('warning', 'no-power', `${part.id} has no power: connect ${spec.power} to ${SUPPLY} and ${spec.ground} to GND.`, [pv, pg]);
      continue;
    }
    if (vcc === 'none') add('warning', 'no-power', `${part.id} has no power: connect ${spec.power} to ${SUPPLY === '5V' ? '5V (or 3.3V)' : SUPPLY}.`, [pv]);
    if (vcc === 'ground') add('warning', 'no-power', `${part.id}: ${spec.power} goes to GND, so it has no power. Connect ${spec.power} to ${SUPPLY}.`, [pv]);
    if (gnd === 'none') add('warning', 'no-ground', `${part.id}: ${spec.ground} isn't connected. Connect it to GND.`, [pg]);
    if (gnd === 'power') add('warning', 'no-ground', `${part.id}: ${spec.ground} goes to ${powerName(at(pg))}. Connect it to GND.`, [pg]);
  }

  // ---- pins a part needs
  for (const { part, spec } of parts) {
    if (!used(part)) continue;
    const missing = (spec.required ?? []).filter((pin) => !connected(part, pin));
    if (missing.length) {
      add('warning', 'unconnected', `${part.id}: ${list(missing)} ${missing.length === 1 ? "isn't" : "aren't"} connected.`, missing.map((p) => `${part.id}:${p}`));
    }
    for (const group of spec.anyOf ?? []) {
      if (!group.some((pin) => connected(part, pin))) {
        add('warning', 'unconnected', `${part.id}: connect ${listOr(group)} to the ${BOARD}${group.length > 2 ? ' (at least one)' : ''}.`, group.map((p) => `${part.id}:${p}`));
      }
    }
  }

  // ---- two-legged parts with both legs on one net; pushbuttons wired on one side
  for (const { part, spec } of parts) {
    if (spec.twoPin && used(part)) {
      const [a, b] = spec.twoPin;
      if (c.net(`${part.id}:${a}`) === c.net(`${part.id}:${b}`)) {
        add('warning', 'same-net', `${part.id}: both legs are wired to the same point, so it does nothing.`, [`${part.id}:${a}`, `${part.id}:${b}`]);
      }
    }
    if (spec.sides && used(part)) {
      // Wires that end on a side's legs (each side's two legs are joined inside the button).
      const wiresOn = (side) => connections.filter((conn) => side.some((pin) => conn[0] === `${part.id}:${pin}` || conn[1] === `${part.id}:${pin}`)).length;
      const [s1, s2] = spec.sides.map(wiresOn);
      if (c.net(`${part.id}:${spec.sides[0][0]}`) === c.net(`${part.id}:${spec.sides[1][0]}`)) continue;   // both sides joined: never switches
      for (const [mine, other, legs, otherLegs] of [[s1, s2, spec.sides[0], spec.sides[1]], [s2, s1, spec.sides[1], spec.sides[0]]]) {
        if (!mine || other) continue;
        const pins = legs.map((p) => `${part.id}:${p}`).filter((ep) => wired.has(ep));
        if (mine >= 2) {
          add('warning', 'button-side', `${part.id}: both wires are on the same side of the button (${list(legs)} are joined inside it), so pressing it does nothing. Move one wire to ${otherLegs.join(' or ')}.`, pins);
        } else {
          add('warning', 'button-side', `${part.id}: only one side is connected. Wire ${otherLegs.join(' or ')} too, so pressing it connects something.`, pins);
        }
      }
    }
  }

  // ---- LEDs and displays the wrong way round
  const ledProblem = (part, anode, cathode) => {
    if (!connected(part, anode) || !connected(part, cathode)) return null;
    if (c.net(`${part.id}:${anode}`) === c.net(`${part.id}:${cathode}`)) return null;   // same-net reports it
    const a = sourcesThroughResistors(c.net(`${part.id}:${anode}`));
    const k = sourcesThroughResistors(c.net(`${part.id}:${cathode}`));
    const onlyGnd = (s) => s.gnd && !s.power && !s.io;
    const onlyPower = (s) => s.power && !s.gnd && !s.io;
    if (onlyGnd(a) && onlyGnd(k)) return 'both-gnd';
    if (onlyPower(a) && onlyPower(k)) return 'both-power';
    if (onlyGnd(a) || onlyPower(k)) return 'reversed';
    return null;
  };
  for (const { part, spec } of parts) {
    if (!used(part)) continue;
    if (part.type === 'wokwi-rgb-led') {
      const com = `${part.id}:COM`;
      const s = connected(part, 'COM') ? sourcesThroughResistors(c.net(com)) : null;
      if (s && spec.common === 'cathode' && s.power && !s.gnd && !s.io) {
        add('warning', 'led-direction', `${part.id} is a common-cathode RGB LED, but COM goes to ${powerName(at(com)) ?? SUPPLY}, so it never lights. Connect COM to GND, or set "common" to "anode".`, [com]);
        continue;
      }
      if (s && spec.common === 'anode' && s.gnd && !s.power && !s.io) {
        add('warning', 'led-direction', `${part.id} is a common-anode RGB LED, but COM goes to GND, so it never lights. Connect COM to ${SUPPLY}, or set "common" to "cathode".`, [com]);
        continue;
      }
    }
    for (const [anode, cathode] of spec.leds ?? []) {
      if (part.type === 'wokwi-rgb-led') break;   // COM checked above
      const problem = ledProblem(part, anode, cathode);
      const pins = [`${part.id}:${anode}`, `${part.id}:${cathode}`];
      const name = part.type === 'wokwi-led-bar-graph' ? `${part.id} (LED ${anode.slice(1)})` : part.id;
      if (problem === 'reversed') {
        add('warning', 'led-direction', `${name} is the wrong way round: current can't flow from ${anode} to ${cathode}, so it never lights. Swap its legs (${anode} is the longer leg, the anode).`, pins);
      } else if (problem === 'both-gnd' || problem === 'both-power') {
        add('warning', 'led-direction', `${name}: both legs go to ${problem === 'both-gnd' ? 'GND' : SUPPLY}, so it never lights.`, pins);
      }
    }
    if (spec.sevenSeg) {
      const { anode, commons } = spec.sevenSeg;
      for (const pin of commons) {
        if (!connected(part, pin)) continue;
        const s = sourcesThroughResistors(c.net(`${part.id}:${pin}`));
        if (anode && s.gnd && !s.power && !s.io) {
          add('warning', 'led-direction', `${part.id} is a common-anode display, but ${pin} goes to GND, so its segments never light. Connect ${pin} to ${SUPPLY} (or ${A_BOARD} pin), or set "common" to "cathode".`, [`${part.id}:${pin}`]);
        } else if (!anode && s.power && !s.gnd && !s.io) {
          add('warning', 'led-direction', `${part.id} is a common-cathode display, but ${pin} goes to ${SUPPLY}, so its segments never light. Connect ${pin} to GND (or ${A_BOARD} pin), or set "common" to "anode".`, [`${part.id}:${pin}`]);
        }
      }
    }
  }

  // ---- LEDs: the value of the resistor in series (led.mjs has the same sums the simulation uses)
  // The least resistance from a net, through resistors and closed switches, to a net that
  // `accept`s (a supply, an Arduino pin or a driving output): { ohms, n } or null.
  const links = [...resistorEdges, ...switchEdges.map(([a, b]) => [a, b, 0])];
  const nearest = (start, accept) => {
    const best = new Map([[start, 0]]);
    const done = new Set();
    for (;;) {
      let net = null;
      for (const [k, o] of best) if (!done.has(k) && (net === null || o < best.get(net))) net = k;
      if (net === null) return null;
      done.add(net);
      const n = netInfo(net);
      const ohms = best.get(net);
      if (accept(n)) return { ohms, n };
      if (n.rails.size || n.io.size || n.outputs.length) continue;   // a fixed voltage: the current ends there
      for (const [a, b, r] of links) {
        const next = a === net ? b : b === net ? a : null;
        if (next !== null && !done.has(next) && !(best.get(next) <= ohms + r)) best.set(next, ohms + r);
      }
    }
  };
  const drives = (n) => n.io.size > 0 || n.outputs.length > 0;
  // A pin or output HIGH is the board's logic supply (5 V on an Arduino, 3.3 V on a Pico); 5V and VIN are 5 V.
  const logicVolts = def.logicVolts ?? 5;
  const highVolts = (n) => (n.rails.has('3.3V') && !n.rails.has('5V') && !n.rails.has('VIN') && !drives(n) ? 3.3
    : n.rails.has('5V') || n.rails.has('VIN') ? 5 : logicVolts);
  const CHANNEL = { R: 'red', G: 'green', B: 'blue' };
  for (const { part, spec } of parts) {
    if (!spec.leds || !used(part)) continue;
    for (const [anode, cathode] of spec.leds) {
      if (!connected(part, anode) || !connected(part, cathode) || ledProblem(part, anode, cathode)) continue;
      if (c.net(`${part.id}:${anode}`) === c.net(`${part.id}:${cathode}`)) continue;
      const a = nearest(c.net(`${part.id}:${anode}`), (n) => isPower(n) || drives(n));
      const k = nearest(c.net(`${part.id}:${cathode}`), (n) => isGround(n) || drives(n));
      if (!a || !k || !(a.ohms + k.ohms)) continue;     // no resistor: the led-resistor rule covers it
      const rgb = part.type === 'wokwi-rgb-led';
      const channel = rgb ? (spec.common === 'anode' ? cathode : anode) : null;
      const vf = rgb ? RGB_FORWARD_VOLTS[channel] : forwardVolts(part.attrs?.color);
      const ohms = a.ohms + k.ohms;
      const amps = (highVolts(a.n) - vf) / ohms;
      if (!(amps > 0)) continue;
      const name = rgb ? `${part.id} (${CHANNEL[channel]})` : part.type === 'wokwi-led-bar-graph' ? `${part.id} (LED ${anode.slice(1)})` : part.id;
      const pins = [`${part.id}:${anode}`, `${part.id}:${cathode}`];
      const r = formatOhms(ohms);
      if (amps < LED_MIN_AMPS) {
        add('warning', 'led-dark', `${name} won't light: ${r} in series lets only about ${formatAmps(amps)} through it, and an LED needs a few mA. Use a 220 Ω resistor.`, pins);
      } else if (amps < LED_DIM_AMPS) {
        add('tip', 'led-dim', `${name} will be dim: ${r} in series lets only about ${formatAmps(amps)} through it. For full brightness use 220 Ω.`, pins);
      } else if (amps > LED_MAX_AMPS) {
        const what = drives(a.n) || drives(k.n) ? `an LED or ${A_BOARD} pin` : 'an LED';
        add('tip', 'led-current', `${name}: with only ${r} in series about ${formatAmps(amps)} flows through it: fine in the simulator, but more than ${what} should carry (20 mA). Use 220 Ω.`, pins);
      }
    }
  }

  // ---- 74HC595: OE must be low (outputs on) and MR high (not held in reset)
  for (const { part, spec } of parts) {
    if (!spec.shiftRegister || !used(part)) continue;
    const oe = at(`${part.id}:OE`);
    const mr = at(`${part.id}:MR`);
    if (connected(part, 'OE') && isPower(oe) && !isGround(oe)) {
      add('warning', 'shift-register', `${part.id}: OE goes to ${powerName(oe)}, which turns its outputs off. Connect OE to GND.`, [`${part.id}:OE`]);
    }
    if (connected(part, 'MR') && isGround(mr) && !isPower(mr)) {
      add('warning', 'shift-register', `${part.id}: MR goes to GND, which keeps it cleared. Connect MR to ${SUPPLY}.`, [`${part.id}:MR`]);
    }
  }

  // ---- analog outputs on pins analogRead() can't read; a Nano's A6/A7 used as digital pins
  for (const { part, spec } of parts) {
    for (const pin of spec.analogOut ?? []) {
      const n = at(`${part.id}:${pin}`);
      const io = [...n.io];
      if (!io.length || io.some(analogPin)) continue;
      add('warning', 'analog-pin', `${part.id}: ${pin} goes to ${list(io.map(pinLabel))}, but ${readsAnalog} ${analogRange(def)}. Move it to an analog pin.`,
        [`${part.id}:${pin}`, ...boardEps(c.net(`${part.id}:${pin}`), (p) => isIoPin(def, canonicalPin(def, p)))]);
    }
    for (const pin of spec.digital ?? []) {
      const n = at(`${part.id}:${pin}`);
      const only = [...n.io].filter((p) => p in def.analogOnly);
      if (!only.length) continue;
      add('warning', 'analog-only', `${part.id}: ${pin} goes to ${list(only)}, which on the ${def.name} is an analog input only: it can't drive ${pin} or read it with digitalRead(). Use another pin.`,
        [`${part.id}:${pin}`, ...boardEps(c.net(`${part.id}:${pin}`), (p) => p in def.analogOnly)]);
    }
  }

  // ---- I2C and SPI parts on the board's hardware pins
  const busCheck = (part, kind, pins, hw) => {
    const wrong = [];
    const swappedWith = {};
    for (const [role, pin] of Object.entries(pins)) {
      if (!connected(part, pin)) continue;
      const n = at(`${part.id}:${pin}`);
      if (n.io.has(hw[role])) continue;
      wrong.push(pin);
      const other = Object.entries(hw).find(([r, p]) => r !== role && n.io.has(p));
      if (other) swappedWith[pin] = pins[other[0]];
    }
    if (!wrong.length) return;
    const eps = wrong.map((p) => `${part.id}:${p}`);
    // Two lines on each other's pins (and nothing else wrong): name the swap.
    const [x, y] = wrong;
    if (wrong.length === 2 && swappedWith[x] === y && swappedWith[y] === x) {
      add('warning', kind, `${part.id}: ${x} and ${y} are swapped.`, eps);
      return;
    }
    const where = Object.entries(pins).map(([role, pin]) => `${pin} to ${pinLabel(hw[role])}`);
    add('warning', kind, `${part.id}: ${list(wrong)} must go to the ${def.name}'s ${kind === 'i2c' ? 'I2C' : 'SPI'} pins: ${list(where)}.`, eps);
  };
  for (const { part, spec } of parts) {
    if (!used(part)) continue;
    if (spec.i2c && def.i2c) busCheck(part, 'i2c', spec.i2c, def.i2c);
    if (spec.spi && def.spi) busCheck(part, 'spi', spec.spi, def.spi);
  }

  // ---- Arduino pins wired together; RESET held at GND
  for (const [net, n] of info) {
    if (n.io.size >= 2) {
      const pins = [...n.io].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
      add('warning', 'pins-joined', `${list(pins.map(pinLabel))} are wired together: if the sketch makes them outputs, they fight each other.`,
        boardEps(net, (p) => isIoPin(def, canonicalPin(def, p))));
    }
    const resets = boardEps(net, isResetPin);
    if (resets.length && isGround(n)) {
      add('warning', 'reset', `${pinLabel(resets[0].slice(resets[0].indexOf(':') + 1))} is wired to GND: the ${BOARD} stays in reset, so the ${BOARD === 'Pico' ? 'program' : 'sketch'} never runs.`, [...resets, ...c.path(resets, railPins.GND)]);
    }
  }

  // ---- tips: LEDs straight from a pin (or 5V) with no resistor
  const bare = [];
  const barePins = [];
  for (const { part, spec } of parts) {
    if (!spec.tip || !used(part)) continue;
    for (const [anode, cathode] of spec.leds) {
      if (!connected(part, anode) || !connected(part, cathode)) continue;
      if (ledProblem(part, anode, cathode)) continue;
      const a = at(`${part.id}:${anode}`);
      const k = at(`${part.id}:${cathode}`);
      if (c.net(`${part.id}:${anode}`) === c.net(`${part.id}:${cathode}`)) continue;
      const hard = (n) => n.rails.size > 0 || n.io.size > 0 || n.outputs.length > 0;
      if (!hard(a) || !hard(k)) continue;
      const rails = isPower(a) && isGround(k) && !a.io.size && !k.io.size;
      if (rails) {
        add('warning', 'led-resistor', `${part.id} goes straight from ${powerName(a)} to GND with no resistor: on a real board it burns out. Add a resistor (220 Ω) in series.`, [`${part.id}:${anode}`, `${part.id}:${cathode}`]);
      } else {
        if (!bare.includes(part.id)) bare.push(part.id);
        barePins.push(`${part.id}:${anode}`, `${part.id}:${cathode}`);
      }
    }
  }
  if (bare.length) {
    add('tip', 'led-resistor', bare.length === 1
      ? `${bare[0]} has no resistor: fine in the simulator, but on a real board add a 220 Ω resistor in series, or the LED draws more current than the pin is rated for.`
      : `${list(bare)} have no resistors: fine in the simulator, but on a real board give each a 220 Ω resistor in series, or they draw more current than the pins are rated for.`, barePins);
  }

  const order = { error: 0, warning: 1, tip: 2 };
  const seen = new Set();
  return issues
    .filter((i) => (seen.has(i.text) ? false : seen.add(i.text)))
    .sort((x, y) => order[x.level] - order[y.level]);
}

// ---------------------------------------------------------------- nets
// Endpoints joined by wires and internal links. Also remembers each link, so it can
// show the wires that join two pins (a short circuit's path), and the switches.

class Circuit {
  constructor() {
    this.ids = new Map();
    this.parent = [];
    this.adj = new Map();
  }

  add(ep) {
    if (!this.ids.has(ep)) {
      this.ids.set(ep, this.parent.length);
      this.parent.push(this.parent.length);
      this.adj.set(ep, new Set());
    }
    return this.ids.get(ep);
  }

  find(i) {
    while (this.parent[i] !== i) { this.parent[i] = this.parent[this.parent[i]]; i = this.parent[i]; }
    return i;
  }

  link(a, b) {
    const ra = this.find(this.add(a));
    const rb = this.find(this.add(b));
    if (ra !== rb) this.parent[ra] = rb;
    this.adj.get(a).add(b);
    this.adj.get(b).add(a);
  }

  wire(a, b) {
    this.link(a, b);
  }

  endpoints() {
    return this.ids.keys();
  }

  net(ep) {
    const id = this.ids.get(ep);
    return id === undefined ? -1 : this.find(id);
  }

  // The endpoints along the shortest chain of links from any of `from` to any of `to`.
  path(from, to) {
    const goal = new Set(to);
    const prev = new Map();
    const queue = [];
    for (const ep of from) {
      if (!this.adj.has(ep)) continue;
      prev.set(ep, null);
      queue.push(ep);
    }
    while (queue.length) {
      const ep = queue.shift();
      if (goal.has(ep)) {
        const out = [];
        for (let e = ep; e !== null; e = prev.get(e)) out.unshift(e);
        return out;
      }
      for (const next of this.adj.get(ep)) {
        if (!prev.has(next)) { prev.set(next, ep); queue.push(next); }
      }
    }
    return [];
  }
}
