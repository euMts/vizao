import { randomUUID } from "node:crypto";
import { inputLimits } from "@/lib/input-limits";

export function createAiId(prefix: string) {
  const id = `${prefix}_${randomUUID().replaceAll("-", "")}`;
  if (id.length < inputLimits.id.minLength || id.length > inputLimits.id.maxLength) {
    throw new Error("Could not create an identifier.");
  }
  return id;
}
