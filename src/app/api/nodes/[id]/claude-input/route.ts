import { writeClaudeInput } from "@/lib/claude";
import { HttpError, idParam, requireUser, route } from "@/lib/http";
import { outlineOf } from "@/lib/outline";
import { loadState } from "@/lib/repo";

type Ctx = RouteContext<"/api/nodes/[id]/claude-input">;

/** Reicht für zwei Versuche bei Claude (siehe lib/claude.ts). */
export const maxDuration = 150;

/** Fasst die Unterknoten zu einem Auftrag für Claude zusammen. outline: der Stand, aus dem der Text entstanden ist. */
export const POST = route<Ctx>(async (_req, ctx) => {
  const user = await requireUser();
  const outline = outlineOf(await loadState(user), await idParam(ctx));
  if (!outline) throw new HttpError(404, "Knoten nicht gefunden");
  if (outline.open + outline.done === 0) throw new HttpError(400, "Dieser Knoten hat keine Unterknoten.");
  return Response.json({ text: await writeClaudeInput(outline.text), outline: outline.text });
});
