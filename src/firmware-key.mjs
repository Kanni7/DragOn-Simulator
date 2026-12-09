// A fingerprint of a sketch as the compiler sees it: the board, Wokwi's
// "__fakeRamSize" and the source files. The online demo has no compiler: it runs
// firmware built in advance (scripts/prebuild-firmware.mjs), found by this key,
// so a sketch runs there exactly when its code matches one that was built.
//
// Line endings do not count (git may check files out with CRLF on Windows and
// LF on Linux; the compiled firmware is the same).

export const SOURCE_FILE = /\.(ino|h|hpp|c|cpp)$/;

export function firmwareKeyText({ board, fakeRamSize = 0, files }) {
  const names = Object.keys(files).filter((n) => SOURCE_FILE.test(n)).sort();
  const parts = [`board=${board}`, `ram=${fakeRamSize || 0}`];
  for (const name of names) {
    const text = String(files[name]).replace(/\r\n?/g, '\n');
    parts.push(`${name}:${text.length}`, text);
  }
  return parts.join('\n');
}

// SHA-256 (hex, first 32 characters) with Web Crypto: in Node 20+ and in
// browsers on https:// or localhost.
export async function firmwareKey(input) {
  const data = new TextEncoder().encode(firmwareKeyText(input));
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', data));
  return Array.from(hash.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
}
