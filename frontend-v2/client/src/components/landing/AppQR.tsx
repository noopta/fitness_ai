// Desktop-only QR code next to the primary App Store CTAs: scan with a phone
// to open the listing. Hidden below md, where the badge itself is the tap
// target. Generated client-side (qrcode.react, level M, 1-module quiet zone).
//
// Light (hero, gate): a bordered card, 12px 16px 12px 12px, gap 14, radius 14.
// inverse (download section): no card; the code sits on an 88px white tile
// (radius 8, padding 6) with light text beside it.
import { QRCodeSVG } from "qrcode.react";
import { APP_QR_URL } from "@/lib/appLinks";

interface Props {
  /** The QR code's own size in px (96 hero, 88 gate, 76 on the inverse tile). */
  size?: number;
  title?: string;
  body?: string;
  /** Max width of the text block (130 hero, 150 gate). */
  textWidth?: number;
  inverse?: boolean;
  className?: string;
}

export function AppQR({ size = 96, title = "On a computer?", body = "Point your phone's camera here to download.", textWidth = 130, inverse = false, className = "" }: Props) {
  const code = (
    <QRCodeSVG value={APP_QR_URL} size={size} level="M" bgColor="#ffffff" fgColor="#09090b" marginSize={1}
      aria-label="QR code to download Axiom on the App Store" role="img" />
  );
  if (inverse) {
    return (
      <div data-testid="app-qr" className={`hidden md:flex items-center ${className}`} style={{ gap: 14 }}>
        <div style={{ width: size + 12, height: size + 12, flex: "none", background: "#fff", borderRadius: 8, padding: 6, boxSizing: "border-box" }}>{code}</div>
        <div style={{ fontSize: 13, lineHeight: 1.45, color: "rgba(255,255,255,.65)", maxWidth: textWidth }}>
          <span style={{ display: "block", color: "#fff", fontWeight: 600 }}>{title}</span>{body}
        </div>
      </div>
    );
  }
  return (
    <div
      data-testid="app-qr"
      className={`hidden md:flex items-center text-left ${className}`}
      style={{ gap: 14, padding: "12px 16px 12px 12px", border: "1px solid #e4e4e7", borderRadius: 14, background: "#ffffff" }}
    >
      <div style={{ width: size, height: size, flex: "none" }}>{code}</div>
      <div style={{ fontSize: 13, lineHeight: 1.45, color: "#71717a", maxWidth: textWidth }}>
        <span style={{ display: "block", color: "#09090b", fontWeight: 600 }}>{title}</span>{body}
      </div>
    </div>
  );
}
