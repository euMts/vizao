import "server-only";
import { resolveDevelopmentIdentity, type RequestIdentity } from "./access-policy";

export async function resolveIdentity(): Promise<RequestIdentity | null> {
  return resolveDevelopmentIdentity({
    NODE_ENV: process.env.NODE_ENV,
    AUTH_DISABLED: process.env.AUTH_DISABLED,
  });
}
