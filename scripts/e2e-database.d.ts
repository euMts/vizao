export const validationDatabase: "vizao-validation";
export const primaryDatabase: "vizao";
export const primaryMongoPort: "27017";
export const isolatedMongoPort: "27018";
export const testDatabaseUser: "vizao_e2e";

export function assertValidationUri(uri: string, isolatedPort?: string): URL;
