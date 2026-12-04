import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { InviteMessage, PROBLEM_COPY } from "../../invite-message";
import { ShownAt } from "@/app/ui/connection/shown-at";

export const metadata: Metadata = { title: "Invite", robots: { index: false, follow: false } };

export default async function InviteProblemPage({ params }: PageProps<"/invite/problem/[kind]">) {
  const { kind } = await params;
  if (kind !== "expired" && kind !== "unusable") notFound();
  return (
    <>
      <ShownAt />
      <InviteMessage text={PROBLEM_COPY[kind]} />
    </>
  );
}
