import { has, hexColor, letter, readJson, requireUser, route, text, userIds } from "@/lib/http";
import { createBoard, loadState } from "@/lib/repo";
import { BOARD_COLORS } from "@/lib/types";

export const POST = route(async (req) => {
  const user = await requireUser();
  const body = await readJson(req);
  const title = text(body.title, "Titel", { max: 80 });
  const state = await loadState(user);
  const used = new Set(state.boards.map((b) => b.color.toUpperCase()));
  const color = has(body, "color")
    ? hexColor(body.color)
    : (BOARD_COLORS.find((c) => !used.has(c)) ?? BOARD_COLORS[state.boards.length % BOARD_COLORS.length]);
  const short = has(body, "letter") ? letter(body.letter) : (title.match(/\p{L}|\p{N}/u)?.[0] ?? "B").toUpperCase();
  // Wer das Board sieht. Ohne Angabe (z. B. ein noch offener Tab mit der alten Version): alle, wie bisher.
  const memberIds = has(body, "memberIds") ? userIds(body.memberIds) : state.users.map((u) => u.id);

  const item = await createBoard({ title, letter: short, color }, user.id, memberIds);
  return Response.json({ item, state: await loadState(user) }, { status: 201 });
});
