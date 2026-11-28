// A person's face: a line-drawn avatar seeded by their id, so renaming someone keeps their face.
// Notionists by Zoish (CC0 1.0) through DiceBear (MIT).
import { createAvatar } from "@dicebear/core";
import * as notionists from "@dicebear/notionists";
import { sql } from "@aihot/backend/db";
import { DeskError } from "./common.ts";

export async function avatarSvg(personId: number): Promise<string> {
  const [person] = await sql`SELECT 1 FROM desk_people WHERE id = ${personId}`;
  if (!person) throw new DeskError(404, "not_found", "没有这个人");
  return createAvatar(notionists, { seed: `desk-person-${personId}`, backgroundColor: ["efe9df", "e9e4da", "f1ebe2"], radius: 50 }).toString();
}
