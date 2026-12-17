import { resolveIdentity } from "@/modules/auth/server/identity";
import { confirmAiApply } from "@/modules/ai/handlers";
import { aiDeps } from "@/modules/ai/server/runtime";

export async function POST(request: Request, { params }: RouteContext<"/api/diagrams/[id]/conversations/[cid]/runs/[rid]/apply">) {
  const { id, cid, rid } = await params;
  return confirmAiApply(aiDeps(), await resolveIdentity(), id, cid, rid, request);
}
