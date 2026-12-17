import { resolveIdentity } from "@/modules/auth/server/identity";
import { postAiMessage } from "@/modules/ai/handlers";
import { aiDeps } from "@/modules/ai/server/runtime";

export async function POST(request: Request, { params }: RouteContext<"/api/diagrams/[id]/conversations/[cid]/messages">) {
  const { id, cid } = await params;
  return postAiMessage(aiDeps(), await resolveIdentity(), id, cid, request);
}
