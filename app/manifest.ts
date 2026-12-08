import type { MetadataRoute } from "next";
import { HOME, NAME } from "@/utils/seo";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: `${NAME}: Full-Stack Developer`,
    short_name: NAME,
    description: HOME.description,
    start_url: "/",
    display: "standalone",
    background_color: "#b5aaa0",
    theme_color: "#b5aaa0",
    lang: "en",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
