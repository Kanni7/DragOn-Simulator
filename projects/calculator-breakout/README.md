# Calculator, Breakout & Icon editor

A small touch-screen operating system on an Arduino Mega: Jim Lee's **lilOS**
(Left Coast libraries). It boots to a home screen with a starry sky and three
apps on the bar at the bottom:

| Icon | App | What it does |
|---|---|---|
| grey calculator | **rpnCalc** | HP-style RPN calculator: `2 Enter 3 +` gives `5.00`; Ln, log, trig, y^x, Sto/Rcl, Fix |
| brick wall | **Breakout** | Drag on the screen to move the paddle; tap to serve |
| yellow pencil | **Icon editor** | Draws 32x32 icons; New / Save / Open buttons at the top |

The red close box at the top left of every app goes back to the home screen.

## Controls

Click (or drag on) the display with the mouse: the simulator passes it to the
display's FT6206 touch controller exactly where you click. Short taps work,
but the firmware only checks the touch screen between drawing and file
operations, so a very quick click while an app is still loading can be missed,
as on the real hardware.

## Circuit

| Part | Pins | Arduino Mega |
|---|---|---|
| 2.8" ILI9341 TFT + FT6206 cap-touch (`lcd1`) | SCK, MOSI, MISO | 52, 51, 50 (hardware SPI) |
| | CS, D/C | 10, 53 |
| | SCL, SDA (touch controller, I2C address 0x38) | 21, 20 |
| microSD card (`sd1`) | SCK, DI, DO, CS | 52, 51, 50, 4 |
| buzzer (`bz1`) | + | 14 |

`diagram.json` is the original from the Wokwi project zip. The board has
`"__fakeRamSize": "65000"`: the program needs about 11 KB of RAM for its global
variables, more than the Mega's 8 KB. The simulator follows the same idea. It
gives the simulated Mega 65 000 bytes of data memory, and the firmware is linked
with its stack at the top of that memory. Arduino's 8 KB size check is raised to
match. Only this project uses it; it would not run on a real Mega without
external RAM.

## The SD card

lilOS loads its icons and app files from the card (`sdcard/` in this folder):

```
system/
  program/              lilOS needs this folder to exist (holds a README from lilOS)
  icons/standard/       OS icons (folder, document, check, cross, new/open/save, ...)
  icons/keyboard/       on-screen keyboard keys
  appFiles/rpnCalc/     rpnCalc.bmp (home screen icon), calc22.bmp
  appFiles/breakout/    breakout.bmp, the three brick bitmaps
  appFiles/iconEdit/    iconEdit.bmp
  images/               (empty; the home screen's lake picture is commented out in homeScr.cpp)
EIcons/                 (empty; the icon editor's scratch files go here)
```

When you press **Run** the simulator builds a 64 MB FAT16 card image from
these files in memory. Writes (the icon editor saves its working file) go to
that in-memory card and are lost when the simulation stops; the files in this
folder never change.

Where the files come from (all MIT licence, © Jim Lee / Left Coast):

| Files | Repository and commit |
|---|---|
| all of `icons/` (63 files) and `program/README.txt` | https://github.com/leftCoast/LC_lilOS `4f6d6934` (2026-10-22), folder `extras/For SD card/System` (the same icons are also in https://github.com/leftCoast/LC_icons) |
| `appFiles/breakout/*` | https://github.com/leftCoast/LCP_breakout `6ea9adbf` (2025-12-18) |
| `appFiles/rpnCalc/*` | https://github.com/leftCoast/LCP_rpnCalc `7dae41d5` (2026-11-20) |
| `appFiles/iconEdit/*` | https://github.com/leftCoast/LCP_iconEdit `56f415f6` (2025-12-08) |

Every file is byte-for-byte the upstream file; `test/calculator.test.mjs`
reads each one back out of the FAT16 image and compares it.

## Why the sketch is a port

The Wokwi project was built against Left Coast library snapshots that are not
published anywhere: the library commits it used are not in the libraries'
GitHub history, and the Arduino Library Manager only has later releases. The old API (`initScreen()`,
`adafruit_1947_Obj.h`, `getPanelFolder()`, app constructors with extra
arguments) does not exist in them. The sketch was ported to the current
libraries with as few changes as possible. Every change is marked `port:` in
the code:

- `Breakout_and_Icon_editor.ino`:
  - The screen is created with `new adafruit_1947()` and `begin()`, then set to portrait.
  - `ADA_1947_SHIELD_SDCS` (SD chip select, pin 4) is defined in the sketch.
  - The file was renamed from `Breakout & Icon editor.ino`, because spaces and `&` are not allowed in sketch names here.
- `ourOSObj.cpp/.h`:
  - `getPanelName()` returns each app's folder name under `/system/appFiles/`.
  - App constructors take only the panel ID.
- `homeScr.cpp/.h`: the icon path comes from lilOS (`getPanelIconPath()`).

The 17 libraries in `libraries/` are the current upstream versions (commits
in `libraries/SOURCES.txt`, all MIT). Three need small fixes to build together:

- `LCP_iconEdit/iconEdit.cpp`:
  - The file filter is rewritten for the current `documentPanel` API: it shows `.BMP` files and folders, and hides macOS `._` files.
  - `getLocalFilePath()` is implemented the way the author's comment in that file describes.
  - The upstream icon editor has not been updated since December 2025, so this app is the least finished of the three.
- `LC_lilOS/library.properties`: `dot_a_linkage` is turned off. As a pre-built archive, some lilOS objects were linked in the wrong order (undefined references).

The Adafruit ILI9341, FT6206, GFX, BusIO and SD libraries come from the Arduino
Library Manager (versions in `project.json`).

## What the simulator models for this project

- **ILI9341 display:** the SPI commands the Adafruit driver uses: address window, memory write, rotation (MADCTL), invert, display on/off, scrolling. Display reads are not modelled.
- **FT6206 touch controller:** I2C 0x38, one touch point. It reports coordinates in the panel's native orientation, which the library flips for portrait.
- **microSD card:** SPI-mode SDHC card with commands 0, 8, 9, 10, 13, 17, 24, 55, 58 and ACMD 41 (single-block reads and writes).

## Credits

Libraries, apps and icons by Jim Lee (Left Coast LLC), MIT licence. Original
Wokwi project: https://wokwi.com/projects/320027251914572370 (from the project
zip supplied for this workspace). The sketch files do not state a licence.
