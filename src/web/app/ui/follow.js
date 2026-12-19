// Keeping a view current: a view follows the values it shows and is told when to stop.

/**
 * The lifetime of one view. `follow(source, draw)` calls draw() whenever the source changes; a source is anything with
 * subscribe(listener) that gives a function to stop, such as a store or a live value. `end()` stops them all.
 */
export function createLifetime() {
  const stops = [];
  return {
    follow(source, draw) { stops.push(source.subscribe(() => draw())); },
    /** Has `stop` called when the view ends. */
    until(stop) { stops.push(stop); },
    end() { for (const stop of stops.splice(0)) stop(); },
  };
}

/** A value that never changes, in the shape of a live one: { value, loaded, error, subscribe }. */
export const still = value => ({ value, loaded: true, error: null, subscribe: () => () => {} });
