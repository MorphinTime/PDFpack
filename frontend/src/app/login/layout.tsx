import type { Metadata } from "next";

export const metadata: Metadata = {
  robots: {
    index: false,
    follow: false,
  },
  openGraph: {
    title: "PDFpack | Self-hosted PDF search and WorkPack builder",
    description:
      "Upload and search engineering drawings and scanned PDFs on your PDFpack server, check exact match locations, and export selected pages into WorkPacks.",
    url: "/login",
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
    title: "PDFpack | Self-hosted PDF search and WorkPack builder",
    description:
      "Upload and search engineering drawings and scanned PDFs on your PDFpack server, check exact match locations, and export selected pages into WorkPacks.",
    images: ["/og-image.png"],
  },
};

export default function LoginLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
