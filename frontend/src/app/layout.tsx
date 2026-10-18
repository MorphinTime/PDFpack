import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "PDFpack | Industrial Engineering Workstation & Deterministic Search",
  description:
    "Enterprise Air-Gapped PDF Processing Platform with sub-50ms deterministic tag search, coordinate-mapped SVG overlays, and lossless byte-level work pack slicing.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
