"use server";
import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { requireWorkspaceAccess } from "@/lib/authz";
import { currentWorkspace } from "@/lib/rooms";
import { assertSameOrigin } from "@/lib/request";
import { rateLimit } from "@/lib/rate-limit";
import { db } from "@/lib/db";
import { inspectLogo, MAX_LOGO_BYTES } from "@/lib/logo-image";
import { workspaceLogo } from "@/lib/workspace-logo";

export type LogoState = { error?: string; saved?: boolean; logoKey?: string | null };
export async function loadWorkspaceLogo(): Promise<LogoState> {
  const current = await currentWorkspace();
  if (!current) return { error: "Sign in to manage the organization logo." };
  try {
    requireWorkspaceAccess(current.workspace, current.caller, "room:manage");
    return { logoKey: await workspaceLogo(current.workspace, current.caller) };
  } catch {
    return { error: "Could not load the organization logo." };
  }
}
export async function saveWorkspaceLogo(_previous: LogoState, form: FormData): Promise<LogoState> {
  await assertSameOrigin();
  const current = await currentWorkspace();
  if (!current) redirect("/sign-in");
  requireWorkspaceAccess(current.workspace, current.caller, "room:manage");
  const limited = await rateLimit(current.workspace.id, current.caller.userId, "room", 30);
  if (limited) return limited;
  let logoKey: string | null;
  if (form.get("intent") === "remove") {
    const { error } = await db().from("workspace_logos").delete().eq("workspace_id", current.workspace.id);
    if (error) throw error;
    logoKey = null;
  } else {
    const file = form.get("logo");
    if (!(file instanceof File) || file.size === 0 || file.size > MAX_LOGO_BYTES) return { error: "Choose a PNG, JPEG or WebP up to 256 KB." };
    const bytes = Buffer.from(await file.arrayBuffer());
    let image;
    try { image = inspectLogo(bytes); } catch (error) { return { error: (error as Error).message }; }
    logoKey = randomUUID();
    const { error } = await db().from("workspace_logos").upsert({
      workspace_id: current.workspace.id, key: logoKey, bytes: `\\x${bytes.toString("hex")}`,
      content_type: image.contentType, updated_at: new Date().toISOString(),
    });
    if (error) throw error;
  }
  return { saved: true, logoKey };
}
