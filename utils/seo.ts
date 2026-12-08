/**
 * One place for everything search engines, answer engines (Google AI Overviews, Bing Copilot, Perplexity, ChatGPT search)
 * and generative engines read about this site: canonical URL, titles, descriptions, entity facts, JSON-LD builders.
 * Page text is built from data/portfolioData.ts and data/projectsData.ts so the markup never drifts from what visitors see.
 *
 * Production URL, in order of preference:
 *   1. NEXT_PUBLIC_SITE_URL         (set this once you own a custom domain, e.g. https://shohaghossen.com)
 *   2. VERCEL_PROJECT_PRODUCTION_URL (provided automatically by Vercel at build time: your production domain)
 *   3. the Vercel address used by the flagship project in data/projectsData.ts
 */
import type { Metadata } from "next";
import { PERSONAL_INFO, SERVICES } from "@/data/portfolioData";
import { ALL_PROJECTS } from "@/data/projectsData";

const FALLBACK_URL = "https://shohaghossenportfolio.vercel.app";

function clean(url: string): string {
  const u = url.trim().replace(/\/+$/, "");
  return /^https?:\/\//i.test(u) ? u : `https://${u}`;
}

export const SITE_URL: string = clean(
  process.env.NEXT_PUBLIC_SITE_URL ||
    process.env.VERCEL_PROJECT_PRODUCTION_URL ||
    FALLBACK_URL,
);

export const NAME = "Shohag Hossen";
/** spellings people actually type for this name; used as alternateName so the entity matches all of them */
export const NAME_VARIANTS = ["Shohag Hosen", "Shohag Hossain", "Sohag Hossen", "Sohag Hossain", "Shohag Hussain"];
export const JOB_TITLE = "Full-Stack Developer & Technical Team Lead";
export const LOCALITY = "Dhaka";
export const COUNTRY = "BD";
export const COUNTRY_NAME = "Bangladesh";
export const UNIVERSITY = "Dhaka International University";
export const LANGUAGES = [
  { code: "bn", name: "Bengali" },
  { code: "en", name: "English" },
  { code: "hi", name: "Hindi" },
];

/** stack and skills exactly as listed on the CV page */
export const SKILLS = [
  "React", "Next.js", "Node.js", "Laravel", "Flutter", "FlutterFlow", "WordPress", "Shopify", "Joomla", "Framer",
  "TypeScript", "Tailwind CSS", "API integration", "SEO optimization", "Responsive web design", "Cloud deployment",
  "Figma", "Cybersecurity and AI threat detection", "Project management", "Technical team leadership",
];

export const SOCIALS = PERSONAL_INFO.socials.filter((s) => /^https:/.test(s.url)).map((s) => s.url);

/** the OG / Twitter card (1200x630). public/og.png */
export const OG_IMAGE = { url: "/og.png", width: 1200, height: 630, alt: `${NAME}: ${JOB_TITLE} based in ${LOCALITY}, ${COUNTRY_NAME}`, type: "image/png" } as const;

export const abs = (path = "/"): string => (path.startsWith("http") ? path : `${SITE_URL}${path === "/" ? "" : path}`);

/** content last reviewed: used for sitemap <lastmod>, update when real content changes */
export const LAST_UPDATED = "2026-12-08";

export const HOME = {
  title: `${NAME} | Full-Stack Developer in ${LOCALITY}, ${COUNTRY_NAME}`,
  description:
    `${NAME} is a full-stack developer and technical team lead in ${LOCALITY}, ${COUNTRY_NAME}. ` +
    `React, Next.js, Node.js, Laravel and Flutter web, mobile and cloud products, with SEO and security built in. Open for select client work and roles.`,
};

export const PAGES = {
  about: {
    path: "/about",
    title: `Journey: Explore ${NAME}'s Interactive 3D World`,
    description: `Drive SHOBOT's buggy around a playable 3D island to explore ${NAME}'s story, skills, services and projects: an interactive developer portfolio built with a custom WebGL engine.`,
  },
  work: {
    path: "/work",
    title: `Selected Work & Projects by ${NAME}`,
    description: `Case studies by ${NAME}, full-stack developer in ${LOCALITY}: AI cybersecurity platforms, creative studio sites, travel and e-commerce marketplaces and SaaS products built with Next.js, React, Node.js and Python.`,
  },
  cv: {
    path: "/cv",
    title: `${NAME}'s CV: Full-Stack Developer, Technical Team Lead`,
    description: `Resume of ${NAME}: B.Sc. in Computer Science & Engineering (${UNIVERSITY}), freelance developer and project lead since 2022, skills in React, Node.js, Laravel, Flutter, SEO and cybersecurity.`,
  },
} as const;

