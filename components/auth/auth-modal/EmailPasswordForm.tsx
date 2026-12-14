"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2 } from "lucide-react";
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
 * Email + password form view
 *
 * Terms consent is handled passively via the provider selection view — no
 * checkbox is shown here. The submit button is enabled as soon as loading
 * completes.
 */
interface EmailPasswordFormProps {
  mode: "login" | "signup" | "auto";
  email: string;
  password: string;
  displayName: string;
  loading: boolean;
  emailInputRef: React.RefObject<HTMLInputElement | null>;
  onEmailChange: (email: string) => void;
  onPasswordChange: (password: string) => void;
  onDisplayNameChange: (name: string) => void;
  onSubmit: () => void;
  onBack: () => void;
  emailSuggestion?: { suggestion: string; suggestedEmail: string } | null;
  onAcceptSuggestion?: (correctedEmail: string) => void;
}

export function EmailPasswordForm({
  mode,
  email,
  password,
  displayName,
  loading,
  emailInputRef,
  onEmailChange,
  onPasswordChange,
  onDisplayNameChange,
  onSubmit,
  onBack,
  emailSuggestion,
  onAcceptSuggestion,
}: EmailPasswordFormProps) {
  return (
    <div className="space-y-4">
      {mode === "signup" && (
        <div className="space-y-2">
          <Label htmlFor="displayName" className={paperLabel}>Your Name</Label>
          <Input
            id="displayName"
            type="text"
            placeholder="John Doe"
            value={displayName}
            onChange={(e) => onDisplayNameChange(e.target.value)}
            autoComplete="name"
            disabled={loading}
            data-zine-input="true"
            className={paperInput}
          />
        </div>
      )}

      <div className="space-y-2">
        <Label htmlFor="email" className={paperLabel}>Email</Label>
        <Input
          id="email"
          type="email"
          placeholder="your.email@example.com"
          value={email}
          onChange={(e) => onEmailChange(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && !loading && onSubmit()}
          autoComplete="email"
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

      <div className="space-y-2">
        <Label htmlFor="password" className={paperLabel}>Password</Label>
        <Input
          id="password"
          type="password"
          value={password}
          onChange={(e) => onPasswordChange(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && !loading && onSubmit()}
          autoComplete={mode === "signup" ? "new-password" : "current-password"}
          disabled={loading}
          data-zine-input="true"
          className={paperInput}
        />
      </div>

      {/* Passive consent notice for signup — no checkbox, just informational text */}
      {mode === "signup" && (
        <p className="text-[13px] text-ink">
          By signing up, you agree to the{" "}
          <a
            href="/terms"
            target="_blank"
            rel="noopener noreferrer"
            className={paperLink}
          >
            Terms
          </a>{" "}
          and{" "}
          <a
            href="/privacy"
            target="_blank"
            rel="noopener noreferrer"
            className={paperLink}
          >
            Privacy Policy
          </a>
          .
        </p>
      )}

      <Button
        onClick={onSubmit}
        className={cn(paperPill, loading ? paperPillPending : paperPillOrange)}
        disabled={loading}
      >
        {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        {mode === "signup" ? "Sign up" : "Log in"}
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
