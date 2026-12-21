import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://your-project.vercel.app"),
  title: {
    default: "Good Morning Approval Bureau",
    template: "%s | Good Morning Approval Bureau",
  },
  description:
    "One simple task. Twelve bureaucratic gates. Zero shortcuts. A gloriously overengineered good morning workflow built with Inngest v4.",
  keywords: [
    "Inngest",
    "workflow",
    "Rube Goldberg",
    "bureaucracy",
    "good morning",
  ],
  authors: [{ name: "Good Morning Approval Bureau" }],
  openGraph: {
    type: "website",
    locale: "en_US",
    siteName: "Good Morning Approval Bureau",
    title: "Good Morning Approval Bureau",
    description: "One simple task. Twelve bureaucratic gates. Zero shortcuts.",
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "Good Morning Approval Bureau",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Good Morning Approval Bureau",
    description: "One simple task. Twelve bureaucratic gates. Zero shortcuts.",
    images: ["/og-image.png"],
  },
  robots: {
    index: true,
    follow: true,
  },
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
