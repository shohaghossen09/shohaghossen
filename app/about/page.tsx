import type { Metadata } from "next";
import { AboutExperience } from "@/components/world/AboutExperience";
import { JsonLd } from "@/components/seo/JsonLd";
import { PAGES, abs, breadcrumbNode, graph, pageMetadata, webPageNode, NAME, SKILLS } from "@/utils/seo";
import { PERSONAL_INFO } from "@/data/portfolioData";

const P = PAGES.about;
export const metadata: Metadata = pageMetadata({ path: P.path, title: P.title, description: P.description, absoluteTitle: true });

/** The About page is SHOBOT's drivable 3D world (the old scroll-story page has been removed). */
export default function AboutPage() {
  return (
    <>
      <JsonLd data={graph(webPageNode("AboutPage", P.path, P.title, P.description), breadcrumbNode([{ name: "Home", path: "/" }, { name: "Journey", path: P.path }]))} />
      <AboutExperience />
      {/* the world is a canvas: this is the same story as readable text for search engines, AI agents and screen readers */}
      <div className="sr-only">
        <h1>About {NAME}: an interactive 3D journey</h1>
        <p>
          Drive SHOBOT&apos;s buggy around a playable 3D island. Every sign, board and landmark on the island tells part of {NAME}&apos;s story: the person, the services, the projects and the way of working.
        </p>
        <p>{PERSONAL_INFO.aboutBio}</p>
        <p>Skills: {SKILLS.join(", ")}.</p>
        <nav aria-label="More about Shohag Hossen">
          <a href={abs("/")}>Home</a> · <a href={abs("/work")}>Selected work</a> · <a href={abs("/cv")}>CV</a>
        </nav>
      </div>
    </>
  );
}
