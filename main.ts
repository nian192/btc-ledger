// The wire: one candle line in on stdin, exactly one decision line out on
// stdout, in lockstep, until stdin ends. Nothing else is written anywhere.
//
// Lines are split on "\n" alone, the way the replay sends them. Every line
// read is answered, including an empty one or one that cannot be read, with
// a hold, so the run stays in lockstep whatever arrives. A line that is not
// a well-formed candle (bad JSON, a missing or mistyped field, a price that
// is not a decimal of at most 20 digits) is answered hold the same way.

import { Strategy } from './strategy.ts';

const STEP_ASSETS = new Set(['ETH', 'SOL', 'RAY']);
const PRICE = /^[0-9]{1,20}$/;

interface Candle {
  asset: string;
  t: number;
  open: bigint;
  close: bigint;
}

function readCandle(line: string): Candle | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const { asset, t, open, close } = parsed as Record<string, unknown>;
  if (typeof asset !== 'string' || !STEP_ASSETS.has(asset)) return null;
  if (typeof t !== 'number' || !Number.isSafeInteger(t)) return null;
  if (typeof open !== 'string' || !PRICE.test(open)) return null;
  if (typeof close !== 'string' || !PRICE.test(close)) return null;
  return { asset, t, open: BigInt(open), close: BigInt(close) };
}

/** Every line of stdin, split on "\n" alone, including a last line with no newline. */
async function* stdinLines(): AsyncGenerator<string> {
  let rest = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    let nl = rest.indexOf(0x0a);
    while (nl !== -1) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
      nl = rest.indexOf(0x0a);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

const strategy = new Strategy();
const HOLD = '{"action":"hold"}\n';

for await (const line of stdinLines()) {
  const candle = readCandle(line);
  let answer = HOLD;
  if (candle !== null) {
    const decision = strategy.decide(candle.asset as 'ETH' | 'SOL' | 'RAY', candle.t, candle.open, candle.close);
    answer = `${JSON.stringify(decision)}\n`;
  }
  // Wait for the pipe to take the answer before reading on: one line out per
  // line in, in lockstep.
  if (!process.stdout.write(answer)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
