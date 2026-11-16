import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { StopError } from "../lib/errors.mjs";
import { stopController, stopMessage, withStop } from "../lib/stop.mjs";
import { fakeSignals } from "./helpers.mjs";

const setup = () => {
  const source = fakeSignals();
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
  });

  test("no message with nothing in flight", () => {
    const { source, warnings } = setup();
    source.send("SIGINT");
    assert.deepEqual(warnings, []);
  });
});

describe("stopController: stored downloads", () => {
  test("only files stored after the first SIGINT are finished", () => {
    const { source, stop } = setup();
    stop.stored("a.zip");
    source.send("SIGINT");
    stop.stored("b.zip");
    assert.deepEqual(stop.finished(), ["b.zip"]);
  });

  test("a download that resolves after the SIGINT isn't finished until it's stored", async () => {
    const { source, stop } = setup();
    source.send("SIGINT");
    await stop.track({ name: "a.zip", fn: async () => "rejected" });
    assert.deepEqual(stop.finished(), []);
  });
});

describe("withStop", () => {
  test("returns fn's result with no signal, and removes the handlers", async () => {
    const source = fakeSignals();
    assert.equal(await withStop({ warn: () => {}, source, fn: async () => "ok" }), "ok");
    assert.deepEqual([source.count("SIGINT"), source.count("SIGTERM")], [0, 0]);
  });

  test("returns fn's result when fn completes after a SIGINT", async () => {
    const source = fakeSignals();
    const result = await withStop({
      warn: () => {},
      source,
      fn: async () => {
        source.send("SIGINT");
        return "ok";
      },
    });
    assert.equal(result, "ok");
  });

  test("a graceful stop names the files stored after it", async () => {
    const source = fakeSignals();
    await assert.rejects(
      withStop({
        warn: () => {},
        source,
        fn: async (stop) => {
          source.send("SIGINT");
          stop.stored("a.zip");
          stop.stopping.throwIfAborted();
        },
      }),
      {
        name: "StopError",
        message: "stopped by SIGINT after finishing a.zip; run again to continue",
      },
    );
  });

  test("a graceful stop with nothing stored", async () => {
    const source = fakeSignals();
    await assert.rejects(
      withStop({
        warn: () => {},
        source,
        fn: async (stop) => {
          source.send("SIGINT");
          stop.stopping.throwIfAborted();
        },
      }),
      { name: "StopError", message: "stopped by SIGINT; run again to continue" },
    );
  });

  test("an abort says interrupted", async () => {
    const source = fakeSignals();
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

  test("fn's own StopError is thrown as it is", async () => {
    const source = fakeSignals();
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

  test("stopMessage says when nothing is left", () => {
    const { source, stop } = setup();
    source.send("SIGINT");
    stop.stored("a.zip");
    assert.equal(
      stopMessage({ stop, left: false }),
      "stopped by SIGINT after finishing a.zip; nothing left in range",
    );
  });

  test("an unexpected error after a signal is thrown as it is, not as a stop", async () => {
    const source = fakeSignals();
    await assert.rejects(
      withStop({
        warn: () => {},
        source,
        fn: async () => {
          source.send("SIGINT");
          throw new Error("EACCES: permission denied");
        },
      }),
      { name: "Error", message: "EACCES: permission denied" },
    );
  });
});
