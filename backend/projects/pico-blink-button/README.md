# Pico: blink and button

A Raspberry Pi Pico running **MicroPython**. Nothing is compiled: the simulated Pico runs the official
MicroPython firmware, and `main.py` starts when you press ▶, as it would on a real Pico.

- The Pico's own LED (GP25) and the red LED on GP16 take turns every half second.
- The button joins GP15 to GND, so with `Pin.PULL_UP` it reads `0` while pressed. Each press is printed.
- Ctrl+C in the Serial Monitor's input box stops the program. Then type Python at the `>>>` prompt,
  for example `red.on()` or `print(presses)`.

Try it: change `500` to blink faster, or move the LED's wire to another GP pin and change `Pin(16, …)`.
