import { PERSONAL_INFO, SERVICES, PROCESS_STEPS } from "@/data/portfolioData";
import { ALL_PROJECTS } from "@/data/projectsData";
import { COUNTRY_NAME, FAQ, JOB_TITLE, LANGUAGES, LOCALITY, NAME, NAME_VARIANTS, PAGES, SKILLS, UNIVERSITY, abs, titleCase } from "@/utils/seo";

const sum = `${NAME} is a ${JOB_TITLE.toLowerCase()} from ${LOCALITY}, ${COUNTRY_NAME}. B.Sc. in Computer Science and Engineering (${UNIVERSITY}); freelance developer and project lead since 2022. Builds web, mobile and cloud products with React, Next.js, Node.js, Laravel and Flutter, with technical SEO and security built in. Also known as: ${NAME_VARIANTS.join(", ")}.`;

/** /llms.txt: the llmstxt.org format (title, summary, link lists) */
export function llmsTxt(): string {
  return `# ${NAME}

> ${sum}

${PERSONAL_INFO.status}. Contact: ${PERSONAL_INFO.email}.

## Pages
- [Home](${abs("/")}): who ${NAME} is, services, selected work, process and contact
- [Selected work](${abs(PAGES.work.path)}): case studies and projects with stack and live links
- [CV](${abs(PAGES.cv.path)}): experience, education, skills, languages
- [Journey](${abs(PAGES.about.path)}): interactive 3D island portfolio (drive the buggy to explore)

## Profiles
${PERSONAL_INFO.socials.filter((s) => s.label !== "Email").map((s) => `- [${s.label}](${s.url})`).join("\n")}

## Projects
${ALL_PROJECTS.map((p) => `- [${p.title}](${p.liveUrl || abs(PAGES.work.path)}): ${p.tagline}`).join("\n")}

## Optional
- [Full content for LLMs](${abs("/llms-full.txt")}): everything above in one document
- [Sitemap](${abs("/sitemap.xml")})
`;
}

/** /llms-full.txt: the same facts in one self-contained markdown document */
export function llmsFullTxt(): string {
  return `# ${NAME}

> ${sum}

## Facts
- Name: ${NAME} (also written ${NAME_VARIANTS.join(", ")})
- Role: ${JOB_TITLE}
- Location: ${PERSONAL_INFO.location}
- Education: B.Sc. in Computer Science and Engineering, ${UNIVERSITY}
- Experience: ${PERSONAL_INFO.experienceYears}; freelance developer and project lead since 2022
- Languages: ${LANGUAGES.map((l) => l.name).join(", ")}
- Availability: ${PERSONAL_INFO.status}
- Email: ${PERSONAL_INFO.email}
- Website: ${abs("/")}
${PERSONAL_INFO.socials.filter((s) => s.label !== "Email").map((s) => `- ${s.label}: ${s.url}`).join("\n")}

## Skills and technologies
${SKILLS.join(", ")}.

## About
${PERSONAL_INFO.aboutBio}

${PERSONAL_INFO.heroSubtitle}

## Services
${SERVICES.map((s) => `### ${titleCase(s.title)}\n${s.shortDesc}\nIncludes: ${s.deliverables.join(", ")}.`).join("\n\n")}

## Selected projects
${ALL_PROJECTS.map((p) => `### ${p.title} (${p.year})\n${p.description}\nStack: ${p.tech.join(", ")}.${p.liveUrl ? `\nLive: ${p.liveUrl}` : ""}`).join("\n\n")}

## Working process
${PROCESS_STEPS.map((s) => `${s.number}. ${titleCase(s.title)}: ${s.description}`).join("\n")}

## Frequently asked questions
${FAQ.map((f) => `**${f.q}**\n${f.a}`).join("\n\n")}

## Pages
- Home: ${abs("/")}
- Selected work: ${abs(PAGES.work.path)}
- CV: ${abs(PAGES.cv.path)}
- Journey (interactive 3D): ${abs(PAGES.about.path)}
`;
}
