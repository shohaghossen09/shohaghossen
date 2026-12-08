import type { MetadataRoute } from "next";
import { LAST_UPDATED, PAGES, abs } from "@/utils/seo";

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date(LAST_UPDATED);
  return [
    { url: abs("/"), lastModified, changeFrequency: "monthly", priority: 1 },
    { url: abs(PAGES.work.path), lastModified, changeFrequency: "monthly", priority: 0.9 },
    { url: abs(PAGES.cv.path), lastModified, changeFrequency: "monthly", priority: 0.8 },
    { url: abs(PAGES.about.path), lastModified, changeFrequency: "monthly", priority: 0.7 },
  ];
}
