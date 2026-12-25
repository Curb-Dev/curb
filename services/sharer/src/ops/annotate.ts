// A JOB'S FAILURE, SAID ON THE RUN'S OWN PAGE.
//
// GitHub shows a step's log only to someone signed in, and its annotations to
// anyone: on 25 December 2026 a red history-index run said "Process completed
// with exit code 1" and nothing else. A line in GitHub's own form
// (::error title=...::message) puts the reason beside it. Outside GitHub
// Actions nothing is printed: the caller logs the same words anyway.
//
// WHAT IS SAID IS PUBLIC: it passes through redact() first, and an endpoint is
// named by its label, never by its URL.

import { redact } from './secrets.ts';

/** GitHub's own escapes (actions/toolkit command.ts): a message may hold no
 *  raw line break, and a property no comma or colon either. */
const data = (s: string): string => s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const prop = (s: string): string => data(s).replace(/:/g, '%3A').replace(/,/g, '%2C');

export function annotation(level: 'error' | 'warning', title: string, message: string): string {
  return `::${level} title=${prop(redact(title))}::${data(redact(message).slice(0, 500))}`;
}

export function annotate(level: 'error' | 'warning', title: string, message: string, env: NodeJS.ProcessEnv = process.env): void {
  if (env.GITHUB_ACTIONS === 'true') console.log(annotation(level, title, message));
}