/** shared OpenGraph + Twitter + canonical block for a page */
export function pageMetadata(opts: { path: string; title: string; description: string; absoluteTitle?: boolean }): Metadata {
  const url = abs(opts.path);
  const fullTitle = opts.absoluteTitle ? opts.title : `${opts.title} | ${NAME}`;
  return {
    title: opts.absoluteTitle ? { absolute: opts.title } : opts.title,
    description: opts.description,
    alternates: { canonical: url },
    openGraph: {
      type: opts.path === "/" ? "profile" : "website",
      url,
      siteName: NAME,
      locale: "en_US",
      title: fullTitle,
      description: opts.description,
      images: [OG_IMAGE],
      ...(opts.path === "/" ? { firstName: "Shohag", lastName: "Hossen", username: "shohaghossen09" } : {}),
    },
    twitter: {
      card: "summary_large_image",
      title: fullTitle,
      description: opts.description,
      images: [{ url: OG_IMAGE.url, alt: OG_IMAGE.alt, width: OG_IMAGE.width, height: OG_IMAGE.height }],
    },
  };
}

// ------------------------------------------------------------------------------------------------ JSON-LD

const PERSON_ID = `${SITE_URL}/#person`;
const WEBSITE_ID = `${SITE_URL}/#website`;
const SERVICE_ID = `${SITE_URL}/#service`;

export const personNode = () => ({
  "@type": "Person",
  "@id": PERSON_ID,
  name: NAME,
  alternateName: NAME_VARIANTS,
  givenName: "Shohag",
  familyName: "Hossen",
  url: abs("/"),
  image: { "@type": "ImageObject", url: abs(OG_IMAGE.url), width: OG_IMAGE.width, height: OG_IMAGE.height },
  jobTitle: JOB_TITLE,
  description: `${NAME} is a full-stack developer, IT specialist and technical team lead from ${LOCALITY}, ${COUNTRY_NAME}, with a B.Sc. in Computer Science and Engineering.`,
  email: PERSONAL_INFO.email,
  address: { "@type": "PostalAddress", addressLocality: LOCALITY, addressCountry: COUNTRY },
  homeLocation: { "@type": "Place", name: `${LOCALITY}, ${COUNTRY_NAME}` },
  nationality: { "@type": "Country", name: COUNTRY_NAME },
  alumniOf: { "@type": "CollegeOrUniversity", name: UNIVERSITY },
  hasCredential: { "@type": "EducationalOccupationalCredential", credentialCategory: "degree", name: "B.Sc. in Computer Science and Engineering" },
  knowsAbout: SKILLS,
  knowsLanguage: LANGUAGES.map((l) => ({ "@type": "Language", name: l.name, alternateName: l.code })),
  sameAs: SOCIALS,
});

export const websiteNode = () => ({
  "@type": "WebSite",
  "@id": WEBSITE_ID,
  url: abs("/"),
  name: NAME,
  alternateName: [`${NAME} Portfolio`, "shohaghossen", ...NAME_VARIANTS],
  description: HOME.description,
  inLanguage: "en",
  publisher: { "@id": PERSON_ID },
  about: { "@id": PERSON_ID },
});

export const serviceNode = () => ({
  "@type": "ProfessionalService",
  "@id": SERVICE_ID,
  name: `${NAME}: Web & Software Development`,
  url: abs("/"),
  image: abs(OG_IMAGE.url),
  description: `Full-stack web, mobile and cloud development, UI/UX and SEO by ${NAME}.`,
  provider: { "@id": PERSON_ID },
  founder: { "@id": PERSON_ID },
  address: { "@type": "PostalAddress", addressLocality: LOCALITY, addressCountry: COUNTRY },
  areaServed: "Worldwide",
  availableLanguage: LANGUAGES.map((l) => l.name),
  knowsAbout: SKILLS,
  hasOfferCatalog: {
    "@type": "OfferCatalog",
    name: "Services",
    itemListElement: SERVICES.map((s) => ({
      "@type": "Offer",
      itemOffered: { "@type": "Service", name: titleCase(s.title), description: s.shortDesc, provider: { "@id": PERSON_ID } },
    })),
  },
  sameAs: SOCIALS,
});

