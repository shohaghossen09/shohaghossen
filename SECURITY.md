# Security notes

No website can be made "unhackable"; what this project does is remove the common ways in, limit the damage if something goes wrong,
and keep the secrets out of the code. Here is what is in place, and what only you (the owner) can do.

## In the code
- **Security headers on every page** (`next.config.ts`): Content-Security-Policy (production only; everything is `'self'`, no framing, no plugins),
  HSTS, `nosniff`, `X-Frame-Options: DENY`, strict referrer policy, a locked-down Permissions-Policy, COOP / CORP same-origin. `X-Powered-By` is off, source maps are not published.
- **Contact API** (`app/api/contact/route.ts`): same-origin only, JSON only, 16 KB cap, per-IP and global rate limits, strict validation of every field,
  CR/LF and invisible-character stripping (no email-header injection), HTML-escaped output, honeypot field and a too-fast check, the subject is built on the server,
  upstream errors are logged but never shown to visitors, 10 s timeout. The form on the site now really calls it (before, it only pretended to send).
- **No secrets in the repo**: `RESEND_API_KEY` is read from the environment only; `.env*` is git-ignored (`.env.example` is the template).
- External links use `rel="noopener noreferrer"`; there is no `dangerouslySetInnerHTML`, `eval` or user-controlled HTML anywhere in the pages.
- The 3D game is all client-side and talks to no server.

## Known limits
- The CSP allows inline scripts / styles because Next.js injects inline hydration data. A nonce-based CSP is stricter but needs per-request rendering; worth doing later via the Next.js proxy/middleware, following the CSP guide in `node_modules/next/dist/docs/` for your exact Next version. I could not run `next build` here, so test the headers after deploying (DevTools console shows any blocked resource).
- The rate limiter is in memory: serverless instances count separately. For a hard limit add Upstash/Vercel KV or the host's firewall rate limiting.

## Your checklist (this is where most real-world hacks happen)
1. Turn on **2-factor authentication** for GitHub, Vercel (or your host), Resend, your email, and your domain registrar. Use a password manager.
2. Set `RESEND_API_KEY` only in the host's environment settings. If it was ever pasted into chat, a screenshot, or committed, **rotate it** in Resend.
3. Restrict the Resend key to "sending access" only, and verify your own domain in Resend so mail comes from it.
4. Enable the host's firewall / bot protection (Vercel Firewall, or put Cloudflare in front) with a rate limit on `/api/contact`.
5. Run `npm audit` and keep dependencies updated (`.github/dependabot.yml` opens weekly update PRs). Commit `package-lock.json` and deploy with `npm ci`.
6. After deploying, check the headers at securityheaders.com and the CSP in the browser console.
