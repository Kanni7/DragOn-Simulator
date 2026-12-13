// The environment the online compiler (compile-service.mjs) keeps for
// arduino-cli: paths and Arduino settings only. Anything else (tokens, service
// metadata) is removed, because a sketch can make the compiler read and print
// its own environment (e.g. #include "/proc/self/environ" on Linux).

const KEEP = /^(PATH|HOME|USER|LANG|LC_ALL|TMPDIR|TEMP|TMP|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|PATHEXT|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES|ARDUINO_.*)$/i;

// Removes every other variable from env (process.env by default) and returns the names removed.
export function keepCompilerEnv(env = process.env) {
  const removed = Object.keys(env).filter((name) => !KEEP.test(name));
  for (const name of removed) delete env[name];
  return removed;
}
