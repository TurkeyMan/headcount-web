// Live values: something read from Serve that a view shows and that should stay current.
//
// A view subscribes to a value and is told when it changes. The core decides when to read again: on a timer
// while anyone is subscribed, at once when asked to after a change, and not at all while nobody looks or the
// window is hidden. Views that show the same thing share one value and one read. Serve has no event stream
// for most state yet; when it gets one, its events call `invalidate` and the timers can grow long.

const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * setTimer(run, ms) and clearTimer(id) default to the host's timers and can be replaced in tests.
 */
export function createLive({ setTimer = (run, ms) => setTimeout(run, ms), clearTimer = id => clearTimeout(id) } = {}) {
  const values = new Map();
  let paused = false;

  /**
   * The live value named `key`, read by load(signal) and read again every `every` milliseconds while watched.
   * Asking for the same key again gives the same value, whatever `load` is passed.
   */
  function watch(key, load, { every = 5000 } = {}) {
    const existing = values.get(key);
    if (existing) return existing.handle;
    const subscribers = new Set();
    let value, error = null, loaded = false, timer = null, running = null, again = false, abort = null;

    const tell = () => { for (const subscriber of [...subscribers]) subscriber(handle); };
    const idle = () => subscribers.size === 0 || paused;
    function schedule() {
      if (timer !== null) { clearTimer(timer); timer = null; }
      if (!idle()) timer = setTimer(() => { timer = null; void read(); }, every);
    }
    /** Reads now. A read already under way is followed by one more, so a change made meanwhile is not missed. */
    function read() {
      if (running) { again = true; return running; }
      if (timer !== null) { clearTimer(timer); timer = null; }
      abort = new AbortController();
      const { signal } = abort;
      running = (async () => {
        try {
          const next = await load(signal);
          if (signal.aborted) return;
          const changed = !loaded || error !== null || !same(value, next);
          value = next; error = null; loaded = true;
          if (changed) tell();
        } catch (failure) {
          if (signal.aborted) return;
          const changed = error === null || error.message !== failure.message;
          error = failure;   // the last good value stays; a view shows it as stale
          if (changed) tell();
        } finally {
          running = null; abort = null;
          if (again && !idle()) { again = false; void read(); }
          else { again = false; schedule(); }
        }
      })();
      return running;
    }
    function stop() {
      if (timer !== null) { clearTimer(timer); timer = null; }
      abort?.abort();
    }

    const handle = {
      key,
      /** The last value read; undefined until the first read finishes. */
      get value() { return value; },
      /** Why the latest read failed, or null. The value is then the last good one. */
      get error() { return error; },
      get loaded() { return loaded; },
      /** Calls `subscriber(handle)` after each change, starting the reads. Gives a function that unsubscribes. */
      subscribe(subscriber) {
        subscribers.add(subscriber);
        if (subscribers.size === 1 && !paused) void read();
        return () => {
          subscribers.delete(subscriber);
          if (subscribers.size === 0) { stop(); values.delete(key); }
        };
      },
      /** Reads again now, for instance after a change. Resolves when the value is current. */
      refresh: () => idle() && !loaded ? Promise.resolve() : read(),
    };
    values.set(key, { handle, read, stop, schedule, watched: () => subscribers.size > 0 });
    return handle;
  }

  return {
    watch,
    /** Reads again every watched value whose key starts with `prefix`; all of them when it is left out. */
    invalidate(prefix = '') {
      for (const [key, entry] of values) if (key.startsWith(prefix) && entry.watched() && !paused) void entry.read();
    },
    /** Stops reading while the window is hidden. */
    pause() { paused = true; for (const entry of values.values()) entry.stop(); },
    /** Starts again, reading everything watched at once. */
    resume() {
      if (!paused) return;
      paused = false;
      for (const entry of values.values()) if (entry.watched()) void entry.read();
    },
  };
}
