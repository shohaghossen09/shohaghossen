import Link from "next/link";
import { PERSONAL_INFO, SERVICES, PROCESS_STEPS } from "@/data/portfolioData";
import { ALL_PROJECTS } from "@/data/projectsData";
import { FAQ, JOB_TITLE, LOCALITY, COUNTRY_NAME, NAME, SKILLS, titleCase } from "@/utils/seo";

/**
 * The home page is a fixed, scroll-driven stage: only the section in view is mounted, so the first HTML response
 * (what crawlers and AI agents read) would otherwise hold the hero text and nothing else.
 * This block puts the full page content into that HTML as real, semantic text. It is visually hidden with the
 * standard "sr-only" technique (also read by screen readers) and mirrors what visitors see; it adds no layout.
 */
export function HomeSeoContent() {
  return (
    <div className="sr-only" id="about-shohag-hossen">
      <h2>About {NAME}</h2>
      <p>
        {NAME} is a {JOB_TITLE.toLowerCase()} based in {LOCALITY}, {COUNTRY_NAME}. {PERSONAL_INFO.aboutBio}
      </p>
      <p>{PERSONAL_INFO.heroSubtitle}</p>
      <p>
        Experience: {PERSONAL_INFO.experienceYears}. Status: {PERSONAL_INFO.status}. Location: {PERSONAL_INFO.location}.
      </p>

      <h2>Services</h2>
      <ul>
        {SERVICES.map((s) => (
          <li key={s.id}>
            <h3>{titleCase(s.title)}</h3>
            <p>{s.shortDesc}</p>
            <p>Includes: {s.deliverables.join(", ")}.</p>
          </li>
        ))}
      </ul>

      <h2>Selected work</h2>
      <ul>
        {ALL_PROJECTS.map((p) => (
          <li key={p.id}>
            <h3>
              {p.liveUrl ? <a href={p.liveUrl}>{p.title}</a> : p.title}
            </h3>
            <p>{p.description}</p>
            <p>Built with: {p.tech.join(", ")}.</p>
          </li>
        ))}
      </ul>
      <p>
        <Link href="/work">All projects and case studies</Link> · <Link href="/cv">CV and experience</Link> ·{" "}
        <Link href="/about">Interactive 3D journey</Link>
      </p>

      <h2>How {NAME} works</h2>
      <ol>
        {PROCESS_STEPS.map((s) => (
          <li key={s.number}>
            <h3>{titleCase(s.title)}</h3>
            <p>{s.description}</p>
          </li>
        ))}
      </ol>

      <h2>Skills and technologies</h2>
      <p>{SKILLS.join(", ")}.</p>

      <h2>Frequently asked questions</h2>
      <dl>
        {FAQ.map((f) => (
          <div key={f.q}>
            <dt>{f.q}</dt>
            <dd>{f.a}</dd>
          </div>
        ))}
      </dl>

      <h2>Contact {NAME}</h2>
      <p>
        Email: <a href={`mailto:${PERSONAL_INFO.email}`}>{PERSONAL_INFO.email}</a>. LinkedIn:{" "}
        <a href={PERSONAL_INFO.socials[0].url}>{PERSONAL_INFO.socials[0].url}</a>. GitHub:{" "}
        <a href={PERSONAL_INFO.socials[1].url}>{PERSONAL_INFO.socials[1].url}</a>.
      </p>
    </div>
  );
}
