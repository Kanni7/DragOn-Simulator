# Mini Piano

Eight push buttons on pins 12, 11, 10, 9, 7, 6, 5 and 4 (with the Arduino's
internal pull-ups) play C4, D4, E4, F4, G4, A4, B4 and C5 on a buzzer on pin 8.
While a button is held, `tone()` plays its note; when none is held, `noTone()`.

Keys **1** to **8** press the buttons.

## Credits

`mini-piano.ino` and `pitches.h`: © 2021 Uri Shaked, MIT License (as stated
in the sketch header). Sketch, `pitches.h` and `diagram.json` are used
unchanged from the project zip.
