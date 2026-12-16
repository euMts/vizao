export const validationDatabase = "vizao-validation";
export const primaryDatabase = "vizao";
export const primaryMongoPort = "27017";
export const isolatedMongoPort = "27018";
export const testDatabaseUser = "vizao_e2e";

/** Accept only the authenticated validation database. Reject the primary server and database. */
export function assertValidationUri(uri, isolatedPort = isolatedMongoPort) {
  let parsed;
  try {
    parsed = new URL(uri);
  } catch {
    throw new Error("The test database URI is invalid.");
  }
  if (parsed.protocol !== "mongodb:") throw new Error("The test database URI must use mongodb.");
  if (parsed.hostname !== "127.0.0.1") throw new Error("The test database must be on 127.0.0.1.");
  if (!parsed.port || parsed.port === primaryMongoPort) {
    throw new Error("The test database must not use the primary MongoDB port.");
  }
  if (parsed.port !== isolatedPort) throw new Error("The test database port does not match the isolated server.");
  if (parsed.username !== testDatabaseUser) throw new Error("The test database user is not the restricted user.");
  if (!parsed.password) throw new Error("The test database user requires a password.");
  const name = decodeURIComponent(parsed.pathname.replace(/^\//, ""));
  if (name !== validationDatabase) throw new Error(`Refusing database "${name}".`);
  if (parsed.searchParams.get("authSource") !== validationDatabase) {
    throw new Error("The test database user must authenticate against the validation database.");
  }
  return parsed;
}
