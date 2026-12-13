# 32x32 LED Matrix Tunnel

Four modules of four MAX7219 8x8 LED matrices make a 32x32 display. They are
chained in a zig-zag ("boustrophedon"): rows 2 and 4 are mounted upside down,
and the sketch sends their data reversed to match. The Arduino Mega draws
concentric rings into a frame buffer and shifts it out with `shiftOut()` on
pins 13 (CLK), 11 (DIN) and 10 (CS).

## Credits

`mega-7219-matrix-tunnel.ino` and `diagram.json` by sutaburosu, used unchanged
from the project zip. The files don't state a licence.
