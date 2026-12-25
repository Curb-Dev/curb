// ONE ENDPOINT, ASKED AGAIN WHEN IT IS ONLY BUSY.
//
// The site's index jobs (scripts/index-history.ts, index-launches.ts and
// index-community.ts) read through a keyless public gateway, which answers a
// burst with HTTP 429 "rate limit exceeded". eth_getLogs waits and asks again
// (logs.ts), and every other request did not: on 25 December 2026 nine of 99
// history-index runs went red within three seconds, each on the first refused
// eth_call or eth_getBlockByNumber - most often the quote asset's decimals(),
// asked right after a burst of eth_getLogs, when the logs were already read
// and checked.json already written. A new launch is worse off: finding its
// first block is some twenty-six headers in a row, and one refusal lost them all.
//
// THE SAME ENDPOINT, NEVER ANOTHER ONE. announce.ts moves on to the next
// endpoint; these jobs must not. Each reads up to a safe block it asked one
// endpoint for and then writes "every log up to that block is here"
// (checked.json). A second endpoint a few blocks behind the first answers the
// same eth_getLogs with fewer logs and no error, and the gap would stay.
//
// eth_getLogs IS PASSED THROUGH, and only counted: it has its own rules (a
// refused range is not a refused request) and its own waits.
//
// A DEAD ENDPOINT IS NOT WAITED FOR LAUNCH BY LAUNCH. Once one request has
// used all its tries, the next ones are asked once each until one is answered,
// so a run over many launches fails in seconds and not in hours.

import { isTransient } from './reader.ts';
import type { Rpc } from './rpc.ts';

export interface PatienceOptions {
  /** A refused request is asked again this many times... */
  tries?: number;
  /** ...after backoffMs, then doubling: 0.5 + 1 + 2 + 4 + 8 + 16 s by default. */
  backoffMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface PatientRpc extends Rpc {
  /** How many requests were refused as busy, and asked again or given up. */
  refused(): number;
}

export function patientRpc(rpc: Rpc, opts: PatienceOptions = {}): PatientRpc {
  const tries = opts.tries ?? 6;
  const backoffMs = opts.backoffMs ?? 500;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let refused = 0;
  let down = false;
  return {
    label: rpc.label,
    refused: () => refused,
    async request(args) {
      if (args.method === 'eth_getLogs') {
        return rpc.request(args).catch((e: unknown) => {
          if (isTransient(e)) refused++;
          throw e;
        });
      }
      for (let attempt = 0; ; attempt++) {
        try {
          const answer = await rpc.request(args);
          down = false;
          return answer;
        } catch (e) {
          // A REVERT, A BAD REQUEST: the endpoint's answer, not its mood.
          if (!isTransient(e)) throw e;
          refused++;
          if (down || attempt >= tries) {
            down = true;
            throw e;
          }
          await sleep(backoffMs * 2 ** attempt);
        }
      }
    },
  };
}
