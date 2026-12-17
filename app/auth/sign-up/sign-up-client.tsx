"use client";

import { UnifiedAuthModal } from "@/components/auth/unified-auth-modal";
import { leaveAuthPage } from "@/lib/auth/leave-auth-page";
import { useRouter, useSearchParams } from "next/navigation";

/**
 * Client half of the sign-up page. Invite token cookie writes are handled by
 * /invite/start before this route renders.
 */
export default function SignUpClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirectTo =
    searchParams.get("redirectTo") ||
    searchParams.get("redirectUrl") ||
    undefined;

  return (
    // Deep Twilight stage with its top glow (app/styles/zine.css .zine-stage)
    // behind the paper card.
    <div className="flex min-h-screen w-full items-center justify-center bg-q-twilight bg-[radial-gradient(ellipse_at_top,rgba(60,70,160,0.35),transparent_60%)]">
      <UnifiedAuthModal
        isOpen={true}
        onClose={() => router.push("/")}
        onDismiss={() => leaveAuthPage(router)}
        mode="signup"
        source="auth-page"
        showCloseButton={true}
        returnTo={redirectTo}
      />
    </div>
  );
}
