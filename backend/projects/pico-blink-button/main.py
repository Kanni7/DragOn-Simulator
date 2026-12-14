# Raspberry Pi Pico, MicroPython: the Pico's own LED and a red LED take turns
# every half second, and each press of the button is counted.
from machine import Pin
import time

led = Pin(25, Pin.OUT)                  # the LED on the Pico itself
red = Pin(16, Pin.OUT)                  # the red LED in the circuit (through 220 ohms)
button = Pin(15, Pin.IN, Pin.PULL_UP)   # reads 0 while pressed: it joins GP15 to GND

print("Hello from MicroPython on the Pico!")
presses = 0
was_pressed = False
next_blink = time.ticks_ms()

while True:
    now = time.ticks_ms()
    if time.ticks_diff(now, next_blink) >= 0:
        led.toggle()
        red.value(not led.value())      # the two LEDs take turns
        next_blink = time.ticks_add(next_blink, 500)

    pressed = button.value() == 0
    if pressed and not was_pressed:
        presses += 1
        print("Button pressed", presses, "times")
    was_pressed = pressed
    time.sleep_ms(10)
