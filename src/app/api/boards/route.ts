import { has, hexColor, letter, readJson, requireUser, route, text } from "@/lib/http";
import { createBoard, loadState } from "@/lib/repo";
import { BOARD_COLORS } from "@/lib/types";

export const POST = route(async (req) => {
  await requireUser();
  const body = await readJson(req);
  const title = text(body.title, "Titel", { max: 80 });
  const state = await loadState();
  const used = new Set(state.boards.map((b) => b.color.toUpperCase()));
  const color = has(body, "color")
    ? hexColor(body.color)
    : (BOARD_COLORS.find((c) => !used.has(c)) ?? BOARD_COLORS[state.boards.length % BOARD_COLORS.length]);
  const short = has(body, "letter") ? letter(body.letter) : (title.match(/\p{L}|\p{N}/u)?.[0] ?? "B").toUpperCase();

  const item = await createBoard({ title, letter: short, color });
  return Response.json({ item, state: await loadState() }, { status: 201 });
});
