# REL Simulator

A local, Wokwi-style Arduino simulator that runs on Windows. Code editor on
the left, circuit on the right: press ▶ and play with the circuit. Click
buttons and keypads, watch LEDs, LCDs, 7-segment displays and servos, hear the
buzzer, and use the serial monitor. Code is compiled locally with arduino-cli.
The firmware runs in the browser on [avr8js](https://github.com/wokwi/avr8js).
The **Raspberry Pi Pico** runs MicroPython instead, on [rp2040js](https://github.com/wokwi/rp2040js)
(see [Raspberry Pi Pico](#raspberry-pi-pico-micropython)).
Nothing talks to an online service once dependencies are installed.

Built only from open-source components, public datasheets and MIT-licensed
example code. No Wokwi site code is used.

Besides the example projects there is an **open world (sandbox)**: start a
blank project on an Uno, Nano, Mega or Raspberry Pi Pico, add any of 40+ parts, wire them, write
your own sketch and run it. Your projects are saved on this computer in
`backend/my-projects/` (see [Open world](#open-world-your-own-projects)). A project can
also be programmed by **dragging blocks** instead of typing C++: the Arduino code
is made from the blocks and shown next to them (see [Blocks](#blocks-drag-and-drop-programming)).

![Simon with score: game over, "--" on the score display, serial monitor open](docs/screenshots/simon-with-score.png)

## Projects

| Project | Parts | Source |
|---|---|---|
| Simon Says Game (with score) | Uno, 4 LEDs, 4 buttons, buzzer, 2× 7-segment digit, 2× 74HC595 | sketch supplied from the featured project (header: © 2022 Uri Shaked, MIT); `pitches.h` from [good-arduino-code/simon](https://github.com/wokwi/good-arduino-code/tree/2ddb70b/content/simon), MIT |
| Electronic Safe | Uno, 16x2 LCD, 4x4 keypad, servo, EEPROM | [good-arduino-code/electronic-safe](https://github.com/wokwi/good-arduino-code/tree/2ddb70b/content/electronic-safe), MIT, Uri Shaked |
| Alarm Clock with RTC | Uno, 4-digit 7-segment, 3 buttons, buzzer, DS1307 | [good-arduino-code/alarm-clock](https://github.com/wokwi/good-arduino-code/tree/2ddb70b/content/alarm-clock), MIT, Uri Shaked |
| 32 Servos Dancing (ServoOverdone) | Mega 2560, 32 servos | `ServoOverdone.ino` by Koepel, public domain; sketch and `diagram.json` from the Wokwi project zip supplied by Kanishk |
| Mini Piano | Uno, 8 buttons, buzzer | Wokwi project zip supplied by Kanishk; © 2021 Uri Shaked, MIT |
| 32x32 LED Matrix Tunnel | Mega 2560, 4× MAX7219 4-unit matrix modules (16 MAX7219s) | Wokwi project zip; sutaburosu (licence not stated) |
| Pong | Nano, 128x64 SSD1306 I2C OLED, 2 buttons, buzzer + resistor | Wokwi project zip; Maverick, based on eholk's Arduino Pong (licence not stated) |
| Dino Game | Uno, 128x64 I2C OLED (U8glib SH1106 driver), TM1637 4-digit display, KY-040 encoder, buzzer | Wokwi project zip; Ishani and Arijit Sengupta; `TM1637Display` by avishorp, LGPL-2.1 |
| Calculator, Breakout & Icon editor | Mega 2560 (65 KB "fake RAM"), 2.8" ILI9341 TFT + FT6206 cap-touch, microSD card, buzzer | Wokwi project zip; Jim Lee (Left Coast) lilOS, apps and icons, MIT. Sketch ported to the current Left Coast libraries ([details](backend/projects/calculator-breakout/README.md)) |
| Pico: blink and button (MicroPython) | Raspberry Pi Pico, LED + resistor, button | own example |
| Blink | Uno, LED | own example |

The sketch files are byte-for-byte the upstream files, with one exception:
`electronic-safe.ino` line 24 has a stray `.` after a comment (`*/.`), so it
doesn't compile as published. That one character is removed (recorded in its
`project.json`). The Alarm Clock's `Button.h/.cpp` come from
[wokwi/Button](https://github.com/wokwi/Button) (repeat branch, a5250c2, MIT),
the version with `set_repeat()` that the sketch needs. Each folder keeps the
upstream `LICENSE`, and the Safe and Alarm Clock keep their upstream
`README.md` (shown in the Description tab). The Simon sketch is used exactly as
supplied. Simon, Alarm Clock and 32 Servos use the original `diagram.json` from the
Wokwi project zips Kanishk supplied (`WS3-DragOn-Simulator/reference/Wokwi/`), so the circuits are laid out and wired
exactly as on the site. The only change: the Alarm Clock's three buttons got keyboard
keys (`"key": "h"`, `"m"`, `"a"`), which the original file doesn't have.

## Folders

The code is split into a **frontend** (what runs in the browser) and a **backend** (what compiles
sketches and serves the projects). One `package.json` at the top installs and runs both; the
`npm run` commands below work from this folder as before.

```
frontend/          runs in the browser
  web/             the page: index.html, UI modules, styles; bundled to web/dist/ by npm run build;
                   features.html, the features & updates page (one self-contained file);
                   firmware/pico/, the Pico's MicroPython firmware and boot ROM (with their licences)
  src/             the simulator (sim/: AVR, RP2040, netlist, part models), the blocks (blocks/), the firmware fingerprint
  scripts/         build the page and the online demo; the browser checks
  site/            the online demo, written by npm run build:static (git-ignored)
backend/           compiles sketches and serves the projects
  server/          local server (server.mjs), online compiler (compile-service.mjs), arduino-cli wrapper
  scripts/         set up arduino-cli, build the online demo's firmware, warm the compiler image
  projects/        the example projects
  prebuilt/        firmware built in advance for the online demo
  my-projects/     your own sandbox projects (git-ignored)
  Dockerfile       the online compiler's image (Render)
test/              node tests: compile with the backend, run on the frontend's simulator
docs/              screenshots and the comparison page
```

The two halves share a little code: the backend's scripts use `frontend/web/catalog.mjs` (boards
and the new-project sketch) and `frontend/src/` (blocks → code, the firmware fingerprint), and the
static build reads the example projects through `backend/server/projects.mjs`.

## Setup (Windows)

Needs Node.js 20 or newer (tested with 24.14) and git.

```powershell
winget install --id ArduinoSA.CLI --exact   # Arduino CLI (one time)
npm install
npm run setup:arduino                       # AVR core 1.8.8 + the libraries the projects use
```

If `arduino-cli` isn't on PATH in a new terminal, the server also looks in
`C:\Program Files\Arduino CLI\`, or you can set `ARDUINO_CLI` to the full path.

Libraries installed by `setup:arduino` (pinned, from the projects' `project.json`):
Adafruit BusIO 1.17.4, Adafruit FT6206 Library 1.1.1, Adafruit GFX Library 2.0.0,
Adafruit ILI9341 1.7.1, Adafruit SSD1306 2.5.18, Keypad 3.1.1, LiquidCrystal 1.0.7,
RTClib 2.1.4, SD 1.3.0, Servo 1.3.0, SevSeg 3.7.0, U8glib 1.19.1; and for the
sandbox's parts: LiquidCrystal I2C 1.1.2, DHT sensor library 1.4.7, Adafruit
Unified Sensor 1.1.15, Adafruit NeoPixel 1.15.6. The Calculator
project also brings its own Left Coast libraries in `backend/projects/calculator-breakout/libraries/`.

## Run

```powershell
npm start
```

Open http://127.0.0.1:5175 and pick a project in the drop-down at the top
right (or open `http://127.0.0.1:5175/#electronic-safe` directly).

![Workspace: file tabs and code editor on the left, Simulation/Description on the right](docs/screenshots/workspace.png)

**Left: the code.** One tab per file (sketch, `README.md`, headers,
`diagram.json`), then **Library Manager** (the libraries the project uses) and
▾ (all files, plus *Reset all files to the original*). The editor is CodeMirror
with C++/JSON/Markdown highlighting, line numbers, folding, search (Ctrl+F),
bracket matching and undo per file. Edits are kept in the browser per project;
an edited file's tab shows a dot.

**Right: the simulation.**

- ▶ (or Ctrl+Enter) compiles and starts; it turns into ■ to stop. The
  simulated time and speed (100% = real time) show at the top right. It doesn't
  start while the [wiring check](#wiring-check) finds an error (a short circuit or a reversed supply).
- While it runs, two more buttons appear next to ■:
  - **⏸ Pause** (Ctrl+.) freezes simulated time; the circuit keeps showing what it
    showed and the speed reads *Paused*. The same button (now ▶) resumes from the
    same instant, without catching up on the time spent paused. Clicks, keys and
    serial input made while paused reach the sketch when it resumes.
  - **↻ Reset** (Ctrl+Shift+.) starts the sketch again from `setup()`, like the
    board's reset button, without compiling. The board's own reset button on the
    canvas does the same: the Arduino halts while it is held and starts on release.
    As on a real board, the EEPROM keeps its contents, and so do the DS1307 (time
    and RAM) and the microSD card. Other parts start afresh. Reset runs the code
    and circuit from when ▶ was pressed; to use later changes, stop and run.
- Click buttons and keypad keys, or use the keyboard: Simon `1`–`4`, the
  Safe's keypad keys `0`–`9 A`–`D * #`, the Alarm Clock `H`, `M`, `A`
  (also listed in the **Description** tab).
- Touch screens: click or drag on the display with the mouse (the Calculator,
  Breakout & Icon editor project).
- The serial monitor opens when the sketch prints. Type a line and press Enter
  to send it to the Arduino. Compile errors show in the same panel.
- ⋮ menu: serial monitor, mute, fit circuit to view, restart (compiles again and runs), and
  **Features & updates**: a page (`features.html`, opens in a new tab) listing everything the simulator
  does and the day each feature was added, by date or by area. When you add a feature, add a line
  to the `FEATURES` list in [`frontend/web/features.html`](frontend/web/features.html)
  ([screenshot](docs/screenshots/features.png)).
- Circuit editing (while stopped): drag parts, drag the background to pan,
  wheel to zoom; **+** adds a part; click a pin, then another pin, to add a
  wire (Esc cancels); click a part or wire and press **Delete**; **R** rotates
  the selected part. Every change is written into `diagram.json`.
- **Undo / redo** for the circuit: the two arrows at the top right of the canvas, or
  **Ctrl+Z** and **Ctrl+Y** (or Ctrl+Shift+Z). Each action is one step: adding a part
  (from ＋ or dragged in), moving, wiring, rotating, deleting a part with its wires, a
  property, a wire colour, a board swap. Edits typed into `diagram.json` count too
  (typing in a row is one step). Hover an arrow to see what it will undo or redo; the
  status line says what was undone. The last 100 steps are kept, per project, until the
  project is closed or its files are reset. In the code editor, Ctrl+Z is the editor's
  own undo (per file), and in a blocks project the blocks keep theirs. While the
  simulation runs the arrows give way to the time; stop it to undo.
- **Description** shows the project's details and README.
- The DS1307 starts at your computer's time. EEPROM starts blank (0xFF) on every run (▶), and keeps
  its contents on Reset.

**On a phone** (screens up to 760 px wide, e.g. the online version on a phone or an iPad mini held
upright) the page shows one pane at a time. A bar at the bottom holds the status line, **Code** (or
**Blocks**), a big **Run**/**Stop** button and **Circuit**. Run switches to the circuit, where the
Serial Monitor and compile errors are, and where Pause and Reset sit with ＋ and ⋮ while it runs. On the circuit, one finger drags a part or pans the view
(on empty space), and two fingers pinch to zoom. To wire, tap a pin, then another: a tap lands on the
nearest pin within about 14 screen pixels. Zoom in first where pins are close together; you can pan or
pinch while wiring, and a tap on empty space cancels it. A selected part's properties, and a
sensor's live controls, open as a sheet at the bottom. Text fields use 16 px text (so phones don't zoom
the page into them), and the parts list and dialogs don't pop the keyboard up. In a blocks project the
categories are compact (icon over a short label) and the Code Panel opens over the blocks with the ‹ button.
Phones held sideways and wider screens keep the two panes side by side. On any touch screen, pinch
zoom, tap-to-wire and dragging work the same way.

## Raspberry Pi Pico (MicroPython)

![Pico example: the button was pressed twice, Ctrl+C stopped main.py, and a line typed at the >>> prompt turned both LEDs on](docs/screenshots/pico.png)

A project on the Raspberry Pi Pico is programmed in **MicroPython**: its code is `main.py`, and
nothing is compiled. The simulated Pico is an RP2040 on [rp2040js](https://github.com/wokwi/rp2040js)
(MIT) running the **official MicroPython firmware** (v1.29.0) and the RP2040's boot ROM, both in
`frontend/web/firmware/pico/`. When ▶ is pressed, the page loads the firmware (the first time
only) and MicroPython starts. `main.py` is then typed into MicroPython's raw REPL over the Pico's
USB serial port, the way Thonny runs a script ([`src/sim/pico.mjs`](frontend/src/sim/pico.mjs)).

- The Serial Monitor shows what the program prints, and MicroPython's traceback if it fails. When
  the program ends, MicroPython's banner and `>>>` prompt follow, as on a real Pico after `main.py`.
  Then lines typed into the input box run as Python. **Ctrl+C** in the input box stops a running
  program.
- Pins: GP0–GP22 and GP26–GP28 on the header; GP25 is the Pico's own LED. A pin that is on is
  **3.3 V**, so LED brightness and the wiring check use 3.3 V; VBUS and VSYS are 5 V. `ADC(26)`–`ADC(28)`
  read the voltage on GP26–GP28 (a potentiometer, a light sensor), and `ADC(4)` the chip's
  temperature sensor (about 27 °C).
- Works: `machine.Pin` (outputs, inputs, pull-ups and pull-downs), `PWM` (an LED dims with the duty cycle), `ADC`, `time`, and parts that need only
  digital pins or analog voltages (LEDs, buttons, switches, potentiometers, sensors with an analog
  output). **Not yet**: I2C and SPI parts (LCD, OLED…), the I2C/SPI wiring check for the Pico,
  NeoPixels (they need the RP2040's PIO), other `.py` files besides `main.py`, files `main.py` writes, and Blocks.
- The Pico can't be swapped for an Arduino board in the parts list, or the other way round, because
  the two run different code. Start a **＋ New project** with the other board.
- Licences: MicroPython is MIT. The boot ROM is BSD-3-Clause except its floating-point routines,
  whose licence must be settled before the Pico goes into a public build
  (see [`frontend/web/firmware/pico/README.md`](frontend/web/firmware/pico/README.md)).

## Open world: your own projects

![Sandbox: an I2C LCD shows the DHT22's temperature and humidity, a potentiometer sets how many LEDs of a NeoPixel ring light up](docs/screenshots/sandbox.png)

Pick **＋ New project…** in the project drop-down (also in ▾ and ⋮), give it a
name, choose **Blocks** or **Code** and a board. A code project starts with the
board and an empty sketch; a blocks project is described in [Blocks](#blocks-drag-and-drop-programming).

- **＋** opens the parts list: search it, click a part (it goes to a free spot)
  or drag it onto the canvas. Adding a board **replaces** the current one; wires
  to pins the new board also has are kept.
- **Wire**: click a pin, then another pin (Esc cancels). Each change is checked at once:
  see [Wiring check](#wiring-check).
- **Properties**: click a part (while stopped) to edit it in the panel at the top
  left: LED colour, resistor value, LCD parallel/I2C and address, 7-segment
  digits and common pin, ring size, starting sensor values, keyboard key for a
  button, and so on. Click a wire to recolour it. Delete and Rotate are there too.
- **Code**: write the sketch on the left. ▾ → *New file…* adds `.h`/`.cpp`
  files; × on a tab deletes one. Every installed Arduino library can be
  `#include`d. The **Library Manager** tab lists them (with their headers) and
  can search the Arduino library index and install more (installing needs internet).
- **Run** with ▶. Buttons, keypads, potentiometers, the joystick, slide and DIP
  switches work with the mouse. **Click a sensor while it runs** (light,
  temperature, DHT22, distance, PIR motion, tilt) to change what it measures with
  a slider or button.
- **Saving** is automatic: each project is a folder in `backend/my-projects/<name>/`
  (`sketch.ino`, `diagram.json`, `project.json`, any extra files). A dot on a tab
  means "not saved yet"; Ctrl+S saves at once. ▾ also has *Rename*, *Duplicate*
  and *Delete* (moved to `backend/my-projects/.trash/`, not erased).
- Any **example** can be kept as your own: ▾ → *Save a copy to My projects*.
  (The Calculator's own `libraries/` folder and SD card files are not copied.)

`backend/my-projects/` is git-ignored: your sketches are not part of the simulator's
code. Set `REL_MY_PROJECTS` to keep them somewhere else.

### Wiring check

The circuit is checked pin by pin while you wire it (and in `diagram.json` as you type). Problems are
listed under the circuit, and their pins are marked: red for errors, amber for warnings. Point at a
marked pin to see what is wrong with it. Nothing is changed for you.

![Wiring check: 5V wired to GND is listed in red, its pins are marked, and ▶ refuses to start](docs/screenshots/wiring-check.png)

- **Errors** would damage a real board, so ▶ doesn't start until they are fixed:
  - 5V, 3.3V or VIN wired to GND, also through the two joined legs of a button;
  - 3.3V wired to 5V or VIN;
  - a button, slide switch, DIP switch, keypad key or joystick press that would join 5V and GND;
  - a module with chips wired with its supply reversed: HC-SR04, DHT22, servo, LCD, DS1307, 74HC595,
    OLED, TM1637, MAX7219, TFT, microSD, NeoPixels, LDR module.
- **Warnings** mean the circuit can't work as wired:
  - a module without power or ground;
  - a pin it needs left unconnected (the HC-SR04's ECHO, the LCD's E…);
  - an LED, RGB LED, bar graph or 7-segment display the wrong way round, also through a resistor;
  - both legs of a part on one point, or a pushbutton wired on one side only (its legs on each side
    are joined inside it);
  - a 74HC595 with OE on 5V or MR on GND;
  - an analog output (pot, joystick, LDR AO, NTC) on a pin `analogRead()` can't read;
  - a Nano's A6/A7 used as a digital pin;
  - an I2C or SPI part that isn't on the board's I2C or SPI pins (swapped SDA/SCL or DI/DO are named);
  - two Arduino pins wired together, or RESET wired to GND;
  - a simple module (NTC, PIR, tilt, joystick) with VCC and GND swapped;
  - an LED straight from 5V to GND;
  - an LED (or an RGB LED colour, a bar graph segment) behind a resistor too large to light it: 1 MΩ
    lets about 3 µA through, and it stays dark in the simulation too.
- **Tips** don't stop anything. An LED driven straight from a pin, with no resistor, works here, but on
  a real board it needs a 220 Ω resistor in series. Blink and Simon show this tip; their circuits are kept
  as they are. Two more tips come from the resistor's value: an LED that will be dim (under 1 mA, e.g.
  10 kΩ) and one whose resistor is too small for a real LED or pin (over 25 mA, e.g. 47 Ω).

A potentiometer works wired either way round (it then turns the other way), so that is never flagged.

## Blocks: drag-and-drop programming

![Blocks editor: categories on the left, a "when Arduino starts / repeat forever" program, the Code Panel with the Arduino code made from it, the Uno running with the Serial Monitor](docs/screenshots/blocks.png)

Choose **Blocks (drag and drop)** in the New project dialog. The left pane then
has a **Blocks** tab instead of `sketch.ino`:

- **Categories** on the left: click one and drag a block into the workspace.
  Every program starts from **when Arduino starts** (runs once, `setup()`) and
  **repeat forever** (`loop()`); a new project already blinks pin 13 (the
  board's "L" LED). Blocks that aren't attached to it are greyed out and ignored.
  Drag a block back onto the categories, or press Delete, to remove it.
- **Code Panel** on the right shows the Arduino C++ made from the blocks, updated
  as you edit (› hides it, Copy copies it). **Terminal** opens the Serial
  Monitor: what the "print" blocks write, and a box to type into.
- The bar at the bottom: **Launch** (compile and run, Ctrl+Enter; Stop while
  running), zoom in, zoom out, reset zoom, fit all blocks, undo, redo.
- Parts are added and wired on the circuit as in a code project. Pin drop-downs
  list the pins of the board in the circuit.
- The blocks are saved in `blocks.json` next to the `sketch.ino` made from them.
  ▾ → **Convert to text code…** keeps that sketch and lets you edit it as C++;
  ▾ → **Switch back to blocks…** returns to the blocks (and replaces the code).

| Category | Blocks |
|---|---|
| Arduino | when Arduino starts / repeat forever, wait … milliseconds, wait … seconds, milliseconds since start |
| Pins | set digital pin to HIGH/LOW, button on pin … is pressed (pin to GND, pull-up), digital pin is HIGH, read analog pin, set PWM pin, set pin as input/pull-up/output |
| Control | if, if-else (+ else-if via the gear), repeat … times, repeat while/until, count with … from … to … by, wait until, break/continue |
| Operators | numbers, + − × ÷ ^, comparisons, and/or/not, true/false, random, remainder, round, square root/abs/…, constrain, map |
| Text | text, join, length |
| Variables / Functions | Blockly's own: create a variable, set/change/get it; define a function (with inputs, with or without a result) and call it |
| Terminal | print (on its own line or without a line break), terminal has new input, line typed, number typed |
| Sound | play … Hz for … ms, start playing, stop, musical notes C4–C6 |
| Servo | turn servo on pin … to … degrees |
| LCD | LCD print … at column/row, clear LCD, LCD (I2C) address and size (16×2 / 20×4) |
| NeoPixel | set LED … to colour, set all LEDs, show, all off, brightness, NeoPixels on pin … with … LEDs, colour swatches, red/green/blue |
| Sensors | DHT22 temperature/humidity, HC-SR04 distance in cm, read analog pin |

How the code is made (`frontend/src/blocks/generator.mjs`): pin blocks add their own
`pinMode()` to `setup()` (unless a "set pin as" block sets that pin), print
blocks add `Serial.begin(9600)`, and the Servo, LCD, NeoPixel and DHT blocks add
their `#include`, object and `begin()` call once. Blockly variables have no type,
so each one gets the type of what is stored in it: text → `String`, a fraction or
a division → `float`, true/false → `bool`, other numbers → `long`. Division works
like a calculator (7 ÷ 2 = 3.5), and `1000 × 60` is computed as a `long` so it
doesn't overflow the Uno's 16-bit `int`.

### Parts

| Category | Parts | Simulated as |
|---|---|---|
| Boards | Arduino Uno, Nano, Mega 2560 | ATmega328P / ATmega2560 (avr8js) |
| Basic | LED, resistor, pushbutton (12 mm and 6 mm), buzzer | LED lit/brightness from the current through it (resistor value, colour) and PWM; resistors pass levels and form voltage dividers (value in Ω, `4.7k`, `1M`, `1,000,000`) |
| Input | potentiometer, slide potentiometer, slide switch, DIP switch (8), analog joystick, rotary encoder KY-040, 4x4 keypad | wiper voltage = position × supply; joystick at rest reads 512, up/left raise VERT/HORZ, SEL to GND |
| Sensors | light sensor (LDR module), NTC temperature, DHT22, HC-SR04 ultrasonic, PIR motion, tilt switch | LDR: R = 50 kΩ·10^0.7 / lux^0.7 with 10 kΩ, DO low when lit; NTC: 10 kΩ, β 3950 with 10 kΩ (Wokwi's example formulas read back the set lux/°C); DHT22: AM2302 one-wire timing; HC-SR04: 58.3 µs per cm echo; PIR: high for `delayTime` s |
| Displays | LCD 16x2 and 20x4 (parallel or I2C backpack 0x27/0x3F), SSD1306 OLED, 7-segment (1-4 digits), TM1637, MAX7219 matrix, ILI9341 touch TFT | HD44780 + PCF8574 backpack for `LiquidCrystal_I2C` |
| Lights | RGB LED (common cathode/anode, PWM colours), LED bar graph, NeoPixel, NeoPixel ring, NeoPixel matrix | WS2812 bit timing decoded from the pin (works with `Adafruit_NeoPixel`), chains through DOUT |
| Motion & sound | servo, buzzer | |
| Chips & modules | 74HC595, DS1307 RTC, microSD card | |

Every module checks its own VCC/GND wiring: an unpowered sensor drives nothing.

## Online demo (Vercel)

The same page can be published as a static website: `vercel.json` makes Vercel
run `npm run build:static` and serve the `frontend/site/` folder it writes. A static host
has no Arduino compiler (arduino-cli and its AVR toolchain need ~280 MB, more
than a Vercel function may hold). Code that was not built in advance is sent to
the **online compiler** (next section), if the site was built with one:

| | Local version (`npm start`) | Online version |
|---|---|---|
| Example projects | compiled when you press ▶ | run at once from firmware built in advance while their code is unchanged; changed code goes to the online compiler |
| Your own projects | saved in `backend/my-projects/` | saved in your browser (localStorage) |
| A new project (blocks or code) | compiles anything you write | its starter code runs at once; changed code goes to the online compiler |
| Without an online compiler | | changed code: ▶ / Launch explains that compiling needs the local version |
| Library Manager | lists, searches and installs | lists the libraries the online compiler has |

The firmware is found by a fingerprint of the board, RAM size and source files
(`frontend/src/firmware-key.mjs`), so an unchanged copy of an example runs too.

```powershell
npm run prebuild:firmware   # after changing an example: rebuilds backend/prebuilt/ (needs arduino-cli); commit backend/prebuilt/
npm run build:static        # writes frontend/site/ (no arduino-cli needed; Vercel runs this)
npm run check:static        # serves frontend/site/ like a static host and drives it in headless Edge
```

`build:static` warns when an example has no firmware for its current code (run
`prebuild:firmware` and commit `backend/prebuilt/`).

### Online compiler (Render)

`backend/server/compile-service.mjs` compiles sketches for the online version: only
`POST /api/compile` (the same answers as the local server) and `GET /health`.
It runs in a Docker container (`backend/Dockerfile`: Node 22, arduino-cli
1.6.0, the AVR core 1.8.8 and the libraries, every example compiled once while
the image is built). `render.yaml` describes it for Render (free plan, Singapore).

Setting it up (once):

1. **Render:** sign in at [render.com](https://render.com) with GitHub, then
   **New → Blueprint**, pick this repository and **Deploy Blueprint**. The
   first build takes about 10–15 minutes (it downloads the toolchain and compiles
   every example once).
2. Open the service's address (e.g. `https://rel-simulator-compiler.onrender.com`;
   Render shows it on the service page) with `/health` at the end: it answers
   `{"ok":true,…}`.
3. **Vercel:** the address is in `vercel.json` (`buildCommand`,
   `https://rel-simulator-compiler.onrender.com`). For another address, change it
   there, or set `COMPILE_URL` in Vercel (Project → Settings → Environment
   Variables), which takes precedence, then Deployments → ⋯ → **Redeploy**.
4. If the site is served from another address too, add it to `ALLOWED_ORIGINS`
   in the Render service's Environment tab (comma-separated, no trailing slash).

On Render's free plan the service has 0.1 CPU and 512 MB, and it sleeps after
15 minutes without requests: the first compile after a quiet spell waits up to
a minute for it to wake up (the page wakes it as soon as it opens and says what
is happening), and compiles take longer than on a laptop. A paid plan (more CPU,
no sleeping) needs only `plan:` changed in `render.yaml`.

Protection, since anyone can reach it: browsers may call it only from the pages
in `ALLOWED_ORIGINS` (other programs can still call it); 30 compiles per address
per 10 minutes (`RATE_LIMIT`), at most 6 waiting (`MAX_QUEUE`), 600 KB per
request, 4 minutes per compile; it runs as an unprivileged user and arduino-cli
gets only paths and Arduino settings from the environment (`backend/server/clean-env.mjs`).
A sketch can make the compiler read any file the container can see, so **put no
secrets in this service's environment or image**.

Locally (PowerShell), the online version with its compiler:

```powershell
$env:ALLOWED_ORIGINS='http://127.0.0.1:5180'; $env:PORT=5181; node backend/server/compile-service.mjs
# in another terminal:
$env:COMPILE_URL='http://127.0.0.1:5181'; npm run build:static
$env:STATIC_PORT=5180; npm run check:static
```

## Tests

```powershell
npm test                # compiles every project and plays it headless
npm start               # in one terminal, then in another:
npm run check:browser   # drives the real page in headless Microsoft Edge
npm run check:sandbox   # builds, runs, saves and deletes sandbox projects (code and blocks) in the real page
npm run build:static && npm run check:static   # the online demo (no server needed)
npm run build:static && npm run check:phone    # the phone layout and touch, on emulated phones
```

`check:sandbox` creates and deletes test projects. To keep them out of your own
`backend/my-projects/`, start the server with `REL_MY_PROJECTS` pointing at a temporary
folder (see the top of `frontend/scripts/sandbox-check.mjs`).

### Results (9 Dec 2026, Windows 11, Node 24.14, arduino-cli 1.6.0, arduino:avr 1.8.8)

Headless (`npm test`): **72/72 pass** (14 Dec 2026, after undo/redo was added; 68/68 after the wiring check; 53/53 after Pause/Reset; 46/46 on 9 Dec). The table lists the main checks; the projects from the Wokwi zips
(Mini Piano, LED Matrix Tunnel, Pong, Dino, 32 Servos, Mega) have their own tests in `test/featured.test.mjs`,
`test/mega.test.mjs` and `test/projects.test.mjs`.

| Project | What the test does and checks |
|---|---|
| Simon (with score) | Plays 3 rounds; each flash plays its note (G3 196, C4 262, E4 330, G5 784 Hz ±2%); earlier colours repeat in order; the score digits show ` 0`, ` 1`, ` 2`; level-up jingle E4 G4 E5 C5 D5 G5; a wrong press prints `Game over! your score: 2`, plays D#5 D5 C#5, shows `--`, then ` 0` and a new game starts |
| 74HC595 | Model: shifts on SHCP, outputs change only on the STCP pulse, MR clears the shift register (not the latch), OE high floats the outputs. In Simon: the two chained chips each hold their own byte of the 16 shifted bits |
| Serial input | Text typed before `Serial.begin()` is delivered once the receiver is on; an 83-character line (longer than the 64-byte buffer) and a second line arrive intact; 9600 baud pacing (~1 ms per character) |
| Electronic Safe | `Welcome!` + animated `ArduinoSafe v1.0`; lock/unlock icons in CGRAM; `#` → new code `1234` (masked `[***_]`) → confirm → servo 90° → 20°, `Safe Locked!`; `0000` → `Access Denied!`, still locked; `1234` → `Unlocked!`, servo 90°; EEPROM holds `0, 4, "1234"` |
| Alarm Clock | Display shows the RTC time (12:34); colon blinks each second; Hours/Minutes buttons change the RTC; alarm button shows ` 0FF` / ` 0n ` (SevSeg draws o as 0) and the alarm time; at 13:45 it rings 500 / 800 Hz; short press snoozes (`****`, silent); re-arming rings again; a 1.3 s press stops it |
| Calculator, Breakout & Icon editor | Every SD-card file reads back byte-for-byte from the FAT16 image; lilOS boots to the home screen with its three icons loaded from the card; tapping the calculator icon opens it and `2 Enter 3 +` shows exactly the same pixels as `5 Enter`; Breakout's paddle follows the finger (x = 190, then 40); the icon editor opens with its toolbar and writes its working file to the card |
| Blink | Baseline 500 ms, delay edit, rewiring, serial removal, stop |
| Run controls (`test/controls.test.mjs`) | Pause runs no cycles and schedules no frames; resume runs only the time since resuming (5 s paused → no jump); stop/start or pause/resume before the next frame never runs two frame loops (time stays at 1×). Reset: Blink prints `Blink started` again from 0 ms and blinks at 500 ms with the circuit from when Run was pressed (later edits ignored), the old run is stopped; the Electronic Safe locked with `4321` is still locked after a reset (servo 20°) and opens with `4321`, while a fresh Run starts unlocked (EEPROM); the DS1307 reads the same time just after a reset, keeps its RAM, and its next second ticks on time; a block written to the microSD card is still there |
| Undo / redo (`test/history.test.mjs`) | Undo back to the start and redo forward; a new change drops the redo steps; a part added and then placed is one step; typed edits in a row are one step (a new one after a canvas change or an undo); 100 steps kept; reset. Descriptions on Blink's circuit: a part with a wire added, a part deleted with its wires, moved, rotated, a property, a wire colour, a board swap with a dropped wire, several changes at once, many parts, broken JSON |
| Wiring check (`test/wiring.test.mjs`) | All 10 example circuits, a new Uno/Nano/Mega project and the sandbox check's circuit: no errors or warnings (only Blink and Simon get the LED-resistor tip); broken diagrams never throw. Each rule on a circuit that breaks it and one that doesn't: 5V/3.3V to GND and 3.3V to 5V (with the wires to mark), through a button's joined legs; a button, slide switch, key or joystick press that shorts the supply (a slide switch between 5V and GND is fine); reversed supply (error for an HC-SR04, warning for NTC/PIR/joystick, nothing for pots); no power or ground, power from a pin, through a power switch or a resistor, chained from part to part; required pins; LEDs, RGB LEDs (common anode and cathode), bar graph and 7-segment commons the wrong way round, through a resistor; an LED's resistor value: 1 MΩ won't light it (either side, written with commas, two resistors adding up, through a button, an RGB colour, a bar segment), 10 kΩ dim, 2.2 kΩ dim for blue but not red, 47 Ω too much current (pin or 5V named), 150 Ω–1 kΩ fine; a button wired on one side; 74HC595 OE/MR; analog outputs on digital pins (Uno, Nano, Mega ranges), a Nano's A6/A7; I2C and SPI pins with swaps named; Arduino pins joined (A4 and its twin SDA header are one pin); RESET to GND |
| Sandbox parts (`test/parts.test.mjs`) | Real sketches on an Uno: pot/slide pot/joystick `analogRead()` (0, 512, 1023), joystick button; 10k/4.7k divider reads 327, unpowered pot doesn't drive, a pot with VCC and GND swapped reads from the other end (767 at 256); LDR and NTC give back 500 lux / 24 °C, then 5 lux / 60 °C, LDR DO; HC-SR04 `pulseIn` gives 100 cm then 25 cm; DHT22 via the Adafruit DHT library gives 24 °C / 40 %, then −7.5 °C / 82.3 %; `LiquidCrystal_I2C` text on an I2C 16x2 and a 20x4 in parallel mode (rows 3-4); `Adafruit_NeoPixel` colours on a 4-LED ring and the 5th passed to a chained NeoPixel; RGB LED PWM duty, bar graph, slide and DIP switch, PIR delay, tilt switch |
| Blocks (`test/blocks.test.mjs`) | Every toolbox block loads; the new-project blocks blink pin 13 (sampled mid-period: on, off, on, off); pin drop-downs follow the board and keep a saved pin the board lacks. A block program of variables, maths, text, loops, conditions and functions prints `55`, `3.50` (average(3, 4)), `Hi Ann`, `3`, `2`, `60000`, `3.50` (7 ÷ 2), `xxx`, `true`, `same`, `true`, `3`, `100`, `45`, `321` (counting down), a random 1–6 and `127` (map); variables are declared `float`/`String`/`bool`/`long` as expected. Button + potentiometer + PWM LED: "wait until" holds until the button is pressed, the LED's brightness follows map(767) = 191, and goes off on release. Components: servo at 45°, `Hi blocks` and `440` on the I2C LCD, NeoPixel ring LED 1 green and LED 3 (10, 20, 30), DHT22 `T=24.00 H=40.00`, HC-SR04 `D=100` (±1 cm), buzzer at 440 Hz. Each program is generated by the same code as the browser, compiled with arduino-cli and run |
| Online compiler (`test/compile-service.test.mjs`) | The service started as its own process: `/health`; the CORS preflight is answered for the allowed page only (another page gets 403 and no CORS header); a sketch compiles to HEX with the page's CORS header; a compile error comes back with the user's file name (`my.ino:1:…: error: 'nope' was not declared`); another page, an unknown board, 700 KB and non-JSON are refused (403, 400, 413, 415); the 5th compile within the limit of 4 gets 429. arduino-cli keeps only paths and Arduino settings from the environment (tokens and service variables removed) |
| Models | Netlist drive/pull-up/resistor rules, a net's source (voltage behind a resistance: through 1 MΩ, a divider, INPUT_PULLUP), resistor values (`4.7k`, `1M`, `1,000,000`), LED current and brightness; on an emulated Uno (hand-assembled firmware, no compiler): LEDs through 220 Ω, 1 kΩ, 10 kΩ, 1 MΩ (anode or cathode side), blue, none; INPUT_PULLUP glows faintly; a potentiometer dims an LED, also without a logic level change; RGB colours through 220 Ω, 10 kΩ, 1 MΩ; diagram warnings, HEX checksum, HD44780 4-bit protocol, DS1307 BCD + rollover, 74HC595 function table |

Sandbox (`check:sandbox`): **20/20 pass** (13 Dec 2026), no console errors. New project dialog
(Uno), palette search and add, 8 wires drawn by clicking pins (while wiring, "pot1: SIG isn't
connected" is listed and the pin marked; at the end only the LED-resistor tip is left), a wire from
5V to GND shown as a short circuit in red on both pins, ▶ refusing to start, and the error gone once
the wire is deleted, LED and wire colour
changed in the properties panel, autosave to disk checked through the API, run:
pot at 0 then 767 changes `analogRead()` and the PWM LED brightness (0.9), clicking
the light sensor while running and moving its slider changes the lux the sketch
prints (500 → 10), Library Manager filter, new file + delete, board swapped to a
Mega (wires kept, compiles and runs), copy of the Blink example. Blocks: a new
blocks project shows the 13 categories, the starter blocks and their code, and is
saved with `editor: blocks`; a "print" block is dragged with the mouse from
Terminal into "when Arduino starts" (the code gains `Serial.begin(9600)` and
`Serial.println("Hello!")`) and a wait is retyped to 200; zoom in, undo, redo;
Launch runs it (Terminal shows `Hello!`, the board's L LED blinks); after a page
reload the same blocks and code come back with nothing unsaved; convert to text
code and back. All three test projects deleted.

Browser (`check:browser`): **15/15 pass** (14 Dec 2026), no console errors. Checks the
layout (tabs, dark editor with syntax colours, round ▶ + ⋮ buttons, dark
canvas, nothing shown before Run) and the Description and Library Manager tabs.
Simon is played with mouse clicks and then the keyboard while the score digits
are read; the Safe with keypad clicks and keyboard (`#`, digits); the Alarm
Clock is compared against the computer's clock and its buttons pressed. Blink
is edited by typing in the editor, run with Ctrl+Enter, broken (compile error
shown) and reset. On the canvas a part is dragged, a resistor added, wired,
rotated and deleted (all checked in `diagram.json`). The Calculator project
boots to its home screen, the calculator icon is tapped with the mouse and a
digit typed on it. Blink is paused (LED and time frozen for 1.2 s, the speed reads *Paused*),
resumed (time carries on without a jump) and paused/resumed with Ctrl+.; Reset, Ctrl+Shift+. and the
Uno's own reset button (held: time frozen) each print `Blink started` again from 0 s; with the code
edited, Reset says it still runs the code from Run; Stop hides Pause and Reset; the ⋮ menu opens
under its button. Switching projects stops the running one. ⋮ → *Features & updates* opens the
features page in a new tab, newest first, and *By area* regroups the same features. Undo/redo on
Blink: a mouse drag and R are two steps, undone with Ctrl+Z and the undo button (back to the original
`diagram.json`, the LED still selected) and redone with Ctrl+Y and Ctrl+Shift+Z; a deleted LED comes
back with both wires; a resistor added from ＋ is one step; a colour typed into `diagram.json` is
undone from the circuit; Ctrl+Z in the code editor undoes the typing, not the circuit; while running
the arrows are hidden and Ctrl+Z says to stop first; resetting the files clears the history. Screenshots are in [`docs/screenshots/`](docs/screenshots/).

Online version (`check:static`): **11/11 pass** without an online compiler (14 Dec 2026) and
**11/11** with one (the local compile service; last run before the features step was added), no console errors, and the page
makes no `/api/` requests. With the compiler, Blink changed to 100 ms is compiled
online and its LED changes 10 times a second, and a compile error shows in the
panel. Blink runs from its built firmware (the LED blinks); the
Calculator project runs with its SD card files; a changed Blink explains that
compiling needs the local version; a new blocks project is kept in localStorage,
Launch runs its starter blocks (the L LED blinks); a new code project prints
`Hello from the REL Simulator!`; after a reload both projects and the blocks come
back; Library Manager lists 16 libraries; both projects are deleted; the features page opens from ⋮.

Phone (`check:phone`): **25/25 pass** (14 Dec 2026), no console errors. Emulated iPhone 13 and Pixel 7
in headless Microsoft Edge, with real touch events: the circuit fills the screen with no sideways
scrolling; the Code tab shows the editor full width and Run there switches to the circuit and
runs; one finger pans, a two-finger pinch zooms 0.63 → 2.65; the Description fits. In a new code
project, ＋ opens without the keyboard, the added LED gets the bottom properties sheet, a tap 3 px
beside its anode starts a wire, panning keeps it, a tap on pin 13 connects it, a tap on empty
space cancels the next one, and a finger drags the LED. A new blocks project shows compact
categories with the Code Panel closed and the tab named Blocks; Run makes the L LED blink. While
Simon runs, Pause and Reset show in the circuit toolbar and taps pause, resume and reset it; on a
320 px phone the time moves below the buttons instead of under ⋮. No page
overflow at 320×568, 744×1133 (phone layout), 844×390, 800×1000 and 1366×768 (two panes). The features
page fits a 320 px phone in one column, by date and by area. After a finger drag, taps on the undo
arrow undo the drag and then the wire, and redo puts the wire back; at all five sizes the arrows sit at
the top right of the circuit, clear of ＋ and ⋮.

Performance: compiles take 1.5–5 s (cached per project). The browser holds
100% real-time speed.

## How it works

```
project files ──POST /api/compile──▶ arduino-cli (local) ──▶ HEX
                                                              │
diagram.json ──▶ netlist (wires, switches, resistors)         ▼
                   │  ▲                     avr8js ATmega328P: timers, GPIO,
      part models ─┘  └── pin levels ────── USART, ADC, TWI (I2C), EEPROM
  (LED, button, keypad, LCD, 7-seg, servo, buzzer, DS1307, 74HC595)
                   │
                   ▼
        <wokwi-*> elements, Web Audio, serial monitor
```

- Nets resolve from strong drivers (MCU outputs, rails), weak drivers (through
  resistors) and pull-ups. Buttons and keypad keys are switches that join nets.
- Analog: a part can drive a net with a voltage (potentiometer wiper, sensor
  output); it reads as HIGH from 2.5 V. `analogRead()` asks the net for its
  voltage when the conversion starts: a driven net gives its voltage, an
  undriven one the resistor divider to its driven neighbours (and the internal
  pull-up, ~35 kΩ). A floating input reads a random stray voltage.
- LEDs (single, RGB, bar graph) light from their current (`frontend/src/sim/led.mjs`): each leg's net
  gives its source, a voltage behind a resistance (a driven net is 0 Ω; through a resistor it is that
  resistor; INPUT_PULLUP is ~35 kΩ), and I = (V_anode − V_cathode − Vf) / (R_anode + R_cathode), with Vf
  from the LED's colour (red 2.0 V … blue/white 3.1 V). Brightness is √(I / 8 mA), capped at 1, times the
  lit time; under 10 µA the LED is off. From a 5 V pin a red LED gets ~14 mA through 220 Ω (full), 3 mA
  through 1 kΩ (0.6), 0.3 mA through 10 kΩ (0.2) and 3 µA through 1 MΩ (off). A potentiometer's wiper
  dims an LED through its resistor.
- Displays are judged the way the eye sees them: each LED and segment tracks
  how long it was lit over the last 40 ms, so multiplexed digits and PWM work.
  A light that switched only once in that window shows its new state at once,
  so a shift register's new digit appears without blending.
- The 74HC595 shifts on SHCP's rising edge, copies to its outputs on STCP's
  rising edge, clears on MR low and floats its outputs while OE is high
  (datasheet behaviour). It is drawn by a small custom element (DIP-16).
- The LCD models the HD44780 protocol (4-bit init, DDRAM/CGRAM, cursor). The
  servo reads pulse widths (544–2400 µs → 0–180°). The buzzer measures the
  pin's period. The DS1307 answers on I2C address 0x68 with BCD time and 56 bytes of RAM.

| Path | What |
|---|---|
| `backend/projects/<slug>/` | project.json, upstream sketch files, LICENSE, diagram.json (Calculator: also `libraries/` and `sdcard/`) |
| `frontend/src/sim/simulation.mjs` | MCU + netlist + part models (shared by browser and tests) |
| `frontend/src/sim/wiring.mjs` | the wiring check: what each part needs (power, pins, LED direction, buses) and the rules (shared by browser and tests) |
| `frontend/src/sim/netlist.mjs`, `duty.mjs`, `i2c.mjs` | nets, lit-time tracking, I2C bus |
| `frontend/src/sim/parts/` | part behaviour models (incl. `hc595.mjs`; `tft.mjs`: ILI9341 + FT6206 and the microSD card) |
| `frontend/src/sim/fat.mjs` | FAT16 SD-card image built from a folder of files |
| `frontend/src/sim/mcu.mjs`, `boards.mjs` | ATmega328P and ATmega2560 peripherals (Mega: timers 0-5, ports A-L, its own interrupt vectors); Uno, Nano and Mega pin maps |
| `backend/server/` | local HTTP server (127.0.0.1 only), project loader, arduino-cli wrapper; `my-projects.mjs` (your projects), `libraries.mjs` (Library Manager) |
| `backend/my-projects/` | your own sandbox projects (git-ignored) |
| `frontend/src/sim/parts/inputs.mjs`, `outputs.mjs` | sandbox parts: potentiometers, joystick, switches, LDR, NTC, DHT22, HC-SR04, PIR, tilt; RGB LED, bar graph, NeoPixels |
| `frontend/web/catalog.mjs` | parts palette, editable properties, live sensor controls, new-project template |
| `frontend/web/circuit-history.mjs` | undo / redo for the circuit: the history of `diagram.json` texts and the few words that describe each step |
| `frontend/src/blocks/blocks.mjs`, `generator.mjs` | the Arduino blocks, toolbox and pin lists; blocks → Arduino C++ (shared by browser and tests) |
| `frontend/web/blocks-editor.mjs` | the blocks editor (Blockly workspace, Launch bar, Code Panel); a separate chunk in `frontend/web/dist/chunks/`, loaded only for blocks projects |
| `frontend/web/backend.mjs` | where projects come from and how sketches compile: the local server, or (online demo) static files, firmware built in advance and the browser's storage |
| `backend/server/compile-service.mjs`, `clean-env.mjs`, `backend/Dockerfile`, `render.yaml`, `backend/scripts/warm-compiler.mjs` | the online compiler (Render) |
| `backend/prebuilt/`, `frontend/src/firmware-key.mjs` | firmware for the online demo (examples and starter sketches) and the fingerprint that finds it; `backend/scripts/prebuild-firmware.mjs`, `frontend/scripts/build-static.mjs`, `vercel.json` build the demo |
| `frontend/web/` | single-page UI: `main.mjs` (app, canvas), `editor.mjs` (CodeMirror), `markdown.mjs` (README view), `elements/` (own drawings: 74HC595, OLED, TM1637, MAX7219 matrix, ILI9341 touch display); bundled to `frontend/web/dist/app.js` by `npm run build` |
| `test/`, `frontend/scripts/browser-check.mjs`, `sandbox-check.mjs`, `static-check.mjs`, `phone-check.mjs` | verification |

## Licences

| Component | Licence | Use |
|---|---|---|
| Simon, Electronic Safe, Alarm Clock sketches and READMEs | MIT (Uri Shaked) | example projects, LICENSE kept in each folder |
| wokwi/Button (repeat branch) | MIT (Michael D K Adams) | bundled in the Alarm Clock project |
| avr8js 0.21.1 | MIT | AVR CPU emulation (bundled) |
| @wokwi/elements 1.9.2 | MIT | board/part graphics (bundled) |
| lit 3.3 | BSD-3-Clause | dependency of @wokwi/elements (bundled) |
| CodeMirror 6 (codemirror, @codemirror/*, @lezer/*) | MIT | code editor (bundled) |
| LiquidCrystal, Servo | LGPL-2.1 | compiled into the firmware, as with any Arduino build |
| Keypad 3.1.1 | GPL-3.0 | compiled into the Safe's firmware |
| SevSeg 3.7.0 | MIT | compiled into the Alarm Clock firmware |
| RTClib 2.1.4, Adafruit BusIO | MIT | compiled into the Alarm Clock firmware |
| Left Coast libraries (17), lilOS icons | MIT (Jim Lee / Left Coast LLC) | bundled in the Calculator project; compiled into its firmware / on its SD card |
| Adafruit ILI9341 1.7.1, FT6206 1.1.1 | MIT | compiled into the Calculator firmware |
| Adafruit GFX 2.0.0 | BSD | compiled into the Pong and Calculator firmware |
| SD 1.3.0 | GPL-3.0 | compiled into the Calculator firmware |
| LiquidCrystal I2C 1.1.2 (Frank de Brabander) | no licence file in the release | compiled into sandbox sketches that include it |
| DHT sensor library 1.4.7 | MIT (Adafruit) | compiled into sandbox sketches that include it |
| Adafruit Unified Sensor 1.1.15 | Apache-2.0 | dependency of the DHT library |
| Adafruit NeoPixel 1.15.6 | LGPL-3.0 | compiled into sandbox sketches that include it |
| Blockly 13.5.1 | Apache-2.0 (Google) | block editor (bundled; its media files are copied to `frontend/web/dist/blockly-media/`) |
| jsdom (via Blockly) | MIT | lets the tests run Blockly in Node; not bundled |
| esbuild / playwright-core | MIT / Apache-2.0 | dev only |
| arduino-cli 1.6.0 | GPL-3.0 | run as a separate program, not bundled |
| Arduino AVR core 1.8.8 | LGPL-2.1 | compiled into the firmware |

MIT and BSD notices, and Blockly's Apache-2.0 licence, must ship with any distributed build. Get team approval
before integrating, per the working guidelines.

## Known limits

- The four projects from the Wokwi zips use their original `diagram.json` unchanged, including the wire
  routing instructions ("v-24", "h10", "*"). The docs don't say which way the last gap is closed; the simulator
  closes it horizontally first, then vertically, which is the rule that makes all of these diagrams line up.
- New part models: SSD1306 OLED on I2C (page/column commands are accepted in every addressing mode, so the
  U8glib SH1106 driver works; like a real SSD1306 in page mode, its 2-column offset makes the last 2 columns
  wrap to the left edge), TM1637 (colon module), MAX7219 matrix (`fc16` layout only), KY-040 encoder. Their
  drawings (`frontend/web/elements/modules.mjs`) are own artwork, not Wokwi's.
- Calculator, Breakout & Icon editor: the library snapshots the Wokwi original was built with are not
  published, so its sketch is ported to the current Left Coast libraries (changes marked `port:`), and three
  libraries carry small build fixes. Its SD card is built in memory from `sdcard/` at each Run; files the
  sketch writes survive a Reset but are lost when it stops. It uses Wokwi's `__fakeRamSize` (65 000 bytes of data memory on the
  Mega), which a real Mega does not have. ILI9341 display reads and multi-block SD transfers are not modelled.
- Boards: Uno and Nano (ATmega328P), Mega 2560 (ATmega2560). On the Mega, ADC channels 8-15 (A8-A15 as analog
  inputs), USART1-3 and pin-change interrupts PCINT8-15 are not modelled yet.
- Parts: see the [parts table](#parts). Not modelled yet: stepper motors, IR remote/receiver, MPU6050, HX711,
  sound/gas/flame sensor modules, ESP32 and other non-AVR boards.
- Analog values are solved one level deep: a divider between driven nets works, a chain of resistors
  between undriven nets does not, so an LED behind two resistors in a chain stays dark. Digitally a resistor
  passes a level whatever its value; its value sets analog readings and LED current. Each LED works out
  its own current, so two LEDs sharing one resistor each look as bright as one alone. 7-segment displays
  don't use resistor values yet. The 3.3V pin counts as 5 V for LEDs in the simulation (not in the wiring check).
- The tilt switch (OUT high while tilted) and the LDR module's DO (low when lit, threshold 2.5 V by
  default) are own models: the modules' behaviour isn't specified in a datasheet.
- Sandbox: canvas edits have no undo (diagram.json's editor tab has), one board per circuit, and the
  Library Manager's install needs internet (listing and search work offline).
- Blocks: no lists/arrays or text-to-number blocks yet; one LCD (I2C) and one NeoPixel strip per program;
  the running block is not highlighted; a C++ project can't be turned into blocks (only blocks → code and
  back). On a Mega the analog read block offers A0-A7 (see Boards). The "Ask AI" / AI extension buttons of
  the earlier design are not included: nothing here calls an online service.
- Wires are routed automatically (Wokwi's hand-drawn wire bends in
  `diagram.json` are not used). Rotation is in steps of 90°.
- Circuit edits apply on the next Run; the canvas can be edited only while stopped.
- The wiring check reads the circuit, not the sketch. A pin wired straight to GND is a button input with
  `INPUT_PULLUP`, but a short if the sketch sets it HIGH as an output, so it isn't flagged. It works out
  currents only for LEDs (the resistor in series, with switches taken as pressed), and it follows
  resistors and switches only to find power and an LED's direction.
- Reset: displays (LCD, OLED, TFT, 7-segment) go blank at once and parts other than the EEPROM, DS1307
  and microSD card start afresh. A real display keeps its picture until the sketch clears it, and a
  real part keeps whatever state it had. Pause has no single-step or breakpoints yet (debug tools are CTO-22).
- Phones: checked in emulated phones (Edge's mobile emulation with touch events), not yet on a real iPhone
  or Android phone. Dragging a part from the ＋ list onto the canvas needs a mouse (a tap adds it in the
  middle of the view). Keyboard shortcuts (R, Delete, the Simon/Safe keys) need a keyboard; on a phone,
  tap the parts and use the properties sheet's Rotate and Delete, and the arrows to undo and redo. In the
  emulation, a finger lifted while still moving fast (a flick) starts a fling, and the browser swallows the
  next tap on any button to stop it; a drag that rests before lifting doesn't. Not yet seen on a real phone.
- All nine projects from the Wokwi zips run here; Blink is our own example.
