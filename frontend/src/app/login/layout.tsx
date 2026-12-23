import type { Metadata } from "next";

export const metadata: Metadata = {
  robots: {
    index: false,
    follow: false,
  },
  openGraph: {
    title: "PDFpack | Local PDF text search and work pack builder",
    description:
      "Search text from large engineering drawings and scanned PDFs locally, review exact match coordinates, and export selected pages into clean work packs.",
    url: "/login",
    siteName: "PDFpack",
    type: "website",
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "PDFpack workstation searching text from scanned pdfs and large engineering drawings",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "PDFpack | Local PDF text search and work pack builder",
    description:
      "Search text from large engineering drawings and scanned PDFs locally, review exact match coordinates, and export selected pages into clean work packs.",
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
