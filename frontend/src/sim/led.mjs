// How much current an LED draws, and how bright that looks. Shared by the LED
// models (while running) and the wiring check (before running).
//
// The circuit solver works in logic levels, so on its own a resistor of any value
// passes "high" to an LED. Here the LED is a diode with a forward voltage Vf in
// series with whatever drives its legs (netlist source(): a voltage behind a
// resistance):  I = (V_anode - V_cathode - Vf) / (R_anode + R_cathode).
// From a 5 V pin, a red LED gets about 14 mA through 220 Ω, 3 mA through 1 kΩ,
// 0.3 mA through 10 kΩ and 3 µA through 1 MΩ, which looks off.

// Typical forward voltages of 5 mm LEDs (V).
const FORWARD_VOLTS = { red: 2.0, orange: 2.0, yellow: 2.1, green: 2.2, blue: 3.1, white: 3.1, purple: 3.1 };
export const RGB_FORWARD_VOLTS = { R: 2.0, G: 3.1, B: 3.1 };

export const LED_FULL_AMPS = 0.008;      // full brightness from 8 mA (220 Ω from 5 V gives 9–14 mA)
export const LED_DIM_AMPS = 0.001;       // below 1 mA it is clearly dim (the wiring check gives a tip)
export const LED_MIN_AMPS = 10e-6;       // below 10 µA it looks off
export const LED_MAX_AMPS = 0.025;       // above 25 mA: more than an LED or an Arduino pin should carry

export function forwardVolts(color) {
  return FORWARD_VOLTS[String(color ?? 'red').toLowerCase()] ?? 2.0;
}

// Current (A) from the anode's source to the cathode's ({ volts, ohms } or null when floating).
// With no resistance at all it is unlimited (Infinity): the LED is simply fully on.
export function ledCurrent(anode, cathode, vf) {
  if (!anode || !cathode) return 0;
  const drop = anode.volts - cathode.volts - vf;
  if (!(drop > 0)) return 0;
  const ohms = anode.ohms + cathode.ohms;
  return ohms > 0 ? drop / ohms : Infinity;
}

// Brightness 0..1 of an LED carrying `amps` steadily. Light output follows the current,
// and the eye sees roughly its square root, so 1 kΩ still looks fairly bright and 10 kΩ dim.
export function ledBrightness(amps) {
  if (!(amps >= LED_MIN_AMPS)) return 0;
  return Math.min(1, Math.sqrt(amps / LED_FULL_AMPS));
}

// Current through an LED part's anode and cathode pins, from a part context (simulation.mjs).
// A short circuit on either leg (two outputs fighting) leaves it dark, as before.
export function ledAmps(ctx, anode, cathode, vf) {
  if (ctx.level(anode) === 'conflict' || ctx.level(cathode) === 'conflict') return 0;
  return ledCurrent(ctx.source(anode), ctx.source(cathode), vf);
}

// "220 Ω", "4.7 kΩ", "1 MΩ"
export function formatOhms(ohms) {
  const [value, unit] = ohms >= 1e6 ? [ohms / 1e6, 'MΩ'] : ohms >= 1e3 ? [ohms / 1e3, 'kΩ'] : [ohms, 'Ω'];
  return `${Number(value.toPrecision(3))} ${unit}`;
}

// "14 mA", "0.3 mA", "3 µA"
export function formatAmps(amps) {
  const [value, unit] = amps >= 1e-4 ? [amps * 1e3, 'mA'] : [amps * 1e6, 'µA'];
  return `${value >= 10 ? Math.round(value) : Number(value.toFixed(1))} ${unit}`;
}
