import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://pdfpack.online"),
  title: "PDFpack | Local PDF search and WorkPack builder",
  description:
    "Search text from large engineering drawings and scanned PDFs locally, review exact match coordinates, and export selected pages into WorkPacks.",
  openGraph: {
    title: "PDFpack | Local PDF search and WorkPack builder",
    description:
      "Search text from large engineering drawings and scanned PDFs locally, review exact match coordinates, and export selected pages into WorkPacks.",
    url: "/",
    siteName: "PDFpack",
    type: "website",
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "Layered vellum P&ID engineering drawings with a red callout box around a valve symbol",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "PDFpack | Local PDF search and WorkPack builder",
    description:
      "Search text from large engineering drawings and scanned PDFs locally, review exact match coordinates, and export selected pages into WorkPacks.",
    images: ["/og-image.png"],
  },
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
