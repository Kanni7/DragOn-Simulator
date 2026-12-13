# Simon Says Game with Score

Repeat the growing sequence of colors and notes. Every round adds one more
color. The two-digit display shows your score; a mistake plays a "wah-wah"
sound, shows `--` and starts a new game. The final score is also printed to
the serial monitor.

## How to play

Press Run, watch the sequence, then repeat it by clicking the buttons or
pressing the keys 1 (red), 2 (green), 3 (blue), 4 (yellow).

## Connections

| Part | Arduino pin |
|---|---|
| Red / green / blue / yellow LED | 12 / 11 / 10 / 9 |
| Red / green / blue / yellow button (other side to GND) | 5 / 4 / 3 / 2 |
| Buzzer | 8 |
| 74HC595 DS (data) | A0 |
| 74HC595 STCP (latch) | A1 |
| 74HC595 SHCP (clock) | A2 |

The two 74HC595 shift registers are chained (Q7S of the first to DS of the
second) and drive two common-anode 7-segment digits: the first chip shows
the tens, the second the ones. A3 is left unconnected: it seeds the random
number generator.

Sketch: Copyright (C) 2022, Uri Shaked, MIT License.
