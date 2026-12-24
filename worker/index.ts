import { EventRoom, type Env } from "./room";
import { EventRegistry } from "./registry";
import { LEGACY_EVENT, validSlug, EVENT_NAME_MAX, nameFromSlug } from "../shared/events";

export { EventRoom, EventRegistry };

// The original event's room name is fixed so every request reaches the same
// Durable Object. Other events get a room of their own, named by address,
// once the registry lists them.

const registry = (env: Env) => env.REGISTRY.get(env.REGISTRY.idFromName("events"));
const room = (env: Env, slug: string) => env.ROOM.get(env.ROOM.idFromName(slug));

// Which addresses are events, remembered for a little while per Worker.
const known = new Map<string, { yes: boolean; at: number }>();
async function isEvent(env: Env, slug: string): Promise<boolean> {
  const hit = known.get(slug);
  if (hit && Date.now() - hit.at < 30_000) return hit.yes;
  const yes = validSlug(slug) && (await registry(env).has(slug));
  known.set(slug, { yes, at: Date.now() });
  return yes;
}

/** A request for an event's room, as the room expects it. */
function forRoom(request: Request, path: string, slug: string | null, init?: RequestInit): Request {
  const url = new URL(request.url);
  url.pathname = path;
  const r = new Request(url.toString(), init ? { ...init, headers: init.headers } : request);
  // Only this Worker says which event a request is for.
  r.headers.delete("x-event-slug");
  if (slug) r.headers.set("x-event-slug", slug);
  return r;
}

function internal(slug: string | null, env: Env, path: string, body?: unknown): Promise<Response> {
  const stub = room(env, slug ?? LEGACY_EVENT);
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (slug) headers["x-event-slug"] = slug;
  return stub.fetch(`https://room${path}`, body === undefined ? { headers } : { method: "POST", headers, body: JSON.stringify(body) });
}

async function manifest(env: Env, slug: string): Promise<Response> {
  const sum = (await (await internal(slug, env, "/api/internal/summary")).json().catch(() => null)) as { name?: string } | null;
  const name = sum?.name || nameFromSlug(slug);
  return Response.json(
    {
      name,
      short_name: name,
      display: "standalone",
      background_color: "#0d2620",
      theme_color: "#0d2620",
      icons: [
        { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
        { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any maskable" },
      ],
    },
    { headers: { "content-type": "application/manifest+json" } },
  );
}

// ---------------------------------------------------------------------------
// The events page's API: sign in, list, add, delete.

async function admin(request: Request, env: Env, path: string): Promise<Response> {
  const reg = registry(env);
  if (path === "login" && request.method === "POST") {
    const body = (await request.json().catch(() => ({}))) as { password?: string };
    const token = typeof body.password === "string" ? await reg.login(body.password) : null;
    if (!token) return Response.json({ error: "That isn't the host password." }, { status: 401 });
    return Response.json({ token });
  }
  const token = (request.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  if (!(await reg.signedIn(token))) return Response.json({ error: "Sign in again." }, { status: 401 });

  if (path === "events" && request.method === "GET") {
    const entries = await reg.list();
    const summaries = await Promise.all(
      [null, ...entries.map((e) => e.slug)].map(async (slug) => {
        const sum = await (await internal(slug, env, "/api/internal/summary")).json().catch(() => ({}));
        const entry = entries.find((e) => e.slug === slug);
        return { slug, original: slug === null, createdAt: entry?.createdAt ?? null, ...(sum as object) };
      }),
    );
    return Response.json({ events: summaries });
  }

  if (path === "events" && request.method === "POST") {
    const body = (await request.json().catch(() => ({}))) as { name?: string; slug?: string; date?: string };
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const slug = typeof body.slug === "string" ? body.slug.trim().toLowerCase() : "";
    const date = typeof body.date === "string" ? body.date : "";
    if (!name) return Response.json({ error: "Give the event a name." }, { status: 400 });
    if (name.length > EVENT_NAME_MAX) return Response.json({ error: `Names can be up to ${EVENT_NAME_MAX} characters.` }, { status: 400 });
    if (!validSlug(slug))
      return Response.json({ error: "The address needs 3 to 30 lowercase letters, numbers or dashes, and can't be one the app already uses." }, { status: 400 });
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ error: "Choose a date." }, { status: 400 });
    if (!(await reg.add(slug))) return Response.json({ error: "There's already an event at that address." }, { status: 409 });
    known.delete(slug);
    await internal(slug, env, "/api/internal/setup", { name, date });
    return Response.json({ slug });
  }

  const del = path.match(/^events\/([a-z0-9-]+)$/);
  if (del && request.method === "DELETE") {
    const slug = del[1];
    if (slug === LEGACY_EVENT) return Response.json({ error: "The original Friendsmas can't be deleted from here." }, { status: 400 });
    if (!(await reg.has(slug))) return Response.json({ error: "There's no event at that address." }, { status: 404 });
    const body = (await request.json().catch(() => ({}))) as { confirm?: string };
    const sum = (await (await internal(slug, env, "/api/internal/summary")).json().catch(() => ({}))) as { name?: string };
    if ((body.confirm ?? "").trim().toLowerCase() !== (sum.name ?? slug).trim().toLowerCase())
      return Response.json({ error: "Type the event's name to confirm." }, { status: 400 });
    await reg.remove(slug);
    known.delete(slug);
    await internal(slug, env, "/api/internal/delete", {});
    return Response.json({ ok: true });
  }
  return Response.json({ error: "Not found" }, { status: 404 });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/internal")) return new Response("Not found", { status: 404 });
    if (url.pathname.startsWith("/api/")) return room(env, LEGACY_EVENT).fetch(forRoom(request, url.pathname, null));
    const adminPath = url.pathname.match(/^\/admin\/api\/(.+)$/);
    if (adminPath) return admin(request, env, adminPath[1]);
    const m = url.pathname.match(/^\/([a-z0-9-]+)\/(api\/.*|manifest\.webmanifest)$/);
    if (m && validSlug(m[1])) {
      const slug = m[1];
      if (!(await isEvent(env, slug))) return Response.json({ error: "There's no event at this address." }, { status: 404 });
      if (m[2] === "manifest.webmanifest") return manifest(env, slug);
      if (m[2].startsWith("api/internal")) return new Response("Not found", { status: 404 });
      return room(env, slug).fetch(forRoom(request, "/" + m[2], slug));
    }
    if (!env.ASSETS) return new Response("Not found", { status: 404 });
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
