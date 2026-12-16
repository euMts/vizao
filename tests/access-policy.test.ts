import assert from "node:assert/strict";
import { test } from "node:test";
import { permitsDevelopmentAccess, resolveDevelopmentIdentity } from "@/modules/auth/server/access-policy";

test("only the exact server-side development bypass permits access", () => {
  for (const NODE_ENV of ["development", "production", "test", undefined]) {
    for (const AUTH_DISABLED of ["true", "false", "TRUE", "1", "", undefined]) {
      assert.equal(
        permitsDevelopmentAccess({ NODE_ENV, AUTH_DISABLED }),
        NODE_ENV === "development" && AUTH_DISABLED === "true",
        `${NODE_ENV} / ${AUTH_DISABLED}`,
      );
    }
  }
});

test("authentication stays denied until the development bypass is exact", () => {
  assert.deepEqual(resolveDevelopmentIdentity({ NODE_ENV: "development", AUTH_DISABLED: "true" }), {
    id: "local-development",
    label: "Local development",
  });
  for (const environment of [
    { NODE_ENV: "development", AUTH_DISABLED: "false" },
    { NODE_ENV: "production", AUTH_DISABLED: "true" },
    { NODE_ENV: "test", AUTH_DISABLED: "true" },
    { NODE_ENV: "development", AUTH_DISABLED: "TRUE" },
  ]) {
    assert.equal(resolveDevelopmentIdentity(environment), null);
    assert.equal(permitsDevelopmentAccess(environment), false);
  }
});
