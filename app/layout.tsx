import type { Metadata, Viewport } from "next";
import "./globals.css";
import { ShobotHost } from "@/components/shobot/ShobotHost";
import { InkCreature } from "@/components/InkCreature";
import { HOME, NAME, NAME_VARIANTS, OG_IMAGE, SITE_URL } from "@/utils/seo";

// no maximumScale: visitors must be able to pinch-zoom (accessibility); the game page blocks gestures itself
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#b5aaa0",
};

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: HOME.title, template: `%s | ${NAME}` },
  description: HOME.description,
  applicationName: NAME,
  authors: [{ name: NAME, url: SITE_URL }],
  creator: NAME,
  publisher: NAME,
  category: "technology",
  keywords: [
    "Shohag Hossen", "Shohag Hossen developer", "Shohag Hossen portfolio", ...NAME_VARIANTS,
    "full-stack developer Dhaka", "full-stack developer Bangladesh", "web developer Dhaka", "freelance web developer Bangladesh",
    "technical team lead", "React developer", "Next.js developer", "Node.js developer", "Laravel developer", "Flutter developer",
  ],
  alternates: { canonical: SITE_URL },
  openGraph: {
    type: "website", url: SITE_URL, siteName: NAME, locale: "en_US", title: HOME.title, description: HOME.description, images: [OG_IMAGE],
  },
  twitter: { card: "summary_large_image", title: HOME.title, description: HOME.description, images: [{ url: OG_IMAGE.url, alt: OG_IMAGE.alt, width: OG_IMAGE.width, height: OG_IMAGE.height }] },
  robots: {
    index: true, follow: true,
    googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1, "max-video-preview": -1 },
  },
  formatDetection: { telephone: false, email: false, address: false },
  verification: {
    google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION || undefined,
    other: process.env.NEXT_PUBLIC_BING_SITE_VERIFICATION ? { "msvalidate.01": process.env.NEXT_PUBLIC_BING_SITE_VERIFICATION } : undefined,
  },
  other: { "ai-content-url": `${SITE_URL}/llms.txt` },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="antialiased">
      <body className="min-h-screen bg-[#b5aaa0] text-stone-900 overflow-x-hidden font-sans">
        {children}
        <ShobotHost />
        <InkCreature />
      </body>
    </html>
  );
}
