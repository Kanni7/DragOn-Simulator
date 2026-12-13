// Plays each example project the way a person would and checks what the
// circuit shows: LEDs, tones, LCD text, servo angle, 7-segment digits.
// The sketches are the unmodified upstream sources in backend/projects/.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildProject, start, runUntil, click, near } from './helpers.mjs';

// ---------------------------------------------------------------- Simon
// True if `list` contains `expected` as a contiguous run (2% pitch tolerance).
function hasRun(list, expected) {
  for (let i = 0; i + expected.length <= list.length; i++) {
    if (expected.every((hz, j) => near(list[i + j], hz, hz * 0.02))) return true;
  }
  return false;
}

test('Simon (with score): sequence, input, level-up, score on the 74HC595 display, game over', async (t) => {
  const build = await buildProject(t, 'simon-with-score');
  const { sim, events } = start(build);
  const buzzer = sim.part('buzzer');
  const win = sim.clockHz * 0.03;
  const score = () => sim.part('sevseg1').read(win).text + sim.part('sevseg2').read(win).text;
  const tonesSince = (ms) => buzzer.tones.filter((x) => x.timeMs >= ms).map((x) => x.frequency);
  const buttonOf = { 'led-red': 'btn-red', 'led-green': 'btn-green', 'led-blue': 'btn-blue', 'led-yellow': 'btn-yellow' };
  // ledPins {9, 10, 11, 12} play {G3, C4, E4, G5}; the original diagram wires them to yellow, blue, green, red.
  const toneOf = { 'led-yellow': 196, 'led-blue': 262, 'led-green': 330, 'led-red': 784 };

  const sequence = [];
  for (let round = 1; round <= 3; round++) {
    const seen = [];
    const from = events.leds.length;
    runUntil(sim, () => {
      for (const e of events.leds.slice(from).filter((x) => x.on).slice(seen.length)) {
        seen.push(e.id);
        sim.runFor(30);
        const hz = buzzer.frequency();
        assert.ok(near(hz, toneOf[e.id], toneOf[e.id] * 0.02), `${e.id} should sound ~${toneOf[e.id]} Hz, got ${hz.toFixed(1)}`);
      }
      return seen.length === round && !events.leds.at(-1).on;
    }, 5000, `round ${round} sequence`);
    assert.equal(score(), ` ${round - 1}`, `score shows ${round - 1} during round ${round}`);
    assert.deepEqual(seen.slice(0, sequence.length), sequence, 'earlier colors repeat in order');
    sequence.push(seen.at(-1));
    t.diagnostic(`round ${round}: ${seen.join(' ')} (score "${score()}")`);
    if (round === 3) break;

    const pressedAt = sim.timeMs;
    const lit = events.leds.length;
    for (const led of sequence) click(sim, buttonOf[led], 60, 400);
    assert.deepEqual(events.leds.slice(lit).filter((x) => x.on).map((x) => x.id), sequence, 'pressed buttons light their LEDs');
    runUntil(sim, () => hasRun(tonesSince(pressedAt), [330, 392, 659, 523, 587, 784]), 3000, 'level-up jingle');
  }

  // Round 3: a wrong color -> serial score 2, wah-wah, "--", then a new game at 0.
  const wrongAt = sim.timeMs;
  const wrong = Object.keys(buttonOf).find((led) => led !== sequence[0]);
  click(sim, buttonOf[wrong], 60, 100);
  runUntil(sim, () => events.serial.includes('Game over! your score: 2\r\n'), 3000, 'game over message');
  runUntil(sim, () => hasRun(tonesSince(wrongAt), [622, 587, 554]), 3000, 'game-over sound');
  runUntil(sim, () => score() === '--', 4000, 'dashes on the display');
  const from = events.leds.length;
  runUntil(sim, () => score() === ' 0', 2000, 'score back to 0');
  runUntil(sim, () => events.leds.slice(from).some((x) => x.on), 4000, 'new game: first flash');
});

