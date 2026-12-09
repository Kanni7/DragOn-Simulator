// Registry of part types the simulator understands.
// `pins` validates diagram connections; `model` adds behaviour; `wires` are
// pins joined inside the part; `resistor` marks a resistive link (its ohms
// come from the part's "value" attribute).

import { Led, PushButton, Buzzer, Servo, Keypad } from './basic.mjs';
import { Lcd1602, Lcd2004 } from './lcd1602.mjs';
import { SevenSegment } from './sevenseg.mjs';
import { Ds1307 } from './ds1307.mjs';
import { ShiftRegister595 } from './hc595.mjs';
import { Ssd1306, Tm1637, Max7219Matrix, Ky040 } from './displays.mjs';
import { Ili9341CapTouch, MicroSdCard } from './tft.mjs';
import {
  Potentiometer, SlidePotentiometer, AnalogJoystick, SlideSwitch, DipSwitch8, TiltSwitch,
  Photoresistor, NtcTemperature, PirMotion, Ultrasonic, Dht22,
} from './inputs.mjs';
import { RgbLed, LedBarGraph, NeoPixel, NeoPixelRing, NeoPixelMatrix } from './outputs.mjs';

export const PART_TYPES = {
  'wokwi-led': { pins: Led.pins, model: Led, kind: 'led' },
  'wokwi-rgb-led': { pins: RgbLed.pins, model: RgbLed },
  'wokwi-led-bar-graph': { pins: LedBarGraph.pins, model: LedBarGraph },
  'wokwi-resistor': { pins: ['1', '2'], resistor: ['1', '2'] },
  'wokwi-pushbutton': { pins: PushButton.pins, wires: PushButton.wires, model: PushButton },
  'wokwi-pushbutton-6mm': { pins: PushButton.pins, wires: PushButton.wires, model: PushButton },
  'wokwi-slide-switch': { pins: SlideSwitch.pins, model: SlideSwitch },
  'wokwi-dip-switch-8': { pins: DipSwitch8.pins, model: DipSwitch8 },
  'wokwi-tilt-switch': { pins: TiltSwitch.pins, model: TiltSwitch },
  'wokwi-potentiometer': { pins: Potentiometer.pins, model: Potentiometer },
  'wokwi-slide-potentiometer': { pins: SlidePotentiometer.pins, model: SlidePotentiometer },
  'wokwi-analog-joystick': { pins: AnalogJoystick.pins, model: AnalogJoystick },
  'wokwi-photoresistor-sensor': { pins: Photoresistor.pins, model: Photoresistor },
  'wokwi-ntc-temperature-sensor': { pins: NtcTemperature.pins, model: NtcTemperature },
  'wokwi-pir-motion-sensor': { pins: PirMotion.pins, model: PirMotion },
  'wokwi-hc-sr04': { pins: Ultrasonic.pins, model: Ultrasonic },
  'wokwi-dht22': { pins: Dht22.pins, model: Dht22 },
  'wokwi-buzzer': { pins: Buzzer.pins, model: Buzzer },
  'wokwi-servo': { pins: Servo.pins, model: Servo },
  'wokwi-membrane-keypad': { pins: Keypad.pins, model: Keypad },
  'wokwi-lcd1602': { pins: Lcd1602.pins, model: Lcd1602 },
  'wokwi-lcd2004': { pins: Lcd2004.pins, model: Lcd2004 },
  'wokwi-7segment': { pins: SevenSegment.pinsFor, model: SevenSegment },
  'wokwi-ds1307': { pins: Ds1307.pins, model: Ds1307 },
  'wokwi-74hc595': { pins: ShiftRegister595.pins, model: ShiftRegister595 },
  'board-ssd1306': { pins: Ssd1306.pins, model: Ssd1306 },
  'wokwi-tm1637-7segment': { pins: Tm1637.pins, model: Tm1637 },
  'wokwi-max7219-matrix': { pins: Max7219Matrix.pins, wires: Max7219Matrix.wires, model: Max7219Matrix },
  'wokwi-ky-040': { pins: Ky040.pins, model: Ky040 },
  'board-ili9341-cap-touch': { pins: Ili9341CapTouch.pins, model: Ili9341CapTouch },
  'wokwi-microsd-card': { pins: MicroSdCard.pins, model: MicroSdCard },
  'wokwi-neopixel': { pins: NeoPixel.pins, model: NeoPixel },
  'wokwi-led-ring': { pins: NeoPixelRing.pins, model: NeoPixelRing },
  'wokwi-neopixel-matrix': { pins: NeoPixelMatrix.pins, model: NeoPixelMatrix },
};

export function partPins(type, attrs) {
  const spec = PART_TYPES[type];
  if (!spec) return null;
  return typeof spec.pins === 'function' ? spec.pins(attrs) : spec.pins;
}
