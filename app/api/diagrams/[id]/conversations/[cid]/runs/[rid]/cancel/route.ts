import { resolveIdentity } from "@/modules/auth/server/identity";
import { cancelAiRun } from "@/modules/ai/handlers";
import { aiDeps } from "@/modules/ai/server/runtime";

export async function POST(_: Request, { params }: RouteContext<"/api/diagrams/[id]/conversations/[cid]/runs/[rid]/cancel">) {
  const { id, cid, rid } = await params;
  return cancelAiRun(aiDeps(), await resolveIdentity(), id, cid, rid);
}
