# Design

## Context

`policyFor(source)` returns a `Policy` with quota rules only: cap, window, resets, quota-hit test,
and manual link. Pacing lives elsewhere: `DOWNLOAD_GAP_MS` in `lib/actions/download.mjs`,
`PAGE_GAP_MS` in `lib/odp.mjs`, and "one at a time" in the shape of the run loop, which awaits each
file before the next. The ledger's `reserve` reads, appends, reads again, and decides. `appendRecord`
opens the file, finds the last newline, and writes there, which is safe only with one writer.

`add-download-interrupts` lands first. Its stop controller already speaks of every download in
flight.

## Goals / Non-Goals

**Goals:**

- A source's limits in one place, read by the runner and the listing code.
- `uspto` runs behave exactly as today, so the existing tests pass unchanged.
- Concurrency tested even though `uspto` doesn't use it.

**Non-Goals:**

- Choosing limits for any source other than `uspto`.
- Adaptive pacing, such as slowing down after errors.

## Decisions

### 1. `Policy.pacing`

```js
/** @typedef {{ downloadGapMs: number, listingGapMs: number, concurrency: number }} Pacing */
```

`uspto` sets `{ downloadGapMs: 5000, listingGapMs: 1000, concurrency: 1 }`, with a comment citing
ODP's rate-limits page (one call per key at a time, 5 files per 10 s per IP). The listing retry wait
(`RETRY_MS`) stays in `odp.mjs`: it's about error handling, not the source's rate.

_Alternative:_ a separate pacing registry beside the policies. Rejected: a source's limits and
quota rules come from the same terms page, and `--source` already picks one policy.

### 2. A bounded pool in place of the serial loop

The run walks `rows` in order. For each file, the local steps (probe, judge, adopt, space check)
run in the walker, one file at a time. Only the download leg goes to the pool:

- Wait while `concurrency` downloads are in flight.
- Wait until `downloadGapMs` after the last start.
- Reserve, then send without awaiting the result in the walker.

Each download resolves on its own: move into the store, write the record, emit the line. With
`concurrency: 1` the walker waits for the download to finish before the next file, so the order of
events matches today's.

A plain array of in-flight promises and `Promise.race` is enough. No dependency.

_Alternative:_ run the whole per-file step in the pool. Rejected: probing and adopting are local and
quick, and keeping them in the walker leaves only one kind of concurrent work to reason about.

### 3. Stops drain, they don't abort

When a download fails, a refusal stops the run, or the first SIGINT arrives, the walker starts no
new files. Downloads in flight run to their end, as the graceful stop in `add-download-interrupts`
does. Aborting them would waste attempts already counted. Their outcomes are recorded as usual.
The run then exits 2 with the first stop's message. Messages from later stops in the drain go to
stderr as warnings.

_Alternative:_ abort the others on a stop. Rejected for the quota reason. A 429 is the exception
worth noting: other downloads in flight already had their responses, so finishing them costs
nothing more.

### 4. Ledger appends in one process are serialized

The ledger gets an in-process queue: `append` and the read-decide step of `reserve` run one at a
time, chained on a promise. So two attempts never write at the same offset, and each decision sees
every record before it. Across processes, the host lock still allows one runner.

A file is never in flight twice: the walker reaches each file once per run.

### 5. Free space counts what's in flight

The walker keeps the sum of `fileSize` for downloads in flight and adds it to the space check's
need. A `.part` grows as it downloads, so the free space already partly reflects it. Counting the
full listed size overstates the need, which is the safe side.

### 6. Tests through an injected policy

`download` takes an optional `policy`, like `apiBase` and `sleep`, so tests can run concurrency 3
with short gaps against `fakeOdp`. The CLI never passes it. The registry stays `{ uspto }`.

_Alternative:_ a `test` source in the registry. Rejected: it would show up in `--source`'s usage
error and be selectable from the CLI.

## Quota

| Request        | Cost                                                                 |
| -------------- | -------------------------------------------------------------------- |
| A download     | One reserved attempt, as today, whatever the concurrency             |
| A listing page | Metadata quota, as today. One listing per product per run, shared    |
| A drained stop | No new request. Downloads in flight end and are recorded as they end |

For `uspto` nothing changes: concurrency 1 means every request is still sent one at a time.

## Risks / Trade-offs

- [Two downloads in flight ask for the same product listing] → One promise per product, shared, so
  one listing call.
- [A drain after a 429 takes as long as the slowest download in flight] → The stop message comes
  first, and Ctrl-C aborts the rest as usual.
- [Lines out of `list` order surprise a script] → Each line names its file and date. The docs say
  lines come as files resolve.
- [A future source sets concurrency higher than its terms allow] → Each source's change must cite
  the terms it took its limits from (stated in the proposal's out-of-scope note).

## Migration Plan

None. `uspto` keeps its values, and no flag or file format changes.
