-- A room's optional description — an admin can add or edit it after opening
-- the room, from the host console (`RoomConsole`). Plain text, kept as text:
-- rendered with line breaks preserved and never as markup.
-- Null means "no description", not an empty string.
--
-- Idempotent, and never edited after it is applied.

alter table public.rooms
  add column if not exists description text
  check (char_length(description) <= 2000);
