/**
 * A smooth video clock. The YouTube player's getCurrentTime() is read a few
 * times a second; between readings the clock runs on the browser's own
 * timer, so the lyrics sweep moves every frame. Small disagreements are
 * blended in rather than jumped to, and the time never steps backwards by a
 * hair while playing. A real seek (more than 0.5 s) is followed at once.
 */

export interface ClockReading {
  /** Seconds into the video. */
  time: number;
  playing: boolean;
  /** Playback rate, normally 1. */
  rate: number;
}

export interface VideoClock {
  /** Take a reading from the player. Call a few times a second and after any seek or state change. */
  sample(at?: number): void;
  /** The best estimate of the video time now. */
  now(at?: number): number;
}

const BLEND = 0.25; // how much of a small disagreement to take per reading
const JUMP = 0.5; // s: a bigger disagreement is a seek, followed at once
const STEP_BACK = 0.25; // s: hold steady rather than step back by less than this

export function createClock(read: () => ClockReading, timer: () => number = () => performance.now()): VideoClock {
  let base = 0; // video seconds at baseAt
  let baseAt = 0; // timer ms
  let playing = false;
  let rate = 1;
  let shown = 0;

  const estimate = (at: number) => (playing ? base + ((at - baseAt) / 1000) * rate : base);

  return {
    sample(at = timer()) {
      const reading = read();
      const guess = estimate(at);
      const drift = reading.time - guess;
      if (playing && reading.playing && Math.abs(drift) < JUMP) {
        base = guess + drift * BLEND;
      } else {
        base = reading.time;
        if (Math.abs(drift) >= JUMP || !reading.playing) shown = reading.time;
      }
      baseAt = at;
      playing = reading.playing;
      rate = reading.rate || 1;
    },

    now(at = timer()) {
      const t = estimate(at);
      if (playing && t < shown && shown - t < STEP_BACK) return shown;
      shown = t;
      return t;
    },
  };
}
