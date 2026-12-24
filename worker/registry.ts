// The list of events other than the original Friendsmas, and sign-ins for the
// events page. One Durable Object holds it all.

import { DurableObject } from "cloudflare:workers";
import { SEEDED_EVENTS } from "../shared/events";
import type { Env } from "./room";

export interface EventEntry {
  slug: string;
  createdAt: number;
}

const MAX_SESSIONS = 8;

export class EventRegistry extends DurableObject<Env> {
  private async events(): Promise<EventEntry[]> {
    let list = await this.ctx.storage.get<EventEntry[]>("events");
    if (!list) {
      // Events made before the list existed.
      list = SEEDED_EVENTS.map((slug) => ({ slug, createdAt: Date.parse("2026-12-24T00:00:00Z") }));
      await this.ctx.storage.put("events", list);
    }
    return list;
  }

  async list(): Promise<EventEntry[]> {
    return this.events();
  }

  async has(slug: string): Promise<boolean> {
    return (await this.events()).some((e) => e.slug === slug);
  }

  async add(slug: string): Promise<boolean> {
    const list = await this.events();
    if (list.some((e) => e.slug === slug)) return false;
    list.push({ slug, createdAt: Date.now() });
    await this.ctx.storage.put("events", list);
    return true;
  }

  async remove(slug: string): Promise<void> {
    const list = (await this.events()).filter((e) => e.slug !== slug);
    await this.ctx.storage.put("events", list);
  }

  /** Signs in to the events page with the host password. Returns a token, or null. */
  async login(password: string): Promise<string | null> {
    const expected = this.env.HOST_PASSWORD;
    if (!expected || !(await sameText(password, expected))) return null;
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    const token = btoa(String.fromCharCode(...bytes)).replace(/[+/=]/g, "");
    const tokens = ((await this.ctx.storage.get<string[]>("tokens")) ?? []).slice(-(MAX_SESSIONS - 1));
    tokens.push(token);
    await this.ctx.storage.put("tokens", tokens);
    return token;
  }

  async signedIn(token: string): Promise<boolean> {
    return !!token && ((await this.ctx.storage.get<string[]>("tokens")) ?? []).includes(token);
  }
}

/** Compares two strings without giving away how much matched. */
async function sameText(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(a)), crypto.subtle.digest("SHA-256", enc.encode(b))]);
  const u = new Uint8Array(x);
  const v = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < u.length; i++) diff |= u[i] ^ v[i];
  return diff === 0;
}
