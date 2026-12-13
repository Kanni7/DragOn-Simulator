# Dino Game

A T-rex runner. The game is drawn with U8glib on a 128x64 I2C OLED, the
score is shown on a TM1637 4-digit display (CLK pin 6, DIO pin 5), the
rotary encoder's push switch on pin 3 (interrupt INT1) starts the game and
makes the dino jump, and a buzzer on pin 10 beeps.

**Space** presses the encoder's knob.

## Credits

`Dino.ino` by Ishani and Arijit Sengupta (based on the 30DLIS kit); diagram by
Ami Sung. `TM1637Display.cpp/.h` by avishorp, GNU LGPL 2.1. All used unchanged
from the project zip.
