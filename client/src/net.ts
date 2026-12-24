import { applySettings, BASE, eventKey } from "./event";
import type { EventSettings } from "../../shared/events";
import { BUILD_ID } from "../../shared/build";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AnyView, Role, ServerMessage } from "../../shared/types";

export type ConnStatus = "connecting" | "open" | "reconnecting";

interface Options {
  role: Role;
  code?: string;
  /** Read when (re)connecting, so a new token doesn't force a reconnect. */
  getToken?: () => string | null;
  enabled?: boolean;
  onWelcome?: (token: string, playerId: string) => void;
}

interface Pending {
  resolve: (data: unknown) => void;
  reject: (err: Error) => void;
}

/**
 * One live connection to the event room. Reconnects on its own, and every
 * request returns a promise that settles when the server answers.
 */
export function useRoom<V extends AnyView>({ role, code, getToken, enabled = true, onWelcome }: Options) {
  const [view, setView] = useState<V | null>(null);
  const [status, setStatus] = useState<ConnStatus>("connecting");
  const [unauthorized, setUnauthorized] = useState<string | null>(null);
  const [clockOffset, setClockOffset] = useState(0);
  const wsRef = useRef<WebSocket | null>(null);
  const pending = useRef(new Map<string, Pending>());
  const welcomeRef = useRef(onWelcome);
  welcomeRef.current = onWelcome;
  const tokenRef = useRef(getToken);
  tokenRef.current = getToken;

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let attempt = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let ping: ReturnType<typeof setInterval> | undefined;
    let probe: ReturnType<typeof setTimeout> | undefined;
    // When the server was last heard from. Phones often kill a connection
    // without closing it (locked screen, app in the background, a server
    // restart), so silence is the only sign: then start a fresh one.
    let lastHeard = Date.now();

    const failAll = (message: string) => {
      for (const p of pending.current.values()) p.reject(new Error(message));
      pending.current.clear();
    };

    const connect = () => {
      // Tells the server which build this screen is running.
      const params = new URLSearchParams({ role, v: BUILD_ID });
      if (code) params.set("code", code);
      const token = tokenRef.current?.();
      if (token) params.set("token", token);
      const proto = location.protocol === "https:" ? "wss" : "ws";
      const ws = new WebSocket(`${proto}://${location.host}${BASE}/api/ws?${params}`);
      wsRef.current = ws;
      let refused = false;

      ws.onopen = () => {
        attempt = 0;
        lastHeard = Date.now();
        setStatus("open");
        ping = setInterval(() => {
          // The server answers every ping, so a minute of silence means the connection is dead.
          if (Date.now() - lastHeard > 60_000) return restart();
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ a: "ping", rid: "ping" }));
        }, 20_000);
      };

      ws.onmessage = (ev) => {
        lastHeard = Date.now();
        let msg: ServerMessage;
        try {
          msg = JSON.parse(ev.data);
        } catch {
          return;
        }
        switch (msg.type) {
          case "state":
            setClockOffset(msg.view.serverTime - Date.now());
            applySettings((msg.view as { settings?: EventSettings }).settings);
            setView(msg.view as V);
            break;
          case "ok": {
            const p = pending.current.get(msg.rid);
            pending.current.delete(msg.rid);
            p?.resolve(msg.data);
            break;
          }
          case "welcome": {
            welcomeRef.current?.(msg.token, msg.playerId);
            const p = msg.rid ? pending.current.get(msg.rid) : undefined;
            if (msg.rid) pending.current.delete(msg.rid);
            p?.resolve({ playerId: msg.playerId });
            break;
          }
          case "error": {
            const p = msg.rid ? pending.current.get(msg.rid) : undefined;
            if (msg.rid) pending.current.delete(msg.rid);
            p?.reject(new Error(msg.message));
            break;
          }
          case "unauthorized":
            refused = true;
            setUnauthorized(msg.message);
            break;
        }
      };

      ws.onclose = () => {
        clearInterval(ping);
        failAll("The connection dropped. Try again in a moment.");
        if (stopped || refused) return;
        setStatus("reconnecting");
        const delay = Math.min(8000, 500 * 2 ** attempt++);
        retry = setTimeout(connect, delay);
      };
    };

    /** Drops the current connection without waiting for it to close, and opens a new one. */
    const restart = () => {
      if (stopped) return;
      const old = wsRef.current;
      if (old) {
        old.onclose = null;
        old.onmessage = null;
        old.onopen = null;
        try {
          old.close();
        } catch {
          // already gone
        }
      }
      clearInterval(ping);
      clearTimeout(retry);
      clearTimeout(probe);
      failAll("The connection dropped. Try again in a moment.");
      attempt = 0;
      setStatus("reconnecting");
      connect();
    };

    /** Back on screen or back online: check the connection still works, and replace it if not. */
    const check = () => {
      if (stopped || document.visibilityState !== "visible") return;
      const ws = wsRef.current;
      if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) return restart();
      if (ws.readyState !== WebSocket.OPEN) return;
      const asked = Date.now();
      ws.send(JSON.stringify({ a: "ping", rid: "ping" }));
      clearTimeout(probe);
      probe = setTimeout(() => {
        if (lastHeard < asked) restart();
      }, 4000);
    };

    setUnauthorized(null);
    setStatus("connecting");
    connect();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("online", check);
    window.addEventListener("pageshow", check);
    window.addEventListener("focus", check);
    return () => {
      stopped = true;
      clearTimeout(retry);
      clearTimeout(probe);
      clearInterval(ping);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("online", check);
      window.removeEventListener("pageshow", check);
      window.removeEventListener("focus", check);
      wsRef.current?.close();
      failAll("Disconnected.");
    };
  }, [role, code, enabled]);

  const send = useCallback(<T = unknown>(action: string, payload?: Record<string, unknown>): Promise<T> => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error("Not connected yet. Try again in a moment."));
    }
    const rid = Math.random().toString(36).slice(2, 10);
    return new Promise<T>((resolve, reject) => {
      pending.current.set(rid, { resolve: resolve as (d: unknown) => void, reject });
      ws.send(JSON.stringify({ a: action, rid, p: payload }));
    });
  }, []);

  /** The server's clock, so countdowns agree across devices. */
  const serverNow = useCallback(() => Date.now() + clockOffset, [clockOffset]);

  return { view, status, unauthorized, send, serverNow };
}

/** Re-renders every `ms` while active; returns the current time. */
export function useTicker(ms: number, active = true): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms, active]);
  return now;
}

export function storage(key: string) {
  return {
    get(): string | null {
      try {
        return localStorage.getItem(eventKey(key));
      } catch {
        return null;
      }
    },
    set(value: string | null) {
      try {
        if (value === null) localStorage.removeItem(eventKey(key));
        else localStorage.setItem(eventKey(key), value);
      } catch {
        // private mode: the session just won't be remembered
      }
    },
  };
}
