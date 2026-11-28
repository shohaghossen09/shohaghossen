import { NextResponse } from "next/server";
import { PERSONAL_INFO } from "@/data/portfolioData";

/**
 * Contact form endpoint (sends the brief to the site owner through Resend).
 *
 * Hardening, in the order a request meets it:
 *  1. same-origin only (Origin / Sec-Fetch-Site), JSON only, small body
 *  2. per-IP and global rate limits
 *  3. strict validation of every field (type, length, characters); header-injection characters stripped
 *  4. honeypot + "too fast to be a person" check (silently accepted, nothing is sent)
 *  5. the subject line is built here, never taken from the client
 *  6. generic error messages: upstream errors and exceptions are logged on the server, never shown to the visitor
 *
 * NOTE: the rate limiter is in-memory, so on serverless hosting each instance counts separately. It stops
 * casual abuse; for a hard guarantee put a shared store (Upstash / Vercel KV) or the host's WAF rate limit in front.
 *
 * Environment: RESEND_API_KEY (required), CONTACT_RECEIVER_EMAIL (optional, defaults to the address in data/portfolioData.ts),
 * CONTACT_ALLOWED_ORIGINS (optional, comma separated extra origins such as a custom domain).
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RESEND_API_KEY = process.env.RESEND_API_KEY || "";
const RECEIVER_EMAIL = process.env.CONTACT_RECEIVER_EMAIL || PERSONAL_INFO.email;
const EXTRA_ORIGINS = (process.env.CONTACT_ALLOWED_ORIGINS || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const MAX_BODY = 16_000;
const LIMITS = { name: 100, email: 254, message: 5000, service: 100, budget: 60 };

const NO_STORE = { "Cache-Control": "no-store, max-age=0" };
const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  NextResponse.json(body, { status, headers: { ...NO_STORE, ...extra } });

// ---------------------------------------------------------------------------------------------- rate limiting
const hits = new Map<string, number[]>();
let globalHits: number[] = [];
const WINDOW = 10 * 60_000;
const PER_IP = 4;
const GLOBAL_PER_HOUR = 60;

function limited(ip: string, now: number): number {
  // returns 0 when allowed, otherwise the seconds to wait
  globalHits = globalHits.filter((t) => now - t < 3_600_000);
  if (globalHits.length >= GLOBAL_PER_HOUR) return 600;
  const list = (hits.get(ip) || []).filter((t) => now - t < WINDOW);
  if (list.length >= PER_IP) {
    hits.set(ip, list);
    return Math.ceil((WINDOW - (now - list[0])) / 1000);
  }
  list.push(now);
  hits.set(ip, list);
  globalHits.push(now);
  if (hits.size > 5000) {
    for (const [k, v] of hits) if (!v.some((t) => now - t < WINDOW)) hits.delete(k);
  }
  return 0;
}

function clientIp(request: Request): string {
  const fwd = request.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim().slice(0, 64);
  return (request.headers.get("x-real-ip") || "unknown").slice(0, 64);
}

// ---------------------------------------------------------------------------------------------- helpers
/** one line of text: control characters (incl. CR / LF) and zero-width / bidi tricks removed */
function oneLine(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const s = v
    .replace(/[\u0000-\u001f\u007f​-‏‪-‮⁦-⁩﻿]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s.length <= max ? s : null;
}

/** free text: newlines kept, other control characters removed */
function multiLine(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const s = v
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f​-‏‪-‮⁦-⁩﻿]/g, "")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();
  return s.length <= max ? s : null;
}

