# Raspberry Pi Pico firmware

The simulator's Raspberry Pi Pico runs these two files on rp2040js, unchanged. Nothing is compiled.

| File | What it is | Source | Licence |
|---|---|---|---|
| `micropython-rpi-pico-v1.29.0.uf2` | MicroPython v1.29.0 for the Raspberry Pi Pico (official build of 24 Aug 2026) | https://micropython.org/download/RPI_PICO/ | MIT (`LICENSE-micropython.txt`); the firmware also contains the Pico SDK, TinyUSB and littlefs, which are BSD/MIT-licensed |
| `rp2040-bootrom-b1.bin` | The RP2040's 16 KB boot ROM, revision B1 | built from https://github.com/raspberrypi/pico-bootrom-rp2040 (revision 00a4a19); taken from rp2040js's `demo/bootrom.ts` (https://github.com/wokwi/rp2040js) and written out as binary | BSD-3-Clause (`LICENSE-pico-bootrom.txt`), **except** its floating-point library: see below |

SHA-256:

```
90b31e108faedfa6bbcfcc33ba05dac61e645108cfbbdc385f8dafc71fde44ae  rp2040-bootrom-b1.bin
e1160e602e277d85920adb5fe741435edccba9ba6ecadc85fdab75252eeff4e9  micropython-rpi-pico-v1.29.0.uf2
```

## Licence question to settle before publishing (CTO-17.3)

The boot ROM's floating-point routines (`bootrom/mufplib.S` and `mufplib-double.S`, by Mark Owen)
are licensed "solely on a Raspberry Pi RP2040 device", or under GPLv2 from their author. A
simulator is not an RP2040 device, so publishing the simulator with this file would rely on the
GPLv2 option: ship the ROM's source with it, or a link to it (the repository above). The ROM
runs inside the emulator as a separate program, not linked with the simulator's own code.
rp2040js itself ships the same ROM in its demo. This needs to be confirmed before the Pico goes
into a public build.

## Updating MicroPython

Download the new `RPI_PICO-*.uf2` from the MicroPython page, check its SHA-256, replace the file and
change `PICO_FIRMWARE` in `frontend/web/main.mjs` and the file name in `test/pico.test.mjs`.
