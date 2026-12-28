/** All three offline fuzzers print the seed actually consumed by the 32-bit PRNG. */
export function readIntFlag(name: "--seed" | "--trials", fallback: number, argv = process.argv): number {
  const idx = argv.indexOf(name);
  if (idx === -1) return fallback;
  const raw = argv[idx + 1];
  const value = Number(raw);
  const inRange = name === "--seed" ? value >= 0 && value <= 0xffffffff : value > 0;
  if (!raw?.trim() || !Number.isSafeInteger(value) || !inRange) {
    throw new Error(`Invalid ${name} value: ${String(raw)}`);
  }
  return value;
}
