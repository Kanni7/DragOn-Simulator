# The online compiler for the REL Simulator's online demo
# (backend/server/compile-service.mjs). Render builds it from render.yaml; it runs
# anywhere Docker does. The image holds Node, arduino-cli, the Arduino AVR core
# and libraries, and the example projects: no secrets belong in it.
FROM node:22-bookworm-slim

ARG ARDUINO_CLI_VERSION=1.6.0
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl \
 && rm -rf /var/lib/apt/lists/* \
 && curl -fsSL "https://downloads.arduino.cc/arduino-cli/arduino-cli_${ARDUINO_CLI_VERSION}_Linux_64bit.tar.gz" \
    | tar -xz -C /usr/local/bin arduino-cli \
 && arduino-cli version

# Runs as the image's unprivileged "node" user (uid 1000).
USER node
ENV HOME=/home/node
WORKDIR /home/node/app

COPY --chown=node:node backend/server ./backend/server
COPY --chown=node:node backend/projects ./backend/projects
COPY --chown=node:node frontend/web/catalog.mjs ./frontend/web/catalog.mjs
COPY --chown=node:node backend/scripts/setup-arduino.mjs backend/scripts/warm-compiler.mjs ./backend/scripts/

# Arduino AVR core 1.8.8 and the libraries of the examples and sandbox parts.
# Linux file names are case-sensitive: <arduino.h> (a common typo that works on
# Windows and macOS) is made to work here too.
RUN node backend/scripts/setup-arduino.mjs \
 && ln -s Arduino.h /home/node/.arduino15/packages/arduino/hardware/avr/1.8.8/cores/arduino/arduino.h

# One compile of each example and an empty sketch per board, so the first
# compiles after a deploy are fast.
RUN node backend/scripts/warm-compiler.mjs

ENV PORT=10000
EXPOSE 10000
CMD ["node", "backend/server/compile-service.mjs"]
