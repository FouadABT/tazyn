import { interpolate, type Vehicle } from "./cars";
import type { CitySnapshot } from "./city";

type Sample = {
  time: number;
  revision?: number;
  arrival: number;
  due: number;
  duration: number;
  seconds: number;
  cars: Vehicle[];
  byId?: Map<string, Vehicle>;
};

// The city socket polls every 200 ms. Keep just over a poll in reserve for a late packet.
// The host measures whole seconds. A real-time controller can produce four revisions in one second.
const POLL_MS = 200;
const RESERVE_MS = 220;
const REALTIME_STEP = 0.25;

/** Playout for the visual layer only. Never extrapolate beyond the last reported position. */
export class VehiclePlayback {
  private samples: Sample[] = [];
  private last?: CitySnapshot | null;
  private reduced = false;

  get moving() {
    return this.samples.length > 1;
  }

  receive(snap: CitySnapshot | null, now: number, reduced: boolean) {
    if (snap === this.last && this.reduced === reduced) return;
    const prior = this.last;
    const previous = this.samples.at(-1);
    const frame = snap?.frame;
    const continuing =
      snap?.status === "running" &&
      prior?.status === "running" &&
      prior.run_id === snap.run_id &&
      prior.speed === snap.speed &&
      prior.run.realtime === snap.run.realtime &&
      !this.reduced &&
      !reduced;
    this.last = snap;
    this.reduced = reduced;
    if (!frame || !snap) {
      this.samples = [];
      return;
    }
    const next: Sample = {
      time: frame.t_s,
      revision: snap.revision,
      arrival: now,
      due: now,
      duration: 0,
      seconds: 0,
      cars: frame.vehicles,
    };
    if (!previous || !continuing || frame.t_s < previous.time) {
      this.samples = [next];
      return;
    }
    const realtime = snap.run.realtime;
    const revisions = snap.revision != null && previous.revision != null ? snap.revision - previous.revision : 1;
    const seconds = realtime ? REALTIME_STEP * revisions : frame.t_s - previous.time;
    if (seconds <= 0) return; // Same-step metadata, including operator actions.
    const speed = realtime ? 1 : Math.max(1, snap.speed);
    const nominal = (seconds * 1000) / speed;
    const cadence = realtime ? REALTIME_STEP * 1000 : Math.max(POLL_MS, 1000 / speed);
    // A long interruption or a hidden tab must not replay a backlog through the city.
    if (now - previous.arrival > cadence + 900 || nominal > cadence + 900 || this.samples.length >= 8) {
      this.samples = [next];
      return;
    }

    const desired = now + cadence + RESERVE_MS;
    const due = previous.due + nominal;
    // Schedule on simulation time. Correct slow clock drift by at most 3% per sample.
    // Only the first segment (or a buffer underrun) needs to build a new reserve.
    const correction = Math.min(0.03, Math.max(-0.03, (desired - due) / 4000));
    next.due = previous.due <= now ? desired : due + nominal * correction;
    next.duration = next.due - Math.max(now, previous.due);
    next.seconds = seconds;
    this.samples.push(next);
  }

  /** Return a fresh array for the painter's depth sort, without mutating the socket data. */
  at(now: number): Vehicle[] {
    while (this.samples.length > 1 && now >= this.samples[1]!.due) this.samples.shift();
    const [from, to] = this.samples;
    if (!from) return [];
    if (!to) return from.cars.slice();
    const fraction = Math.max(0, 1 - (to.due - now) / to.duration);
    from.byId ??= new Map(from.cars.map((v) => [v[0], v]));
    return interpolate(from.byId, to.cars, fraction, to.seconds);
  }
}
