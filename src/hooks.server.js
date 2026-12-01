// src/hooks.server.js
/**
 * SvelteKit server hook — Better Auth + D1
 */
globalThis.process = globalThis.process || {};
globalThis.process.env = globalThis.process.env || {};

import { createAuth } from "#lib/auth.js";
import { svelteKitHandler } from "better-auth/svelte-kit";
import { building } from "$app/env";
import { env } from 'cloudflare:workers';

/** The hosts the staging environment answers on: for the people who test the
 *  site, never for a search index. */
const STAGING_HOSTS = new Set([
  "staging.patrouch.ca",
  "02-ca-patrouch-staging.chef-tech.workers.dev",
]);

/** @type {import('@sveltejs/kit/hooks').Handle} */
export async function handle({ event, resolve }) {
  // Skip during build
  if (building) return resolve(event);

  // ⚠️ CRITICAL: Force real D1
  if (!env?.DB_book) {
    throw new Error('❌ D1 database binding "DB_book" not found.');
  }

  event.locals.db = env.DB_book;
  event.locals.platform = { env }; // kit3: adapter no longer passes platform; shim for any locals.platform consumers

  // Locale
  const localeCookie =
    event.cookies.get("preferredLanguage") || event.cookies.get("locale");
  event.locals.locale = ["en", "es", "fr"].includes(localeCookie)
    ? localeCookie
    : "es";

  // /oulipo/duel — the solitaire duel has a site of its own now, oulipo.party,
  // where it lives at /duel beside the Siege (/ is the landing page).
  // Anyone on an old link is sent there, in the language they were reading.
  // Kept for good, for bookmarks and links elsewhere. It is answered here
  // because the framework's own redirect refuses an address outside the site.
  if (event.url.pathname.replace(/\/+$/, "") === "/oulipo/duel") {
    return new Response(null, {
      status: 302,
      headers: { location: `https://oulipo.party/duel?lang=${event.locals.locale}` },
    });
  }

  // Better Auth — intercept /api/auth/* first
  const auth = createAuth(env);
  event.locals.auth = auth;

  if (event.url.pathname.startsWith("/api/auth")) {
    return svelteKitHandler({ event, resolve, auth, building });
  }

  // Session for non-auth routes
  try {
    const session = await auth.api.getSession({
      headers: event.request.headers,
    });
    if (session) {
      event.locals.session = session.session;
      event.locals.user = {
        id: session.user.id,
        username:
          session.user.username ||
          session.user.email?.split("@")[0] ||
          session.user.name ||
          "unknown",
        email: session.user.email,
        email_verified: session.user.emailVerified,
        role: session.user.role || "user",
        bio: session.user.bio || null,
        avatar_url: session.user.image || null,
        display_name: session.user.name || null,
        created_at: session.user.createdAt,
      };
    } else {
      event.locals.session = null;
      event.locals.user = null;
    }
  } catch (e) {
    console.error("❌ Session error:", e.message);
    event.locals.session = null;
    event.locals.user = null;
  }

  const response = await resolve(event);

  // A staging clone of the sign-in pages, crawlable under another name, is
  // exactly the shape a phishing classifier flags: staging is for the people
  // who test the site, never for a search index. (Static assets bypass the
  // Worker; this marks what the Worker serves — the pages.)
  if (STAGING_HOSTS.has(event.url.hostname)) {
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
  }

  return response;
}
