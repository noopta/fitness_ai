// "Get the free app →": the inline CTA that replaces "/register" links on blog,
// fix, comparison, tool and pricing pages. Opens the App Store in a new tab.
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { appStoreUrl, storeClickPing, trackStoreClick, type StorePlacement } from "@/lib/appLinks";

interface Props {
  placement: StorePlacement;
  label?: string;
  size?: "sm" | "default" | "lg";
  variant?: "default" | "outline" | "secondary" | "ghost";
  className?: string;
}

export function GetAppLink({ placement, label = "Get the free app", size = "default", variant = "default", className = "rounded-xl" }: Props) {
  return (
    <Button size={size} variant={variant} className={className} asChild>
      <a href={appStoreUrl(`web-${placement}`)} ping={storeClickPing(placement)} target="_blank" rel="noopener noreferrer" onClick={() => trackStoreClick("apple", placement)}>
        {label} <ArrowRight size={14} className="ml-1" />
      </a>
    </Button>
  );
}
