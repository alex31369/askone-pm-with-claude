import { notFound } from "next/navigation";
import { embedVendor } from "@/lib/embed";
import { EmbedSession } from "@/components/screens/EmbedSession";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";
export const metadata = { title: "AskOne in your meeting", robots: { index: false, follow: false } };

export default async function Layout({ children, params }: { children: React.ReactNode; params: Promise<{ vendor: string }> }) {
  const parsed = embedVendor.safeParse((await params).vendor);
  if (!parsed.success) notFound();
  return <EmbedSession vendor={parsed.data} project={env().NEXT_PUBLIC_MEET_PROJECT_NUMBER || undefined}>{children}</EmbedSession>;
}
