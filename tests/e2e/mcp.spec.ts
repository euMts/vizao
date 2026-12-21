import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { expect, test } from "@playwright/test";
import {
  clearOwnedDiagrams,
  dragNode,
  insertOwned,
  nodeLocator,
  openLayers,
  selectNode,
  waitSaved,
} from "./support";
import { createDiagram } from "../../modules/diagram/domain/schema";

test("opens an MCP graph, persists editor changes and protects dirty autosave from MCP", async ({
  page,
  baseURL,
}) => {
  await clearOwnedDiagrams();
  await insertOwned(createDiagram("foreign"), "different-owner");
  if (baseURL !== "http://127.0.0.1:3100" || !process.env.E2E_MCP_TOKEN)
    throw new Error("Isolated server required");
  const client = new Client({ name: "browser-test", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("/api/mcp", baseURL), {
      requestInit: { headers: { authorization: "Bearer " + process.env.E2E_MCP_TOKEN } },
    }),
  );
  try {
    const call = (name: string, args: Record<string, unknown>) =>
      client.callTool({ name, arguments: args }) as Promise<CallToolResult>;
    expect((await call("list_diagrams", {})).structuredContent?.items).toEqual([]);
    for (const name of ["get_diagram", "validate_diagram"])
      expect((await call(name, { diagramId: "foreign" })).isError).toBe(true);
    const input = {
      title: "External",
      requestId: randomUUID(),
      operations: [
        {
          name: "create_nodes",
          arguments: {
            nodes: [
              { ref: "api", type: "architecture.api" },
              { ref: "db", type: "technology.postgresql" },
            ],
          },
        },
        { name: "create_edges", arguments: { edges: [{ source: "api", target: "db" }] } },
        { name: "create_container", arguments: { type: "container.vpc", children: ["api", "db"], ref: "vpc" } },
        {
          name: "create_nodes",
          arguments: {
            nodes: [{ type: "rectangle", label: "Local", ref: "loose", position: { x: 220, y: 420 } }],
          },
        },
      ],
    };
    const created = await call("create_diagram", input);
    expect(created.isError).toBeFalsy();
    const { url, diagramId, refs } = created.structuredContent as {
      url: string;
      diagramId: string;
      refs: Record<string, string>;
    };
    const snapshot = async () => (await call("get_diagram", { diagramId })).structuredContent!;
    const before = await snapshot();
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await waitSaved(page);
    await expect(page.locator(".react-flow__edge .react-flow__edge-path")).toHaveCount(1);
    await expect(nodeLocator(page, refs.vpc)).toBeVisible();
    await expect(page.getByText("No geometry issues found.")).toBeVisible();
    await selectNode(page, refs.loose);
    await dragNode(page, refs.loose, 40, 0);
    await waitSaved(page);
    await expect.poll(async () => (await snapshot()).revision).toBe(2);
    await page.reload({ waitUntil: "domcontentloaded" });
    await waitSaved(page);
    const after = await snapshot();
    expect(after.nodes).not.toEqual(before.nodes);
    expect(after.nodeOrder).toEqual(before.nodeOrder);
    expect(after.edges).toEqual(before.edges);
    expect((await call("create_diagram", input)).structuredContent).toEqual(created.structuredContent);
    const update = (expectedRevision: number) =>
      call("update_diagram", {
        diagramId,
        expectedRevision,
        requestId: randomUUID(),
        operations: [{ name: "update_nodes", arguments: { updates: [{ id: refs.api, label: "Remote" }] } }],
      });
    expect((await update(1)).isError).toBe(true);
    await page.route("**/api/diagrams/" + diagramId, async (route) => {
      if (route.request().method() === "PUT") expect((await update(2)).structuredContent?.revision).toBe(3);
      await route.continue();
    });
    await dragNode(page, refs.loose, 30, 0);
    await expect(page.locator(".diagram-save")).toHaveAttribute("data-status", "conflict");
    expect((await snapshot()).revision).toBe(3);
    await expect((await openLayers(page)).getByText("Local", { exact: true })).toBeVisible();
  } finally {
    await client.close();
  }
});
