import type { Metadata, Viewport } from "next";
import "./globals.css";
import { ShobotHost } from "@/components/shobot/ShobotHost";
import { InkCreature } from "@/components/InkCreature";

// no maximumScale: visitors must be able to pinch-zoom (accessibility); the game page blocks gestures itself
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#b5aaa0",
};

export const metadata: Metadata = {
  title: "Shohag Hossen — Full-Stack Developer & Technical Team Lead",
  description:
    "A continuous cinematic scroll-driven portfolio. Discover, plan, and build digital experiences that help businesses get noticed, trusted, and chosen.",
  keywords: [
    "Shohag Hossen",
    "Full-Stack Developer",
    "Technical Team Lead",
    "Portfolio",
    "Next.js",
    "GSAP",
    "Scroll Animation",
    "Interactive Web",
  ],
  authors: [{ name: "Shohag Hossen" }],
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
