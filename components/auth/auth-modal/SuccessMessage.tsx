"use client";

import { LogIn } from "lucide-react";

/**
 * Success confirmation message
 */
export function SuccessMessage() {
  return (
    <div className="py-4 text-center space-y-3">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border-2 border-ink text-ink">
        <LogIn className="h-6 w-6" aria-hidden="true" />
      </div>
      <div>
        <h3 className="zine-display text-xl font-bold text-ink">Success!</h3>
        <p className="mt-1 text-sm text-ink/70">
          You&apos;re now signed in.
        </p>
      </div>
    </div>
  );
}
