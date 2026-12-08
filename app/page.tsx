import type { Metadata } from "next";
import { ScrollStory } from "@/components/ScrollStory";
import { JsonLd } from "@/components/seo/JsonLd";
import { HomeSeoContent } from "@/components/seo/HomeSeoContent";
import { HOME, graph, pageMetadata, personNode, serviceNode, webPageNode, websiteNode } from "@/utils/seo";

export const metadata: Metadata = pageMetadata({ path: "/", title: HOME.title, description: HOME.description, absoluteTitle: true });

export default function Home() {
  return (
    <>
      <JsonLd data={graph(websiteNode(), personNode(), serviceNode(), webPageNode("ProfilePage", "/", HOME.title, HOME.description))} />
      <ScrollStory />
      <HomeSeoContent />
    </>
  );
}
