"use client";

import { OrganizationSwitcher, UserButton, useOrganization } from "@clerk/nextjs";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Btn, Cluster, FieldError, PanelNote, Stack } from "@/components/kit";
import { confirmZoomKeep } from "@/app/keep/actions";
import { attempt } from "@/lib/action-call";
import type { ZoomKeepPreview } from "@/lib/zoom-keep";

export function KeepAccount() {
  return <Cluster><OrganizationSwitcher hidePersonal afterSelectOrganizationUrl="/keep" afterCreateOrganizationUrl="/keep" /><UserButton /></Cluster>;
}

export function KeepConfirmation({ workspaceId, preview }: { workspaceId: string; preview: ZoomKeepPreview }) {
  const { organization } = useOrganization();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function confirm() {
    if (busy || !organization) return;
    setBusy(true); setError(null);
    const result = await attempt(() => confirmZoomKeep(workspaceId));
    if ("error" in result) { setError(result.error); setBusy(false); router.refresh(); return; }
    router.replace("/rooms");
  }
  const live = preview.rooms.find(r => r.code === preview.openRoomCode);
  return <Stack>
    <PanelNote>Choose your organization above, then confirm. Your rooms move only when you choose Keep.</PanelNote>
    {live && <PanelNote>{preview.willCloseOpenRoom
      ? `This organization is at its open-room limit. Keeping will close “${live.name}”. Its questions will be kept, and the organization's existing rooms will stay open.`
      : `If the organization is at its open-room limit when you confirm, keeping will close “${live.name}”. Its questions will be kept, and existing rooms will stay open.`}</PanelNote>}
    <Btn variant="primary" disabled={busy || !organization} onClick={() => void confirm()}>
      {busy ? "Keeping…" : `Keep ${preview.roomCount === 1 ? "this room" : "these rooms"} in ${organization?.name ?? "your organization"}`}
    </Btn>
    {error && <div role="status"><FieldError>{error}</FieldError></div>}
    <PanelNote>Your room codes and audience links stay the same.</PanelNote>
  </Stack>;
}
