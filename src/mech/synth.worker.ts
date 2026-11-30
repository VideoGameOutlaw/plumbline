import { synthesize, type Synthesis } from './fourbar.ts';
import type { V2 } from '../geom/seg.ts';

export interface SynthRequest { path: V2[]; seed: number }
export interface SynthReply { done: boolean; result?: Synthesis; error?: string }

const post = (m: SynthReply): void => { (self as unknown as { postMessage(m: SynthReply): void }).postMessage(m); };

self.onmessage = (ev: MessageEvent<SynthRequest>): void => {
  let a = ev.data.seed >>> 0;
  const rand = (): number => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  try {
    const result = synthesize(ev.data.path, rand, { restarts: 24, report: (r) => post({ done: false, result: r }) });
    post({ done: true, result });
  } catch (err) {
    post({ done: true, error: err instanceof Error ? err.message : 'failed' });
  }
};