test('74HC595: two chained chips receive their own byte of the 16 shifted bits', async (t) => {
  const build = await buildProject(t, 'simon-with-score');
  const { sim } = start(build);
  const tens = sim.part('sr1');
  const ones = sim.part('sr2');
  sim.runFor(5);   // setup() + first displayScore(): sendScore(0xff, digitTable[0])
  assert.equal(tens.state().latch, 0xff, 'tens chip holds the blank pattern');
  assert.equal(ones.state().latch, 0b11000000, 'ones chip holds the digit 0 pattern');
  assert.equal(sim.part('sevseg2').read(sim.clockHz * 0.002).text, '0');
});

// ---------------------------------------------------------------- Electronic Safe
test('Electronic Safe: set a code, lock, reject a wrong code, unlock with the right one', async (t) => {
  const build = await buildProject(t, 'electronic-safe');
  const { sim } = start(build);
  const lcd = sim.part('lcd');
  const servo = sim.part('servo');
  const key = (k) => click(sim, 'keypad', 80, 80, { key: k });
  const type = (keys) => [...keys].forEach(key);
  // Keypad.getKey() only reports slot 0, so a key pressed within ~20 ms of a
  // new screen (before the previous key's release is scanned) is ignored, as
  // on real hardware. Like a person, read the screen before typing.
  const read = () => sim.runFor(300);
  const angle = (deg) => near(servo.angle, deg, 1);

  runUntil(sim, () => lcd.text()[1] === 'ArduinoSafe v1.0', 4000, 'startup message');
  assert.equal(lcd.text()[0], '    Welcome!    ');
  assert.ok(angle(90), `a new safe starts unlocked (servo ${servo.angle})`);

  // Row 0: unlocked icon, " # to lock" from column 2, unlocked icon in column 15.
  runUntil(sim, () => /^\{1\}  # to lock {3}\{1\}$/.test(lcd.text()[0]), 2000, 'unlocked screen');
  // Custom characters 0 (locked) and 1 (unlocked) from icons.cpp.
  assert.deepEqual([...lcd.cgram.slice(0, 7)], [0b01110, 0b10001, 0b10001, 0b11111, 0b11011, 0b11011, 0b11111]);
  assert.deepEqual([...lcd.cgram.slice(8, 15)], [0b01110, 0b10000, 0b10000, 0b11111, 0b11011, 0b11011, 0b11111]);

  key('#');
  runUntil(sim, () => lcd.text()[0].startsWith('Enter new code:'), 1000, 'new code prompt');
  assert.equal(lcd.text()[1], '     [____]     ');
  type('123');
  assert.equal(lcd.text()[1], '     [***_]     ', 'digits are masked');
  key('4');   // the 4th digit moves straight on to the confirmation
  assert.equal(lcd.text()[0], 'Confirm new code');
  assert.equal(lcd.text()[1], '     [____]     ');
  type('1234');
  runUntil(sim, () => angle(20), 1500, 'servo to lock position');
  runUntil(sim, () => lcd.text()[0] === '{0} Safe Locked! {0}', 3000, 'locked screen');
  read();
  type('0000');
  runUntil(sim, () => lcd.text()[0].startsWith('Access Denied!'), 4000, 'access denied');
  assert.ok(angle(20), 'stays locked after a wrong code');
  runUntil(sim, () => lcd.text()[0] === '{0} Safe Locked! {0}', 15000, 'locked screen again');
  read();
  type('1234');
  runUntil(sim, () => lcd.text()[0].includes('Unlocked!'), 4000, 'unlocked message');
  runUntil(sim, () => angle(90), 2000, 'servo to unlock position');
  const eeprom = sim.mcu.eepromBackend.memory;
  assert.deepEqual([...eeprom.slice(0, 6)], [0, 4, ...[...'1234'].map((c) => c.charCodeAt(0))], 'code and state in EEPROM');
});

// ---------------------------------------------------------------- Alarm Clock
// SevSeg draws letters with its uppercase table, so " on" shows as " 0n",
// " off" as " 0FF", and '*' as a degree-like glyph (segments A B F G).
test('Alarm Clock: shows RTC time, sets the hour, rings at alarm time, snoozes, stops', async (t) => {
  const build = await buildProject(t, 'alarm-clock');
  const { sim } = start(build, { rtcStartTime: new Date(2026, 11, 7, 12, 34, 40) });
  const rtc = sim.part('ds1307');
  // Alarm settings live in the DS1307's RAM (addresses 0-2): enabled, 13:45.
  rtc.nvram(0, 1); rtc.nvram(1, 13); rtc.nvram(2, 45);
  const sevseg = sim.part('7segment');
  const display = () => sevseg.read(sim.clockHz * 0.05);
  const buzzer = sim.part('buzzer1');

  sim.runFor(300);
  assert.equal(display().text, '1234');
  const colons = new Set();
  for (let i = 0; i < 25; i++) { sim.runFor(100); colons.add(display().colon); }
  assert.deepEqual([...colons].sort(), [false, true], 'colon blinks with the seconds');

  click(sim, 'pushbutton1', 150, 200);
  assert.equal(display().text, '1334', 'hour button advances the hour');
  click(sim, 'pushbutton2', 150, 200);
  assert.equal(display().text, '1335', 'minute button advances the minute');
  assert.equal(new Date(rtc.nowMs()).getUTCMinutes(), 35, 'new time is written to the RTC');
  rtc.setTime({ year: 2026, month: 12, day: 7, hour: 13, minute: 30, second: 0 });
  sim.runFor(100);
  assert.equal(display().text, '1330');

  // Alarm button toggles the alarm: off, then on (+ shows the alarm time).
  click(sim, 'pushbutton3', 150, 100);
  assert.equal(display().text, ' 0FF');
  assert.equal(rtc.nvram(0), 0, 'alarm state saved in RTC RAM');
  runUntil(sim, () => display().text === '1330', 2000, 'back to the clock');
  click(sim, 'pushbutton3', 150, 100);
  assert.equal(display().text, ' 0n ');
  runUntil(sim, () => display().text === '1345', 2000, 'alarm time shown');
  runUntil(sim, () => display().text === '1330', 4000, 'back to the clock');

  // 13:44:57 -> 13:45:00: the alarm rings, alternating 500 / 800 Hz.
  rtc.setTime({ year: 2026, month: 12, day: 7, hour: 13, minute: 44, second: 57 });
  const ringAt = sim.timeMs;
  runUntil(sim, () => buzzer.frequency() > 0, 5000, 'alarm to ring');
  sim.runFor(1300);
  assert.equal(display().text, '1345');
  const ring = buzzer.tones.filter((x) => x.timeMs >= ringAt).map((x) => x.frequency);
  assert.ok(near(ring[0], 500, 10) && near(ring[1], 800, 16) && near(ring[2], 500, 10), `alarm tones ${ring}`);

  // Short press: snooze. "****" for 0.5 s, the buzzer stops, then the clock.
  click(sim, 'pushbutton3', 150, 60);
  assert.equal(display().text, '°°°°');
  assert.equal(buzzer.frequency(), 0, 'buzzer silent while snoozed');
  runUntil(sim, () => display().text === '1345', 1000, 'clock after snooze');
  sim.runFor(3000);
  assert.equal(buzzer.frequency(), 0, 'still snoozed');

  // Toggling the alarm off and on during 13:45 re-arms it, so it rings again.
  click(sim, 'pushbutton3', 150, 100);
  assert.equal(display().text, ' 0FF');
  runUntil(sim, () => display().text === '1345', 2000, 'clock');
  click(sim, 'pushbutton3', 150, 100);
  assert.equal(display().text, ' 0n ');
  runUntil(sim, () => buzzer.frequency() > 0, 5000, 'alarm rings again');

  // Long press (held past the 1 s repeat delay): stops the alarm for good.
  click(sim, 'pushbutton3', 1300, 100);
  assert.equal(display().text, '1345');
  sim.runFor(3000);
  assert.equal(buzzer.frequency(), 0, 'alarm stopped');
  assert.equal(display().text, '1345');
});
