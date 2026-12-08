# SEO / AEO / GEO guide

What the code already does (Round 35, no visual change):

- **Metadata** for every page (`utils/seo.ts` + `app/*/page.tsx`): title, description, canonical, Open Graph, Twitter card, robots (`max-image-preview:large`), 1200x630 share image `public/og.png`.
- **Structured data (JSON-LD)**: `Person` (with alternate spellings of the name, alumniOf, knowsAbout, sameAs), `WebSite`, `ProfessionalService`, `ProfilePage`, `CollectionPage` + `ItemList` of projects, `BreadcrumbList`.
- **Crawlable text**: the home page only mounts the section in view, so `components/seo/HomeSeoContent.tsx` puts all services, projects, process, FAQ and contact text into the first HTML (visually hidden, same content as the visible page). `/about` (a 3D canvas) gets the same treatment.
- **H1** now starts with "Shohag Hossen, full-stack developer in Dhaka, Bangladesh:" (screen-reader/crawler only; the visible headline is unchanged).
- **`/sitemap.xml`, `/robots.txt`** (AI crawlers allowed explicitly), **`/llms.txt`, `/llms-full.txt`** (generated from `data/*.ts`, so they stay in sync), **`/manifest.webmanifest`**, real favicon / apple-touch icon (the old one was the default Next.js icon).
- `/work` and `/cv` are now server pages (so they can export metadata) wrapping the unchanged client components `app/work/WorkClient.tsx` and `app/cv/CvClient.tsx`.

## Set once on Vercel (Project Settings -> Environment Variables)

| Variable | Why |
| --- | --- |
| `NEXT_PUBLIC_SITE_URL` | your real address, e.g. `https://shohaghossen.com`. Without it the site uses Vercel's production URL automatically. |
| `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION` | token from Google Search Console ("HTML tag" method) |
| `NEXT_PUBLIC_BING_SITE_VERIFICATION` | token from Bing Webmaster Tools |

Also add the same domain to `CONTACT_ALLOWED_ORIGINS` so the contact form keeps working on it.

## What code cannot do (do these to actually rank for "shohag hossen")

1. **Own a domain with your name** (`shohaghossen.com` / `.dev`) and make it the primary Vercel domain; a `*.vercel.app` address ranks far lower than a name-matching domain.
2. **Google Search Console**: add the property, verify, submit `/sitemap.xml`, then "Request indexing" for `/`, `/work`, `/cv`. Do the same in Bing Webmaster Tools (also feeds ChatGPT search / Copilot).
3. **Link to the site from places Google already trusts** with the exact name: LinkedIn (website field, About, Featured), GitHub profile (website + README), every project repo, Dribbble/Behance/X/Medium/dev.to profiles. Use the same name, photo and tagline everywhere so the entity is recognised.
4. Publish 2-3 short articles or case studies (a real post about the cybersecurity thesis or a project) and link them to the site; this is what makes a name query and long-tail queries return you.
5. Keep facts consistent: the hero says "35+ Shipped" while the CV says "20+ freelance projects"; pick one number everywhere.
