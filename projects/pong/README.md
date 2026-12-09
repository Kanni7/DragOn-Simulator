# Pong

A Pong game on a 128x64 I2C OLED (SSD1306, address 0x3C) driven by the
Adafruit SSD1306 and GFX libraries. The Arduino Nano plays the left paddle;
you play the right one with two buttons on pins 2 (up) and 3 (down). A buzzer
on pin 11 (through a 1 kΩ resistor) clicks on every bounce. First to 9 wins.

**Up arrow** / **Down arrow** press the buttons.

## Credits

`pong.ino` by Maverick (https://notabug.org/Maverick/WokwiPong), based on
Arduino Pong by eholk (https://github.com/eholk/Arduino-Pong). Used unchanged
from the project zip; the files don't state a licence.
