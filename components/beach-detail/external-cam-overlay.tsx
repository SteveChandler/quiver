import type { ReactElement } from "react";
import { ExternalLink, PlayCircle } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface ExternalCamLink {
  href: string;
  provider: string;
}

interface ExternalCamOverlayProps extends ExternalCamLink {
  camLabel: string;
}

/** Link to a camera that only plays on its provider's site. Fills its `relative` parent, over any picture there. */
export function ExternalCamOverlay({ href, provider, camLabel }: ExternalCamOverlayProps): ReactElement {
  return (
    // Only the button takes clicks, so links on the picture underneath still work.
    <div className="pointer-events-none absolute inset-0 z-10" data-testid="external-cam-overlay">
      <div className="absolute inset-0 bg-black/45" aria-hidden />
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-5 text-center">
        <PlayCircle className="h-12 w-12 text-white drop-shadow" aria-hidden />
        <Button
          asChild
          size="sm"
          className="pointer-events-auto h-auto min-h-10 max-w-full whitespace-normal py-2 bg-[#F78E42] text-[#11100D] shadow-[3px_4px_0_rgba(0,0,0,0.35)] hover:bg-[#F78E42]/90"
        >
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${camLabel}: open camera on ${provider}`}
          >
            Open camera on {provider}
            <ExternalLink className="ml-1 h-4 w-4" aria-hidden />
          </a>
        </Button>
      </div>
    </div>
  );
}
