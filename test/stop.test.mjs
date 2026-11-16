import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { StopError } from "../lib/errors.mjs";
import { stopController, withStop } from "../lib/stop.mjs";

/** A fake signal source: `send` delivers a signal, and `raised` records re-raises. */
const fakeSource = () => {
  /** @type {Map<string, Set<(signal: NodeJS.Signals) => void>>} */
  const handlers = new Map();
  /** @type {NodeJS.Signals[]} */
  const raised = [];

  return {
    raised,
    /** @param {NodeJS.Signals} signal */
    count: (signal) => handlers.get(signal)?.size ?? 0,
    /** @param {NodeJS.Signals} signal */
    send: (signal) => {
      for (const handler of handlers.get(signal) ?? []) {
        handler(signal);
      }
    },
    /** @type {import("../lib/stop.mjs").SignalSource["on"]} */
    on: (signal, handler) => {
      handlers.set(signal, (handlers.get(signal) ?? new Set()).add(handler));
    },
    /** @type {import("../lib/stop.mjs").SignalSource["off"]} */
    off: (signal, handler) => {
      handlers.get(signal)?.delete(handler);
    },
    /** @param {NodeJS.Signals} signal */
    raise: (signal) => {
      raised.push(signal);
    },
  };
};

const setup = () => {
  const source = fakeSource();
  const time = { ms: 0 };
  /** @type {string[]} */
  const warnings = [];
  const stop = stopController({
    warn: (m) => warnings.push(m),
    source,
    now: () => time.ms,
  });

  return { source, time, warnings, stop };
};

describe("stopController: stages", () => {
  test("the first SIGINT sets stopping only", () => {
    const { source, stop } = setup();
    source.send("SIGINT");
    assert.deepEqual(
      [stop.stopping.aborted, stop.abort.aborted, stop.caught()],
      [true, false, "SIGINT"],
    );
  });

  test("a second SIGINT over 1 s later sets abort", () => {
    const { source, time, stop } = setup();
    source.send("SIGINT");
    time.ms = 1001;
    source.send("SIGINT");
    assert.deepEqual([stop.stopping.aborted, stop.abort.aborted], [true, true]);
  });

  test("SIGTERM sets both at once", () => {
    const { source, stop } = setup();
    source.send("SIGTERM");
    assert.deepEqual(
      [stop.stopping.aborted, stop.abort.aborted, stop.caught()],
      [true, true, "SIGTERM"],
    );
  });

  test("SIGTERM soon after a SIGINT isn't coalesced", () => {
    const { source, time, stop } = setup();
    source.send("SIGINT");
    time.ms = 100;
    source.send("SIGTERM");
    assert.equal(stop.abort.aborted, true);
  });
});

describe("stopController: coalescing", () => {
  test("a SIGINT within 1 s of the last counts as the same one", () => {
    const { source, time, stop } = setup();
    source.send("SIGINT");
    time.ms = 100;
    source.send("SIGINT");
    time.ms = 1000;
    source.send("SIGINT");
    assert.deepEqual([stop.stopping.aborted, stop.abort.aborted], [true, false]);
  });

  test("the window runs from the last counted SIGINT", () => {
    const { source, time, stop } = setup();
    source.send("SIGINT");
    time.ms = 600;
    source.send("SIGINT");
    time.ms = 1200;
    source.send("SIGINT");
    assert.equal(stop.abort.aborted, true);
  });
});

