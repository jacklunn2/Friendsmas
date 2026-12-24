import { EventRoom, type Env } from "./room";
import { LEGACY_EVENT, OTHER_EVENTS, isOtherEvent } from "../shared/events";

export { EventRoom };

// The original event's room name is fixed so every request reaches the same
// Durable Object. Other events get a room of their own, named by address.

function manifest(slug: string): Response {
  const name = OTHER_EVENTS[slug].name;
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

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      const stub = env.ROOM.get(env.ROOM.idFromName(LEGACY_EVENT));
      // Only this Worker says which event a request is for.
      const plain = new Request(request);
      plain.headers.delete("x-event-slug");
      return stub.fetch(plain);
    }
    const m = url.pathname.match(/^\/([a-z0-9-]+)\/(api\/.*|manifest\.webmanifest)$/);
    if (m && isOtherEvent(m[1])) {
      const slug = m[1];
      if (m[2] === "manifest.webmanifest") return manifest(slug);
      // The room sees the same /api/... paths as the original event.
      const inner = new URL(request.url);
      inner.pathname = "/" + m[2];
      const forwarded = new Request(inner.toString(), request);
      forwarded.headers.set("x-event-slug", slug);
      const stub = env.ROOM.get(env.ROOM.idFromName(slug));
      return stub.fetch(forwarded);
    }
    if (!env.ASSETS) return new Response("Not found", { status: 404 });
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
