# Tasks

Each group leaves `npm run check` green. Tests use the local fake S3, never live R2 or ODP calls.

## 1. Progress for stores

- [x] 1.1 Add optional `progress` and `sleep` to `StoreOptions` in `lib/store/store.mjs`, pass them
      from `download` through `openStores` and `openStore`, and have disk ignore them. Verify with
      a `stores.test.mjs` case that a store's `create` receives them
- [x] 1.2 Add the `store-retry` event (`location`, `file`, `failure`, `waitMs`) to
      `lib/progress.mjs`, printed as `<file>: <location>: <failure>; retrying in <wait>` in yellow,
      at every level except quiet. Verify with a progress test asserting the literal line from the
      "S3 retry" scenario, and run `npm run check`

## 2. Retries in the S3 store

- [x] 2.1 Let the fake S3 in `test/helpers.mjs` fail a request a set number of times, then answer
      normally, and drop the connection partway through a body. Verify with the tests in 2.3
- [x] 2.2 In `lib/store/s3.mjs`, attach the HTTP status to the `StopError` from `refused`, and add a
      `withRetry` wrapper: 3 attempts, waits of 5 s then 30 s through the injected `sleep`, a
      `store-retry` event before each wait. It retries 5xx, 429, network errors, and `StallError`.
      It never retries other statuses, aborts, `EEXIST`, or `SourceMismatchError`. Wrap the bucket
      check, `head`, `get`, and `put`. A retried `get` deletes its partial file first. Verify with
      the tests in 2.3
- [x] 2.3 Add S3 store tests for "One HTTP 500 on a probe", "Upload connection drops", "Three
      failures", and "Not retried" (403, 404 bucket, and a mismatched source each make one
      request), asserting request counts, waits, and events as literal values. Run
      `npm run check`

## 3. A retried upload that finds its own object

- [x] 3.1 On a 412 to a retried `put` attempt, compare the object with what was sent through the
      existing `head` check. Return on a match, throw `EEXIST` otherwise, and keep a first-attempt
      412 as `EEXIST`. Verify with a fake S3 that stores the object and then drops the response
      ("Response lost after the object was stored"), and a case where a different object is there
- [x] 3.2 Add a download test where an upload fails once with HTTP 500 and the file still ends
      `copied`, with a `store-retry` event and no ODP request. Run `npm run check`

## 4. Docs

- [x] 4.1 In the S3 stores section of `docs/downloads.md`, say which failures are retried and how
      long a run waits, and update the "copy to <store> failed" row to say it's after three tries.
      Run `npm run check`

## Workflow follow-up

- Archive with `/opsx:archive add-store-retries` once the tasks are done.
