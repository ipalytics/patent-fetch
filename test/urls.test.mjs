import assert from "node:assert/strict";
import { test } from "node:test";

import { apiUrl, humanUrl } from "../lib/urls.mjs";

const path = "PTGRXML/2024/ipg240102.zip";

test("humanUrl", () => {
  assert.equal(
    humanUrl(path),
    "https://data.uspto.gov/ui/datasets/products/files/PTGRXML/2024/ipg240102.zip",
  );
});

test("apiUrl", () => {
  assert.equal(
    apiUrl(path),
    "https://api.uspto.gov/api/v1/datasets/products/files/PTGRXML/2024/ipg240102.zip",
  );
});
