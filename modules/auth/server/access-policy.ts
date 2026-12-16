export type RequestIdentity = { id: string; label: string };

const localDevelopmentIdentity = { id: "local-development", label: "Local development" } as const satisfies RequestIdentity;

export function permitsDevelopmentAccess(environment: { NODE_ENV?: string; AUTH_DISABLED?: string }): boolean {
  return environment.NODE_ENV === "development" && environment.AUTH_DISABLED === "true";
}

export function resolveDevelopmentIdentity(environment: { NODE_ENV?: string; AUTH_DISABLED?: string }): RequestIdentity | null {
  return permitsDevelopmentAccess(environment) ? localDevelopmentIdentity : null;
}
