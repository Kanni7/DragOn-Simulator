# 32 Servos Dancing (ServoOverdone)

An Arduino Mega drives 32 hobby servos with the standard `Servo` library.
Servo *i* is attached to pin 22 + *i*, so pins 22 to 53 (the Mega's double
header) are all used. The servos sit on a circle around the board.

The sketch loops through four sequences:

1. **Random**: every servo jumps to a random angle, 15 times.
2. **Sweep**: all horns turn together from 0° to 180° and back, three times.
3. **Wave**: a bump travels around the ring six times.
4. **Compass**: two horns form a needle with a tail opposite; the needle
   swings left and right and settles.

The `Servo` library can drive 12 servos per 16-bit timer. With 32 servos it
uses timers 5, 1 and 3 of the ATmega2560.

## Credits

`ServoOverdone.ino` by Koepel (version 2, 15 August 2021), public domain,
used unchanged. `diagram.json` is the original from the Wokwi project zip
(made by the sketch's own `GenerateDiagram()` function).
