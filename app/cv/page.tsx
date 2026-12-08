import type { Metadata } from "next";
import CvClient from "./CvClient";
import { JsonLd } from "@/components/seo/JsonLd";
import { PAGES, breadcrumbNode, graph, pageMetadata, personNode, webPageNode } from "@/utils/seo";

const P = PAGES.cv;
export const metadata: Metadata = pageMetadata({ path: P.path, title: P.title, description: P.description, absoluteTitle: true });

export default function CvPage() {
  return (
    <>
      <JsonLd
        data={graph(
          webPageNode("ProfilePage", P.path, P.title, P.description),
          personNode(),
          breadcrumbNode([{ name: "Home", path: "/" }, { name: "CV", path: P.path }]),
        )}
      />
      <CvClient />
    </>
  );
}
