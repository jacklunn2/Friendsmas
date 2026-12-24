// All events: every event on this site, with its links. Add a new event (a
// new day), or delete one. Signs in with the host password.

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { dateLabel, EVENT_NAME_MAX, validSlug } from "../../../shared/events";
import { storage } from "../net";

const token = storage("fm.adminToken");

interface EventRow {
  slug: string | null;
  original: boolean;
  name?: string;
  date?: string;
  eventCode?: string;
  guests?: number;
  joined?: number;
  teams?: number;
  started?: boolean;
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`/admin/api/${path}`, {
    ...init,
    headers: { "content-type": "application/json", authorization: `Bearer ${token.get() ?? ""}`, ...(init.headers ?? {}) },
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (res.status === 401 && path !== "login") token.set(null);
  if (!res.ok) throw Object.assign(new Error(body.error ?? "Something went wrong. Try again."), { status: res.status });
  return body;
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 30)
    .replace(/-+$/, "");
}

export function AdminApp() {
  const [signedIn, setSignedIn] = useState(!!token.get());
  return signedIn ? <Events onSignOut={() => setSignedIn(false)} /> : <SignIn onIn={() => setSignedIn(true)} />;
}

function SignIn({ onIn }: { onIn: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { token: t } = await api<{ token: string }>("login", { method: "POST", body: JSON.stringify({ password }) });
      token.set(t);
      onIn();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="phone">
      <span className="wordmark wordmark--phone">All events</span>
      <form className="phone__card" onSubmit={submit}>
        <h1 className="phone__title">Sign in</h1>
        <label className="field">
          <span className="field__label">Host password</span>
          <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />
        </label>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button className="btn btn--primary btn--block" disabled={busy || !password}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </main>
  );
}

function Events({ onSignOut }: { onSignOut: () => void }) {
  const [events, setEvents] = useState<EventRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setEvents((await api<{ events: EventRow[] }>("events")).events);
      setError(null);
    } catch (err) {
      if ((err as { status?: number }).status === 401) onSignOut();
      else setError((err as Error).message);
    }
  }, [onSignOut]);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <main className="host admin">
      <header className="topbar">
        <div className="topbar__brand">
          <span className="wordmark wordmark--host">All events</span>
        </div>
        <div className="topbar__actions">
          <button
            className="btn btn--ghost"
            onClick={() => {
              token.set(null);
              onSignOut();
            }}
          >
            Sign out
          </button>
        </div>
      </header>
      {error && <p className="callout callout--warn">{error}</p>}
      <section className="admin__list" aria-label="Events">
        {events === null ? <p className="host__muted">Loading…</p> : events.map((e) => <EventCard key={e.slug ?? "original"} event={e} onChanged={load} />)}
      </section>
      <NewEvent existing={(events ?? []).flatMap((e) => (e.slug ? [e.slug] : []))} onMade={load} />
    </main>
  );
}

function EventCard({ event: e, onChanged }: { event: EventRow; onChanged: () => void }) {
  const base = e.slug ? `/${e.slug}` : "";
  const [deleting, setDeleting] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const name = e.name ?? e.slug ?? "Friendsmas";
  const when = dateLabel(e.date ?? "");
  const remove = async (ev: FormEvent) => {
    ev.preventDefault();
    setError(null);
    try {
      await api(`events/${e.slug}`, { method: "DELETE", body: JSON.stringify({ confirm }) });
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    }
  };
  return (
    <article className="panel admin__event">
      <header className="panel__head">
        <h2 className="panel__title">{name}</h2>
        <span className="panel__meta">{when || "No date yet"}</span>
      </header>
      <p className="host__muted">
        {location.host}
        {base || "/"} · {e.joined ?? 0} of {e.guests ?? 0} guests joined{e.teams ? ` · ${e.teams} teams` : ""}
        {e.original ? " · the original event" : ""}
      </p>
      <div className="row__actions admin__links">
        <a className="btn btn--small btn--primary" href={`${base}/host`}>
          Control room
        </a>
        <a className="btn btn--small btn--secondary" href={`${base}/tv`}>
          Connect a TV
        </a>
        {e.eventCode && (
          <button
            type="button"
            className="btn btn--small btn--secondary"
            onClick={() => {
              const url = `${location.origin}${base}/e/${e.eventCode}`;
              navigator.clipboard.writeText(url).catch(() => window.prompt("Copy the guest link:", url));
            }}
          >
            Copy guest link
          </button>
        )}
        {!e.original && !deleting && (
          <button type="button" className="btn btn--small btn--ghost admin__delete" onClick={() => setDeleting(true)}>
            Delete…
          </button>
        )}
      </div>
      {deleting && (
        <form className="callout callout--warn admin__confirm" onSubmit={remove}>
          <p>
            <strong>Delete {name}?</strong> This removes its guests, survey answers, photos, questions and points for good. It can't be undone.
          </p>
          <label className="field">
            <span className="field__label">Type {name} to confirm</span>
            <input className="input" value={confirm} onChange={(ev) => setConfirm(ev.target.value)} autoFocus />
          </label>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <div className="row__actions">
            <button className="btn btn--small btn--warn" disabled={confirm.trim().toLowerCase() !== name.trim().toLowerCase()}>
              Delete for good
            </button>
            <button
              type="button"
              className="btn btn--small btn--ghost"
              onClick={() => {
                setDeleting(false);
                setConfirm("");
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </article>
  );
}

function NewEvent({ existing, onMade }: { existing: string[]; onMade: () => void }) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [date, setDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const address = slugTouched ? slug : slugify(name);
  const taken = existing.includes(address);
  const ok = !!name.trim() && validSlug(address) && !taken;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("events", { method: "POST", body: JSON.stringify({ name: name.trim(), slug: address, date }) });
      setName("");
      setSlug("");
      setSlugTouched(false);
      setDate("");
      onMade();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="panel" aria-labelledby="new-h">
      <header className="panel__head">
        <h2 id="new-h" className="panel__title">
          Add a new event
        </h2>
      </header>
      <p className="host__muted">
        A fresh event of its own: its own guests, survey, questions and points. It starts with three quiz rounds and two games; change the running
        order, survey questions and secret missions in its control room. It uses the same host password.
      </p>
      <form className="inline-form" onSubmit={submit}>
        <div className="inline-form__row">
          <label className="field">
            <span className="field__label">Name</span>
            <input className="input" value={name} maxLength={EVENT_NAME_MAX} placeholder="e.g. Boxing Day" onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field">
            <span className="field__label">Address</span>
            <input
              className="input"
              value={address}
              maxLength={30}
              onChange={(e) => {
                setSlugTouched(true);
                setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""));
              }}
            />
          </label>
          <label className="field">
            <span className="field__label">Date</span>
            <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
        </div>
        <p className="host__muted">
          {address ? `${location.host}/${address}` : "The address comes from the name."}
          {taken ? " · already taken" : address && !validSlug(address) ? " · needs 3 to 30 letters, numbers or dashes" : ""}
        </p>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <button className="btn btn--primary" disabled={!ok || busy}>
          {busy ? "Making it…" : "Add event"}
        </button>
      </form>
    </section>
  );
}
