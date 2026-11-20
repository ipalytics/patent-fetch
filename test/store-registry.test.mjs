import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { openStore, schemeOf } from "../lib/store/registry.mjs";

describe("schemeOf", () => {
  test("a path has no scheme, so it's file", () => {
    assert.equal(schemeOf("/Volumes/pat/store"), "file");
    assert.equal(schemeOf("./store"), "file");
    assert.equal(schemeOf("C:\\store"), "file");
  });

  test("reads a scheme of two or more characters, lowercased", () => {
    assert.equal(schemeOf("file:///x"), "file");
    assert.equal(schemeOf("S3://bucket/raw"), "s3");
    assert.equal(schemeOf("ftp://x"), "ftp");
  });
});

describe("openStore", () => {
  test("a path opens a disk store there", async () => {
    const store = await openStore({ location: "/Volumes/pat/store", env: {} });

    assert.equal(store.kind, "disk");
    assert.equal(store.location, "/Volumes/pat/store");
  });

  test("a file: URL opens a disk store at its path", async () => {
    const store = await openStore({ location: "file:///x", env: {} });

    assert.equal(store.kind, "disk");
    assert.equal(store.location, "/x");
  });

  test("a drive letter is a path", async () => {
    const store = await openStore({ location: "C:\\x", env: {} });

    assert.equal(store.kind, "disk");
    assert.equal(store.location, "C:\\x");
  });

  test("an unknown scheme is a usage error naming it", async () => {
    await assert.rejects(openStore({ location: "ftp://x", env: {} }), {
      name: "UsageError",
      message: "--store: unknown store scheme ftp (known: file, s3)",
    });
  });
});
