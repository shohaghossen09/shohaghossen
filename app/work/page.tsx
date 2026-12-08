import type { Metadata } from "next";
import WorkClient from "./WorkClient";
import { JsonLd } from "@/components/seo/JsonLd";
import { PAGES, breadcrumbNode, graph, pageMetadata, personNode, projectListNode, webPageNode } from "@/utils/seo";

const P = PAGES.work;
export const metadata: Metadata = pageMetadata({ path: P.path, title: P.title, description: P.description, absoluteTitle: true });

export default function WorkPage() {
  return (
    <>
      <JsonLd
        data={graph(
          webPageNode("CollectionPage", P.path, P.title, P.description),
          personNode(),
          projectListNode(),
          breadcrumbNode([{ name: "Home", path: "/" }, { name: "Work", path: P.path }]),
        )}
      />
      <WorkClient />
    </>
  );
}
