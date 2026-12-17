import { resolveIdentity } from "@/modules/auth/server/identity";
import { deleteAiConversation, getAiConversation } from "@/modules/ai/handlers";
import { aiDeps } from "@/modules/ai/server/runtime";

export async function GET(request: Request, { params }: RouteContext<"/api/diagrams/[id]/conversations/[cid]">) {
  const { id, cid } = await params;
  return getAiConversation(aiDeps(), await resolveIdentity(), id, cid, new URL(request.url));
}

export async function DELETE(_: Request, { params }: RouteContext<"/api/diagrams/[id]/conversations/[cid]">) {
  const { id, cid } = await params;
  return deleteAiConversation(aiDeps(), await resolveIdentity(), id, cid);
}
