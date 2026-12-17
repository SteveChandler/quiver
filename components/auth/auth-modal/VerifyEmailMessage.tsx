"use client";

import { Mail } from "lucide-react";

/**
 * Email verification message
 */
interface VerifyEmailMessageProps {
  email: string;
}

export function VerifyEmailMessage({ email }: VerifyEmailMessageProps) {
  return (
    <div className="py-4 text-center space-y-3">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border-2 border-ink text-ink">
        <Mail className="h-6 w-6" aria-hidden="true" />
      </div>
      <div>
        <h3 className="zine-display text-xl font-bold text-ink">Check your email</h3>
        <p className="mt-1 text-sm text-ink/70">
          We sent a confirmation link to{" "}
          <span className="font-bold text-ink">{email}</span>
        </p>
      </div>
    </div>
  );
}