export function titleCase(s: string): string {
  return s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(/\bUi\/Ux\b/, "UI/UX").replace(/\bSeo\b/, "SEO");
}

export const breadcrumbNode = (items: { name: string; path: string }[]) => ({
  "@type": "BreadcrumbList",
  itemListElement: items.map((it, i) => ({ "@type": "ListItem", position: i + 1, name: it.name, item: abs(it.path) })),
});

export const webPageNode = (type: "ProfilePage" | "CollectionPage" | "AboutPage" | "WebPage", path: string, title: string, description: string) => ({
  "@type": type,
  "@id": `${abs(path)}#webpage`,
  url: abs(path),
  name: title,
  description,
  inLanguage: "en",
  isPartOf: { "@id": WEBSITE_ID },
  about: { "@id": PERSON_ID },
  ...(type === "ProfilePage" ? { mainEntity: { "@id": PERSON_ID } } : {}),
  dateModified: LAST_UPDATED,
  primaryImageOfPage: { "@type": "ImageObject", url: abs(OG_IMAGE.url), width: OG_IMAGE.width, height: OG_IMAGE.height },
});

export const projectListNode = () => ({
  "@type": "ItemList",
  name: `Projects by ${NAME}`,
  itemListElement: ALL_PROJECTS.map((p, i) => ({
    "@type": "ListItem",
    position: i + 1,
    item: {
      "@type": "CreativeWork",
      name: p.title,
      description: p.description,
      creator: { "@id": PERSON_ID },
      dateCreated: p.year,
      keywords: p.tech.join(", "),
      ...(p.liveUrl ? { url: p.liveUrl } : {}),
    },
  })),
});

/** wrap nodes in one @graph document */
export const graph = (...nodes: object[]) => ({ "@context": "https://schema.org", "@graph": nodes });

// ------------------------------------------------------------------------------------------------ answers (AEO / GEO)

/** short, quotable, factual answers. Shown in the crawlable text of the home page and in llms.txt. */
export const FAQ: { q: string; a: string }[] = [
  {
    q: `Who is ${NAME}?`,
    a: `${NAME} is a full-stack developer, IT specialist and technical team lead from ${LOCALITY}, ${COUNTRY_NAME}. Shohag holds a B.Sc. in Computer Science and Engineering from ${UNIVERSITY} and has worked as a freelance developer and project lead since 2022, building web, mobile and cloud products.`,
  },
  {
    q: `What does ${NAME} do?`,
    a: `Shohag designs and builds websites, web apps, mobile apps and cloud solutions end to end: React, Next.js, Node.js, Laravel, Flutter, WordPress and Shopify, plus API integration, deployment, technical SEO and project management.`,
  },
  {
    q: `Where is ${NAME} based?`,
    a: `${PERSONAL_INFO.location}. Shohag works with clients and teams worldwide, remotely, in English, Bengali and Hindi.`,
  },
  {
    q: `Is ${NAME} available for hire?`,
    a: `${PERSONAL_INFO.status}. The quickest way to reach Shohag is by email at ${PERSONAL_INFO.email} or through the contact form on this site, LinkedIn or GitHub.`,
  },
  {
    q: `Which technologies does ${NAME} use?`,
    a: `${SKILLS.slice(0, 14).join(", ")}.`,
  },
  {
    q: `What has ${NAME} built?`,
    a: `Projects include ${ALL_PROJECTS.slice(0, 5).map((p) => p.title).join(", ")} and more, from AI cybersecurity dashboards to travel and e-commerce marketplaces. See ${abs("/work")}.`,
  },
  {
    q: `What was ${NAME}'s thesis about?`,
    a: `Shohag led a team that designed and built a cybersecurity threat-detection system covering malware, phishing and intrusion detection, as the undergraduate thesis project at ${UNIVERSITY}.`,
  },
];
