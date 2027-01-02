import assert from "node:assert/strict";
import { test } from "node:test";
import { offerBiometricsAfterPassword, takeBiometricsOffer } from "./rememberedAccount";

test("the biometric offer belongs to one password login and one account", () => {
  assert.equal(takeBiometricsOffer("1"), false);
  offerBiometricsAfterPassword(1);
  assert.equal(takeBiometricsOffer("1"), true);
  assert.equal(takeBiometricsOffer("1"), false);
  offerBiometricsAfterPassword(1);
  assert.equal(takeBiometricsOffer("1"), true);
  offerBiometricsAfterPassword(1);
  assert.equal(takeBiometricsOffer("2"), false);
});
