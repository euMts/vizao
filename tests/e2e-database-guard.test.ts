import assert from "node:assert/strict";
import test from "node:test";
import {
  assertValidationUri, isolatedMongoPort, primaryDatabase, primaryMongoPort, testDatabaseUser, validationDatabase,
} from "../scripts/e2e-database.mjs";

const password = "test-password";
const valid = `mongodb://${testDatabaseUser}:${password}@127.0.0.1:${isolatedMongoPort}/${validationDatabase}?authSource=${validationDatabase}`;

test("accepts the restricted validation database", () => {
  const parsed = assertValidationUri(valid);
  assert.equal(parsed.port, isolatedMongoPort);
  assert.equal(parsed.username, testDatabaseUser);
  assert.equal(parsed.pathname, `/${validationDatabase}`);
});

test("rejects the primary database, its port, and an unauthenticated user", () => {
  assert.throws(() => assertValidationUri(valid.replace(validationDatabase, primaryDatabase)), /Refusing database/);
  assert.throws(() => assertValidationUri(valid.replace(isolatedMongoPort, primaryMongoPort)), /primary MongoDB port/);
  assert.throws(() => assertValidationUri(valid.replace(`${testDatabaseUser}:${password}@`, "")), /restricted user/);
  assert.throws(() => assertValidationUri(valid.replace(`authSource=${validationDatabase}`, "authSource=admin")), /authenticate against the validation database/);
});
