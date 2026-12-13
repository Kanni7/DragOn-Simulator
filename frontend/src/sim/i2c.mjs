// I2C bus between the AVR's hardware TWI and simulated devices.
// A device implements: i2cConnect(write) -> ack, i2cWrite(byte) -> ack,
// i2cRead(ack) -> byte, i2cStop().

export class I2CBus {
  constructor(twi) {
    this.twi = twi;
    this.devices = new Map();
    this.active = null;
    twi.eventHandler = this;
  }

  add(address, device) {
    this.devices.set(address, device);
  }

  start() {
    this.twi.completeStart();
  }

  stop() {
    this.active?.i2cStop?.();
    this.active = null;
    this.twi.completeStop();
  }

  connectToSlave(address, write) {
    if (this.active) this.active.i2cStop?.();
    const device = this.devices.get(address) ?? null;
    this.active = device;
    const ack = device ? device.i2cConnect(write) !== false : false;
    this.twi.completeConnect(ack);
  }

  writeByte(value) {
    const ack = this.active ? this.active.i2cWrite(value) !== false : false;
    this.twi.completeWrite(ack);
  }

  readByte(ack) {
    this.twi.completeRead(this.active ? this.active.i2cRead(ack) & 0xff : 0xff);
  }
}
