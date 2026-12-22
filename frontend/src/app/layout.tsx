import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "PDFpack | Industrial Engineering Workstation & Deterministic Search",
  description:
    "Enterprise Air-Gapped PDF Processing Platform with sub-50ms deterministic tag search, coordinate-mapped SVG overlays, and lossless byte-level work pack slicing.",
  icons: {
    icon: [
      { url: "/favicon.ico" },
      { url: "/favicon-16x16.png", sizes: "16x16", type: "image/png" },
      { url: "/favicon-32x32.png", sizes: "32x32", type: "image/png" },
    ],
    apple: [
      { url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
    ],
  },
  manifest: "/site.webmanifest",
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
