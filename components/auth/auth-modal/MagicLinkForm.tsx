"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2, Mail } from "lucide-react";
import { validateEmail } from "@/lib/auth/auth-utils";
import { cn } from "@/lib/utils";
import {
  paperInput,
  paperLabel,
  paperLink,
  paperPill,
  paperPillOrange,
  paperPillPending,
  paperPillPlain,
} from "./paper-styles";

/**
 * Magic link form view
 */
interface MagicLinkFormProps {
  email: string;
  loading: boolean;
  emailInputRef: React.RefObject<HTMLInputElement | null>;
  onEmailChange: (email: string) => void;
  onSubmit: () => void;
  onBack: () => void;
  emailSuggestion?: { suggestion: string; suggestedEmail: string } | null;
  onAcceptSuggestion?: (correctedEmail: string) => void;
}

export function MagicLinkForm({
  email,
  loading,
  emailInputRef,
  onEmailChange,
  onSubmit,
  onBack,
  emailSuggestion,
  onAcceptSuggestion,
}: MagicLinkFormProps) {
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="email" className={paperLabel}>Email Address</Label>
        <Input
          id="email"
          type="email"
          placeholder="your.email@example.com"
          value={email}
          onChange={(e) => onEmailChange(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && !loading && onSubmit()}
          ref={emailInputRef}
          disabled={loading}
          data-zine-input="true"
          className={paperInput}
        />
        {emailSuggestion && (
          <p className="text-sm text-ink">
            {emailSuggestion.suggestion}{" "}
            <button
              type="button"
              className={paperLink}
              onClick={() => onAcceptSuggestion?.(emailSuggestion.suggestedEmail)}
            >
              Use {emailSuggestion.suggestedEmail}
            </button>
          </p>
        )}
      </div>

      <Button
        onClick={onSubmit}
        className={cn(
          paperPill,
          loading || !validateEmail(email) ? paperPillPending : paperPillOrange,
        )}
        disabled={!validateEmail(email) || loading}
      >
        {loading ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          <Mail className="h-4 w-4" aria-hidden="true" />
        )}
        Send Magic Link
      </Button>

      <Button
        onClick={onBack}
        className={cn(paperPill, paperPillPlain)}
        disabled={loading}
      >
        Back to options
      </Button>
    </div>
  );
}
