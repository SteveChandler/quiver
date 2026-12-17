"use client";

import type { ReactNode } from "react";

import { useRoutePathname } from "@/hooks/use-route-pathname";

/**
 * The site footer on /: it shows for guests only. The layout renders the footer outside the auth
 * provider, so signed-in visitors are hidden by the body.authenticated and
 * html.has-auth-cookie classes (app/globals.css), as the SSR beach section is.
 */
export function GuestHomeFooterGate({ children }: { children: ReactNode }): ReactNode {
  const pathname = useRoutePathname();
  if (pathname !== "/") return children;
  return <div className="guest-home-footer">{children}</div>;
}