describe("stopController: last signal", () => {
  test("a signal after abort removes the handlers and re-raises itself", () => {
    const { source, time, stop } = setup();
    source.send("SIGINT");
    time.ms = 2000;
    source.send("SIGINT");
    time.ms = 4000;
    source.send("SIGINT");
    assert.deepEqual(source.raised, ["SIGINT"]);
    assert.deepEqual([source.count("SIGINT"), source.count("SIGTERM")], [0, 0]);
    assert.equal(stop.abort.aborted, true);
  });

  test("a doubled keypress after abort is coalesced, not raised", () => {
    const { source, time } = setup();
    source.send("SIGINT");
    time.ms = 2000;
    source.send("SIGINT");
    time.ms = 2100;
    source.send("SIGINT");
    assert.deepEqual(source.raised, []);
  });

  test("two SIGTERMs re-raise SIGTERM", () => {
    const { source } = setup();
    source.send("SIGTERM");
    source.send("SIGTERM");
    assert.deepEqual(source.raised, ["SIGTERM"]);
  });

  test("close removes the handlers", () => {
    const { source, stop } = setup();
    assert.deepEqual([source.count("SIGINT"), source.count("SIGTERM")], [1, 1]);
    stop.close();
    assert.deepEqual([source.count("SIGINT"), source.count("SIGTERM")], [0, 0]);
  });
});

describe("stopController: tracked downloads", () => {
  test("the first SIGINT names every download in flight", async () => {
    const { source, warnings, stop } = setup();
    /** @type {(() => void)[]} */
    const releases = [];
    const hold = () =>
      new Promise((resolve) => {
        releases.push(() => resolve("done"));
      });
    const a = stop.track({ name: "a.zip", fn: hold });
    const b = stop.track({ name: "b.zip", fn: hold });

    source.send("SIGINT");
    for (const release of releases) {
      release();
    }

    assert.deepEqual(await Promise.all([a, b]), ["done", "done"]);
    assert.deepEqual(warnings, ["finishing a.zip, b.zip, then stopping; Ctrl-C again aborts them"]);
    assert.deepEqual(stop.finished(), ["a.zip", "b.zip"]);
  });

  test("no message with nothing in flight, and a download done before the signal isn't finished after it", async () => {
    const { source, warnings, stop } = setup();
    await stop.track({ name: "a.zip", fn: async () => "done" });
    source.send("SIGINT");
    assert.deepEqual(warnings, []);
    assert.deepEqual(stop.finished(), []);
  });

  test("a failed download isn't finished", async () => {
    const { source, stop } = setup();
    source.send("SIGINT");
    await assert.rejects(
      stop.track({
        name: "a.zip",
        fn: async () => {
          throw new Error("boom");
        },
      }),
      { message: "boom" },
    );
    assert.deepEqual(stop.finished(), []);
  });
});

describe("withStop", () => {
  test("returns fn's result with no signal, and removes the handlers", async () => {
    const source = fakeSource();
    assert.equal(await withStop({ warn: () => {}, source, fn: async () => "ok" }), "ok");
    assert.deepEqual([source.count("SIGINT"), source.count("SIGTERM")], [0, 0]);
  });

  test("a graceful stop names the files finished after it", async () => {
    const source = fakeSource();
    await assert.rejects(
      withStop({
        warn: () => {},
        source,
        fn: async (stop) => {
          await stop.track({
            name: "a.zip",
            fn: async () => {
              source.send("SIGINT");
            },
          });
          stop.stopping.throwIfAborted();
        },
      }),
      {
        name: "StopError",
        message: "stopped by SIGINT after finishing a.zip; run again to continue",
      },
    );
  });

  test("a graceful stop with nothing finished", async () => {
    const source = fakeSource();
    await assert.rejects(
      withStop({
        warn: () => {},
        source,
        fn: async () => {
          source.send("SIGINT");
          return "ok";
        },
      }),
      { name: "StopError", message: "stopped by SIGINT; run again to continue" },
    );
  });

  test("an abort says interrupted", async () => {
    const source = fakeSource();
    await assert.rejects(
      withStop({
        warn: () => {},
        source,
        fn: async (stop) => {
          source.send("SIGTERM");
          stop.abort.throwIfAborted();
        },
      }),
      { name: "StopError", message: "interrupted by SIGTERM; stopped the run" },
    );
  });

  test("fn's own StopError wins", async () => {
    const source = fakeSource();
    await assert.rejects(
      withStop({
        warn: () => {},
        source,
        fn: async () => {
          source.send("SIGINT");
          throw new StopError("a.zip: download ended");
        },
      }),
      { name: "StopError", message: "a.zip: download ended" },
    );
  });
});
