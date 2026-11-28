import { PERSONAL_INFO, PROCESS_STEPS, PROJECTS, SERVICES } from "@/data/portfolioData";
import type { BoardContent } from "./engine/boards";

const first = (s: string, n: number) => s.split(" ").slice(0, n).join(" ");

/** what each of the six station signs says, in station order (see ZONES in engine/layout.ts); all of it comes from data/portfolioData.ts */
export function buildBoards(): BoardContent[] {
  const awards = PROJECTS.find((p) => /award/i.test(p.metrics.label));
  const tech = Array.from(new Set(PROJECTS.flatMap((p) => p.tech)));
  const total = 6;
  return [
    {
      kicker: `Station 1 / ${total} · Origin & Vision`,
      title: PERSONAL_INFO.name,
      subtitle: PERSONAL_INFO.role,
      stats: [
        { value: first(PERSONAL_INFO.experienceYears, 1), label: "Years experience" },
        { value: first(PERSONAL_INFO.projectsShipped, 1), label: "Projects shipped" },
        ...(awards ? [{ value: awards.metrics.value.split(" ")[0], label: "Awwwards won" }] : []),
        { value: "B.Sc.", label: "CSE graduate" },
      ],
      footer: "Freelance Developer · Project Manager · Technical Team Lead · Dhaka International University",
    },
    {
      kicker: `Station 2 / ${total} · What I Craft`,
      title: "WHAT I CRAFT",
      items: SERVICES.map((s) => ({ tag: s.number, head: s.title, sub: s.badge })),
      footer: "Design · Creative development · Conversion & speed",
    },
    {
      kicker: `Station 3 / ${total} · Tech Garage`,
      title: "FULL-STACK TECH GARAGE",
      subtitle: "React · Node.js · Laravel · Flutter · secure cloud architectures",
      chips: tech.slice(0, 16),
      footer: "Web, mobile & cloud — architecture, security and delivery",
    },
    {
      kicker: `Station 4 / ${total} · Featured Work`,
      title: "FEATURED WORK & RESULTS",
      items: PROJECTS.map((p) => ({ head: `${p.title} · ${p.year}`, sub: `${p.metrics.value}  ${p.metrics.label}` })),
      footer: `${PERSONAL_INFO.projectsShipped} across ${PERSONAL_INFO.experienceYears} of client work`,
    },
    {
      kicker: `Station 5 / ${total} · How I Work`,
      title: "HOW I WORK",
      items: PROCESS_STEPS.map((s) => ({ tag: s.number, head: s.title, sub: `${s.phase} · ${s.deliverables[0]}` })),
    },
    {
      kicker: `Station 6 / ${total} · Say Hello`,
      title: "LET'S BUILD SOMETHING",
      items: [
        { head: PERSONAL_INFO.email, sub: "Email" },
        { head: PERSONAL_INFO.phone, sub: "Phone" },
        ...PERSONAL_INFO.socials.filter((s) => s.label !== "Email").map((s) => ({ head: s.handle, sub: s.label })),
        { head: PERSONAL_INFO.location, sub: "Based in" },
      ],
      footer: PERSONAL_INFO.status,
    },
  ];
}
