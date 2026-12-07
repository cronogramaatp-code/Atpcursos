import { test } from "node:test";
import assert from "node:assert/strict";
import { DAY_SECONDS, releaseOffsetSeconds, releaseAt, releaseIsDue } from "../src/domain/release-policy";

test("single file immediately accessible after verified payment", () => {
  assert.equal(releaseOffsetSeconds(0, 1), 0);
  assert.equal(releaseIsDue("paid", 1000, 0, 1000), true);
});
test("two files: last is never released before seven full days", () => {
  const offset = releaseOffsetSeconds(1, 2, 20);
  assert.equal(offset, 7 * DAY_SECONDS);
  assert.equal(releaseIsDue("paid", 1000, offset, 1000 + offset - 1), false);
  assert.equal(releaseIsDue("paid", 1000, offset, 1000 + offset), true);
});
test("large combo has no artificial file-count ceiling", () => {
  for (const count of [2, 30, 1000, 10000]) {
    const offsets = Array.from({length: count}, (_, i) => releaseOffsetSeconds(i, count, 3));
    assert.equal(offsets[0], 0);
    assert.equal(offsets[count - 1], 7 * DAY_SECONDS);
    assert.ok(offsets.every((x,i) => i === 0 || x >= offsets[i-1]));
  }
});
test("unverified or revoked orders and invalid times fail closed", () => {
  for (const status of ["pending","refunded","cancelled","checkout_failed","unknown"]) {
    assert.equal(releaseIsDue(status, 1000, 0, 1001), false);
  }
  assert.equal(releaseIsDue("paid", NaN, 0, 1001), false);
  assert.equal(releaseIsDue("paid", 1000, -1, 1001), false);
  assert.equal(releaseIsDue("paid", 1000, 0, 999), false);
  assert.throws(() => releaseAt(0, 0));
  assert.throws(() => releaseOffsetSeconds(2, 2));
  assert.throws(() => releaseOffsetSeconds(0, 2, 0));
});
