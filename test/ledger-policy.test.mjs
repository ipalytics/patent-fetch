import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { describe, test } from "node:test";

import { catalogPath } from "../lib/catalog.mjs";
import { LEDGER_OFF_NOTICE, ledgerNotices, ledgerSetting } from "../lib/ledger/enabled.mjs";
import {
  findHost,
  hostFile,
  loadHost,
  resolveHost,
  sanitizeHostName,
  saveHost,
} from "../lib/ledger/host.mjs";
import { describeLink, manualLink } from "../lib/ledger/link.mjs";
import { policyFor } from "../lib/ledger/policy.mjs";
import { tempDir } from "./helpers.mjs";

describe("ledger: policy", () => {
  test("policyFor uspto: cap, quota hit, key variable", () => {
    const policy = policyFor("uspto");
    assert.equal(policy.cap, 15);
    assert.equal(policy.keyEnv, "USPTO_API_KEY");
    assert.equal(policy.isQuotaHit(429), true);
    assert.equal(policy.isQuotaHit(500), false);
    assert.equal(policy.resetAfter("2026-11-14T23:00:00.000Z"), "2026-11-15T00:00:00.000Z");
    assert.equal(policy.windowStart("2026-07-01T12:00:00.000Z"), "2025-07-01T12:00:00.000Z");
  });

  test("policyFor an unknown source is a usage error", () => {
    assert.throws(() => policyFor("nowhere"), {
      name: "UsageError",
      message: '--source: unknown source "nowhere" (known: uspto)',
    });
    assert.throws(() => policyFor("toString"), { name: "UsageError" });
  });
});

describe("ledger: manual link", () => {
  test("catalogPath finds weekly files and their year folders", () => {
    assert.equal(
      catalogPath({ product: "PTGRXML", file: "ipg240102.zip" }),
      "PTGRXML/2024/ipg240102.zip",
    );
    assert.equal(
      catalogPath({ product: "PTGRXML", file: "pg020101.zip" }),
      "PTGRXML/2002/pg020101.zip",
    );
    assert.equal(
      catalogPath({ product: "PTGRAPS", file: "pftaps19860624_wk25.zip" }),
      "PTGRAPS/1986/pftaps19860624_wk25.zip",
    );
    assert.equal(
      catalogPath({ product: "APPXML", file: "ipa230713_r1.zip" }),
      "APPXML/2023/ipa230713_r1.zip",
    );
    assert.equal(catalogPath({ product: "APPXML", file: "ipg240102.zip" }), null);
    assert.equal(catalogPath({ product: "PTGRXML", file: "ipg240103.zip" }), null);
    assert.equal(catalogPath({ product: "PTAPPCLM", file: "x.zip" }), null);
  });

  test("manualLink: a recorded path", () => {
    assert.deepEqual(
      manualLink({
        file: "PTGRAPS/pftaps19860624_wk25.zip",
        path: "PTGRAPS/1986/pftaps19860624_wk25.zip",
      }),
      {
        url: "https://data.uspto.gov/ui/datasets/products/files/PTGRAPS/1986/pftaps19860624_wk25.zip",
        exact: true,
      },
    );
  });

  test("manualLink: a catalog path with no record", () => {
    assert.deepEqual(manualLink({ file: "PTGRXML/ipg240102.zip" }), {
      url: "https://data.uspto.gov/ui/datasets/products/files/PTGRXML/2024/ipg240102.zip",
      exact: true,
    });
  });

  test("manualLink: a non-catalog product's page, in lower case", () => {
    const link = manualLink({ file: "PTAPPCLM/x.zip" });
    assert.deepEqual(link, {
      url: "https://data.uspto.gov/bulkdata/datasets/ptappclm",
      exact: false,
    });
    assert.equal(
      describeLink(link),
      "find the file on https://data.uspto.gov/bulkdata/datasets/ptappclm and download it by hand (the website allows a few tries per file)",
    );
  });
});

describe("ledger: on or off", () => {
  test("ledgerSetting: off by default, on by flag or variable, --no-ledger wins", () => {
    assert.deepEqual(ledgerSetting({ env: {} }), { on: false });
    assert.deepEqual(ledgerSetting({ ledgerDir: "/f", env: {} }), { on: true, dir: "/f" });
    assert.deepEqual(ledgerSetting({ env: { PATENT_FETCH_LEDGER_DIR: "/v" } }), {
      on: true,
      dir: "/v",
    });
    assert.deepEqual(ledgerSetting({ ledgerDir: "/f", env: { PATENT_FETCH_LEDGER_DIR: "/v" } }), {
      on: true,
      dir: "/f",
    });
    assert.deepEqual(
      ledgerSetting({ ledgerDir: "/f", noLedger: true, env: { PATENT_FETCH_LEDGER_DIR: "/v" } }),
      { on: false },
    );
  });

  test("the off notice is one line, only when off", () => {
    assert.deepEqual(ledgerNotices({ on: false }), [LEDGER_OFF_NOTICE]);
    assert.equal(LEDGER_OFF_NOTICE, "ledger off; per-file download quota is not tracked");
    assert.deepEqual(ledgerNotices({ on: true, dir: "/f" }), []);
  });
});

describe("ledger: host name", () => {
  test("host name: saved, reused, overridden, and kept out of the ledger directory", async () => {
    const state = await tempDir();
    const ledgerDir = await tempDir();
    const env = { XDG_STATE_HOME: state };

    assert.equal(await loadHost(env), null);
    assert.equal(await saveHost({ name: "studio", env }), join(state, "patent-fetch", "host"));
    assert.equal(hostFile(env), join(state, "patent-fetch", "host"));
    assert.equal(await resolveHost({ env }), "studio");
    assert.equal(await resolveHost({ env: { ...env, PATENT_FETCH_HOST: "ci-1" } }), "ci-1");
    assert.equal(
      await resolveHost({ host: "laptop", env: { ...env, PATENT_FETCH_HOST: "ci-1" } }),
      "laptop",
    );
    assert.deepEqual(await readdir(ledgerDir), []);
  });

  test("host name: HOME is used when XDG_STATE_HOME is unset", () => {
    assert.equal(hostFile({ HOME: "/home/x" }), "/home/x/.local/state/patent-fetch/host");
  });

  test("host name: invalid names are usage errors", async () => {
    const env = { XDG_STATE_HOME: await tempDir() };
    await assert.rejects(findHost({ host: "Studio", env }), {
      name: "UsageError",
      message: /^--host: invalid host name "Studio"/,
    });
    await assert.rejects(findHost({ host: "a".repeat(64), env }), { name: "UsageError" });
    await assert.rejects(findHost({ env: { ...env, PATENT_FETCH_HOST: "a.b" } }), {
      message: /^PATENT_FETCH_HOST: invalid host name/,
    });
  });

  test("host name: none stops, saying to run ledger init", async () => {
    await assert.rejects(resolveHost({ env: { XDG_STATE_HOME: await tempDir() } }), {
      name: "StopError",
      message: "no host name for this machine; run `patent-fetch ledger init`, or pass --host",
    });
  });

  test("sanitizeHostName", () => {
    assert.equal(sanitizeHostName("Ryans-MacBook-Pro.local"), "ryans-macbook-pro");
    assert.equal(sanitizeHostName("my_box 2"), "my-box-2");
    assert.equal(sanitizeHostName("---"), "host");
    assert.equal(sanitizeHostName("x".repeat(70)).length, 63);
  });
});
