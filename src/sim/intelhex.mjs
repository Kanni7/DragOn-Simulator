// Intel HEX parser: the format arduino-cli writes for AVR boards.
// Supports data (00), end-of-file (01), extended segment (02) and
// extended linear (04) address records, and verifies every checksum.

export function loadHex(source, target) {
  let base = 0;
  const lines = source.split(/\r?\n/);
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n].trim();
    if (!line) continue;
    if (line[0] !== ':') throw new Error(`HEX line ${n + 1}: missing ':'`);
    const bytes = [];
    for (let i = 1; i + 1 < line.length; i += 2) bytes.push(Number.parseInt(line.slice(i, i + 2), 16));
    if (bytes.some(Number.isNaN) || bytes.length < 5) throw new Error(`HEX line ${n + 1}: malformed`);
    const sum = bytes.reduce((a, b) => (a + b) & 0xff, 0);
    if (sum !== 0) throw new Error(`HEX line ${n + 1}: bad checksum`);
    const [count, addrHi, addrLo, type] = bytes;
    const data = bytes.slice(4, 4 + count);
    if (data.length !== count) throw new Error(`HEX line ${n + 1}: short record`);
    if (type === 0x00) {
      const addr = base + ((addrHi << 8) | addrLo);
      if (addr + count > target.length) {
        throw new Error(`Program does not fit in flash (needs byte 0x${(addr + count).toString(16)})`);
      }
      target.set(data, addr);
    } else if (type === 0x01) {
      return;
    } else if (type === 0x02) {
      base = ((data[0] << 8) | data[1]) << 4;
    } else if (type === 0x04) {
      base = ((data[0] << 8) | data[1]) << 16;
    }
    // Start-address records (03, 05) do not affect flash contents.
  }
}
