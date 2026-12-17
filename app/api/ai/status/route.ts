import { resolveIdentity } from "@/modules/auth/server/identity";
import { getAiStatus } from "@/modules/ai/handlers";
import { aiDeps } from "@/modules/ai/server/runtime";

export async function GET() {
  return getAiStatus(await resolveIdentity(), aiDeps().config);
}
