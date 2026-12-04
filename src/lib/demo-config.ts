import { z } from "zod";

export const demoCodeSchema = z.string().regex(/^[A-Z0-9]{6}$/).optional().or(z.literal(""));
/** Server callers only. Kept separate from the full env parse for keyless home. */
export function demoRoomCode(): string | undefined {
  return demoCodeSchema.parse(process.env.DEMO_ROOM_CODE) || undefined;
}