const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function sameOrigin(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return false;
  const origin = request.headers.get("origin");
  if (!origin) return true; // non-browser clients (curl) have none; the rate limits and validation still apply
  try {
    const o = new URL(origin);
    const host = request.headers.get("x-forwarded-host") || request.headers.get("host") || "";
    return o.host === host || EXTRA_ORIGINS.includes(o.origin);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------------------------- handler
export async function POST(request: Request) {
  try {
    if (!sameOrigin(request)) return json({ error: "Request not allowed." }, 403);

    const ct = request.headers.get("content-type") || "";
    if (!ct.toLowerCase().startsWith("application/json")) return json({ error: "Unsupported content type." }, 415);

    const declared = Number(request.headers.get("content-length") || 0);
    if (declared > MAX_BODY) return json({ error: "Message is too large." }, 413);

    const now = Date.now();
    const wait = limited(clientIp(request), now);
    if (wait > 0) return json({ error: "Too many messages. Please try again a little later." }, 429, { "Retry-After": String(wait) });

    const raw = await request.text();
    if (raw.length > MAX_BODY) return json({ error: "Message is too large." }, 413);
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("shape");
      body = parsed as Record<string, unknown>;
    } catch {
      return json({ error: "Invalid request." }, 400);
    }

    // bots fill every field, and fill them instantly: pretend it worked, send nothing
    const trap = typeof body.website === "string" && body.website.length > 0;
    const elapsed = typeof body.elapsed === "number" ? body.elapsed : 99_999;
    if (trap || elapsed < 1500) return json({ success: true });

    const name = oneLine(body.name, LIMITS.name);
    const email = oneLine(body.email, LIMITS.email);
    const message = multiLine(body.message, LIMITS.message);
    const service = body.service === undefined || body.service === "" ? "" : oneLine(body.service, LIMITS.service);
    const budget = body.budget === undefined || body.budget === "" ? "" : oneLine(body.budget, LIMITS.budget);

    if (!name) return json({ error: "Please enter your name (up to 100 characters)." }, 400);
    if (!email || !EMAIL_RE.test(email)) return json({ error: "Please enter a valid email address." }, 400);
    if (!message || message.length < 5) return json({ error: "Please write a short message (5 to 5000 characters)." }, 400);
    if (service === null || budget === null) return json({ error: "Invalid request." }, 400);

    if (!RESEND_API_KEY) {
      console.error("[contact] RESEND_API_KEY is not set");
      return json({ error: "The message service is not available right now. Please use the direct email link instead." }, 503);
    }

    const subject = `[Portfolio] ${name} · ${service || "General inquiry"}`.slice(0, 150);
    const sentAt = new Date().toUTCString();

    const label = "margin:0 0 4px;font-size:11px;font-weight:700;text-transform:uppercase;color:#71717a";
    const value = "margin:0 0 16px;font-size:15px";
    const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>New Portfolio Inquiry</title></head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;background:#f4f4f5;margin:0;padding:24px;color:#18181b">
  <div style="max-width:600px;margin:0 auto;background:#fff;border-radius:16px;border:1px solid #e4e4e7;padding:32px">
    <h1 style="font-size:22px;font-weight:800;margin:0 0 20px;border-bottom:1px solid #f4f4f5;padding-bottom:16px">New Project Inquiry</h1>
    <p style="${label}">Sender name</p><p style="${value}">${escapeHtml(name)}</p>
    <p style="${label}">Email</p><p style="${value}">${escapeHtml(email)}</p>
    ${service ? `<p style="${label}">Scope</p><p style="${value}">${escapeHtml(service)}</p>` : ""}
    ${budget ? `<p style="${label}">Budget</p><p style="${value}">${escapeHtml(budget)}</p>` : ""}
    <p style="${label}">Message</p>
    <div style="background:#fafafa;border:1px solid #e4e4e7;border-radius:12px;padding:18px;font-size:14px;line-height:1.6;white-space:pre-wrap">${escapeHtml(message)}</div>
    <p style="margin:24px 0 0;font-size:12px;color:#a1a1aa;text-align:center">Sent ${escapeHtml(sentAt)}. Reply to this email to answer ${escapeHtml(name)}.</p>
  </div>
</body></html>`;

    const text = `New inquiry via the portfolio\n-----------------------------\nFrom: ${name} <${email}>\nScope: ${service || "n/a"}\nBudget: ${budget || "n/a"}\n\n${message}\n\nSent: ${sentAt}`;

    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        "Content-Type": "application/json",
        "User-Agent": "ShohagPortfolio/1.0",
      },
      body: JSON.stringify({
        from: "Portfolio <onboarding@resend.dev>",
        to: [RECEIVER_EMAIL],
        reply_to: email,
        subject,
        html,
        text,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!res.ok) {
      // the upstream reason may name the account or key: keep it in the server log only
      console.error("[contact] Resend rejected the message", res.status);
      return json({ error: "The message could not be sent right now. Please use the direct email link instead." }, 502);
    }

    return json({ success: true });
  } catch (error) {
    console.error("[contact] unexpected failure", error instanceof Error ? error.name : "unknown");
    return json({ error: "Something went wrong. Please try again in a moment." }, 500);
  }
}

/** anything but POST is not allowed */
export function GET() {
  return json({ error: "Method not allowed." }, 405, { Allow: "POST" });
}
