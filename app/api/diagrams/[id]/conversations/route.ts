import { resolveIdentity } from "@/modules/auth/server/identity";
import { createAiConversation, listAiConversations } from "@/modules/ai/handlers";
import { aiDeps } from "@/modules/ai/server/runtime";

export async function GET(request: Request, { params }: RouteContext<"/api/diagrams/[id]/conversations">) {
  const { id } = await params;
  return listAiConversations(aiDeps(), await resolveIdentity(), id, new URL(request.url));
}

export async function POST(request: Request, { params }: RouteContext<"/api/diagrams/[id]/conversations">) {
  const { id } = await params;
  return createAiConversation(aiDeps(), await resolveIdentity(), id, request);
}
