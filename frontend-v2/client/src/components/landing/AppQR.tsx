// Desktop-only QR code next to the primary App Store CTAs: scan with a phone
// to open the listing. Hidden below md, where the badge itself is the tap target.
import { QRCodeSVG } from "qrcode.react";
import { APP_QR_URL } from "@/lib/appLinks";

interface Props {
  size?: number;
  caption?: string;
  /** For dark sections: the card stays white so the code always scans. */
  inverse?: boolean;
  className?: string;
}

export function AppQR({ size = 96, caption = "Scan to get the app", inverse = false, className = "" }: Props) {
  return (
    <div
      data-testid="app-qr"
      className={`hidden md:flex items-center gap-3 ${className}`}
      style={{
        padding: 10,
        borderRadius: 14,
        background: "#ffffff",
        border: inverse ? "1px solid transparent" : "1px solid #e4e4e7",
      }}
    >
      <QRCodeSVG value={APP_QR_URL} size={size} level="M" fgColor="#09090b" bgColor="#ffffff" title="QR code for Axiom on the App Store" />
      {caption && (
        <span className="text-[12px] font-medium leading-snug text-[#52525b]" style={{ maxWidth: 92 }}>
          {caption}
        </span>
      )}
    </div>
  );
}
