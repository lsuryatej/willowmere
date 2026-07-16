// Interpolation buffer for the partner's PlayerState. Renders NET.interpDelayMs
// in the past (smooths out jitter from the 15Hz `state` send rate + network
// jitter), and extrapolates via velocity up to NET.extrapolateMaxMs when a
// fresher snapshot hasn't arrived yet.
import { NET } from '../../shared/constants';
import type { PlayerState } from '../../shared/protocol';

interface Sample {
  recvTime: number; // performance.now() at receipt (local clock, not sender's)
  s: PlayerState;
}

export interface InterpolatedTransform {
  p: [number, number, number];
  ry: number;
  anim: string;
  emote?: string;
}

const MAX_BUFFERED_SAMPLES = 30;

export class RemoteStateBuffer {
  private samples: Sample[] = [];

  push(s: PlayerState): void {
    this.samples.push({ recvTime: performance.now(), s });
    if (this.samples.length > MAX_BUFFERED_SAMPLES) this.samples.shift();
  }

  hasData(): boolean {
    return this.samples.length > 0;
  }

  reset(): void {
    this.samples = [];
  }

  /** Call once per render frame; returns null until the first sample arrives. */
  sample(now: number = performance.now()): InterpolatedTransform | null {
    const n = this.samples.length;
    if (n === 0) return null;

    const renderTime = now - NET.interpDelayMs;
    const latest = this.samples[n - 1];

    if (n === 1 || renderTime >= latest.recvTime) {
      return this.extrapolate(latest, renderTime);
    }

    const first = this.samples[0];
    if (renderTime <= first.recvTime) {
      return toTransform(first.s);
    }

    for (let i = 0; i < n - 1; i++) {
      const a = this.samples[i];
      const b = this.samples[i + 1];
      if (renderTime >= a.recvTime && renderTime <= b.recvTime) {
        const span = b.recvTime - a.recvTime;
        const t = span > 0 ? (renderTime - a.recvTime) / span : 0;
        return {
          p: lerp3(a.s.p, b.s.p, t),
          ry: lerpAngle(a.s.ry, b.s.ry, t),
          anim: t < 0.5 ? a.s.anim : b.s.anim,
          emote: t < 0.5 ? a.s.emote : b.s.emote,
        };
      }
    }
    return this.extrapolate(latest, renderTime);
  }

  private extrapolate(latest: Sample, renderTime: number): InterpolatedTransform {
    const aheadMs = Math.min(Math.max(renderTime - latest.recvTime, 0), NET.extrapolateMaxMs);
    const aheadSec = aheadMs / 1000;
    const [px, py, pz] = latest.s.p;
    const [vx, vy, vz] = latest.s.v;
    return {
      p: [px + vx * aheadSec, py + vy * aheadSec, pz + vz * aheadSec],
      ry: latest.s.ry,
      anim: latest.s.anim,
      emote: latest.s.emote,
    };
  }
}

function toTransform(s: PlayerState): InterpolatedTransform {
  return { p: [s.p[0], s.p[1], s.p[2]], ry: s.ry, anim: s.anim, emote: s.emote };
}

function lerp3(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

// Shortest-path angle interpolation so a partner turning through +/-pi
// doesn't spin the long way around.
function lerpAngle(a: number, b: number, t: number): number {
  let diff = (b - a) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}
