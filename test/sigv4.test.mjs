import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { encodeRfc3986, signRequest } from "../lib/store/sigv4.mjs";

const EMPTY_SHA = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const DOCS_KEY = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY";

describe("signRequest: AWS test suite get-vanilla", () => {
  // From the AWS SigV4 test suite (aws-sig-v4-test-suite, get-vanilla).
  const signed = signRequest({
    method: "GET",
    url: "https://example.amazonaws.com/",
    region: "us-east-1",
    service: "service",
    accessKeyId: "AKIDEXAMPLE",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
    payloadHash: EMPTY_SHA,
    payloadHeader: false,
    now: () => "2015-08-30T12:36:00.000Z",
  });

  test("canonical request", () => {
    assert.equal(
      signed.canonicalRequest,
      [
        "GET",
        "/",
        "",
        "host:example.amazonaws.com",
        "x-amz-date:20150830T123600Z",
        "",
        "host;x-amz-date",
        EMPTY_SHA,
      ].join("\n"),
    );
  });

  test("string to sign", () => {
    assert.equal(
      signed.stringToSign,
      [
        "AWS4-HMAC-SHA256",
        "20150830T123600Z",
        "20150830/us-east-1/service/aws4_request",
        "bb579772317eb040ac9ed261061d46c1f17a8133879d6129b6e1c25292927e63",
      ].join("\n"),
    );
  });

  test("authorization", () => {
    assert.deepEqual(signed.headers, {
      "x-amz-date": "20150830T123600Z",
      authorization:
        "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31",
    });
  });
});

// From the AWS S3 docs, "Signature Calculations for the Authorization Header: Transferring
// Payload in a Single Chunk".
describe("signRequest: S3 docs GET object with a Range", () => {
  const signed = signRequest({
    method: "GET",
    url: "https://examplebucket.s3.amazonaws.com/test.txt",
    headers: { Range: "bytes=0-9" },
    region: "us-east-1",
    accessKeyId: "AKIAIOSFODNN7EXAMPLE",
    secretAccessKey: DOCS_KEY,
    payloadHash: EMPTY_SHA,
    now: () => "2013-05-24T00:00:00.000Z",
  });

  test("canonical request", () => {
    assert.equal(
      signed.canonicalRequest,
      [
        "GET",
        "/test.txt",
        "",
        "host:examplebucket.s3.amazonaws.com",
        "range:bytes=0-9",
        `x-amz-content-sha256:${EMPTY_SHA}`,
        "x-amz-date:20130524T000000Z",
        "",
        "host;range;x-amz-content-sha256;x-amz-date",
        EMPTY_SHA,
      ].join("\n"),
    );
  });

  test("string to sign", () => {
    assert.equal(
      signed.stringToSign,
      [
        "AWS4-HMAC-SHA256",
        "20130524T000000Z",
        "20130524/us-east-1/s3/aws4_request",
        "7344ae5b7ee6c3e7e6b0fe0640412a37625d1fbfff95c48bbb2dc43964946972",
      ].join("\n"),
    );
  });

  test("signature", () => {
    assert.equal(
      signed.signature,
      "f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
    );
    assert.equal(
      signed.headers.authorization,
      "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
    );
  });
});

describe("signRequest: S3 docs vectors", () => {
  /** @param {Partial<Parameters<typeof signRequest>[0]>} opts */
  const sign = (opts) =>
    signRequest({
      method: "GET",
      url: "",
      region: "us-east-1",
      accessKeyId: "AKIAIOSFODNN7EXAMPLE",
      secretAccessKey: DOCS_KEY,
      payloadHash: EMPTY_SHA,
      now: () => "2013-05-24T00:00:00.000Z",
      ...opts,
    });

  test("PUT object encodes $ in the path and signs extra headers", () => {
    const signed = sign({
      method: "PUT",
      url: "https://examplebucket.s3.amazonaws.com/test$file.text",
      headers: {
        date: "Fri, 24 May 2013 00:00:00 GMT",
        "x-amz-storage-class": "REDUCED_REDUNDANCY",
      },
      payloadHash: "44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072",
    });

    assert.equal(
      signed.signature,
      "98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd",
    );
  });

  test("GET lifecycle has a query name with no value", () => {
    const signed = sign({ url: "https://examplebucket.s3.amazonaws.com/?lifecycle" });

    assert.equal(
      signed.signature,
      "fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543",
    );
  });

  test("GET bucket sorts and encodes query parameters", () => {
    const signed = sign({ url: "https://examplebucket.s3.amazonaws.com/?prefix=J&max-keys=2" });

    assert.equal(
      signed.signature,
      "34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7",
    );
  });
});

describe("signRequest: unsigned payload", () => {
  test("defaults to UNSIGNED-PAYLOAD and s3", () => {
    const { headers, stringToSign } = signRequest({
      method: "HEAD",
      url: "https://x.example/bucket/key",
      region: "auto",
      accessKeyId: "AKID",
      secretAccessKey: "SECRET",
      now: () => "2024-01-02T03:04:05.678Z",
    });

    assert.equal(headers["x-amz-content-sha256"], "UNSIGNED-PAYLOAD");
    assert.equal(headers["x-amz-date"], "20240102T030405Z");
    assert.match(stringToSign, /\n20240102\/auto\/s3\/aws4_request\n/);
    assert.equal(headers.host, undefined);
  });
});

describe("signRequest: header values", () => {
  test("are sent as given, and trimmed with spaces collapsed only when signed", () => {
    const { headers, canonicalRequest } = signRequest({
      method: "PUT",
      url: "https://x.example/bucket/key",
      headers: { "X-Amz-Meta-Note": " a  b " },
      region: "auto",
      accessKeyId: "AKID",
      secretAccessKey: "SECRET",
      now: () => "2024-01-02T03:04:05.678Z",
    });

    assert.equal(headers["x-amz-meta-note"], " a  b ");
    assert.match(canonicalRequest, /\nx-amz-meta-note:a b\n/);
  });
});

describe("encodeRfc3986", () => {
  test("encodes everything but unreserved characters", () => {
    assert.equal(encodeRfc3986("a b/c$d!'()*~-_."), "a%20b%2Fc%24d%21%27%28%29%2A~-_.");
  });
});

describe("signRequest: secrets", () => {
  const SECRET = "s3cr3t-DO-NOT-LEAK";
  const base = {
    method: /** @type {const} */ ("GET"),
    url: "https://x.example/bucket/key",
    region: "auto",
    accessKeyId: "AKID",
    secretAccessKey: SECRET,
  };

  test("the secret is in no header, canonical request, or string to sign", () => {
    const signed = signRequest({ ...base, now: () => "2024-01-02T03:04:05.000Z" });

    assert.equal(JSON.stringify(signed).includes(SECRET), false);
  });

  test("no error message includes the secret", () => {
    const attempts = [
      () => signRequest({ ...base, now: () => "yesterday" }),
      () => signRequest({ ...base, method: /** @type {"GET"} */ ("DELETE") }),
      () => signRequest({ ...base, accessKeyId: "" }),
      () => signRequest({ ...base, url: "not a url" }),
    ];

    for (const attempt of attempts) {
      assert.throws(attempt, (err) => {
        assert.equal(/** @type {Error} */ (err).message.includes(SECRET), false);
        return true;
      });
    }
  });
});
