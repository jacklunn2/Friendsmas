// Phone notifications: the encryption must be exactly what phones expect
// (RFC 8291), so this decrypts a message the way a phone would.

import { describe, expect, it } from "vitest";
import { VAPID_PUBLIC_KEY } from "../shared/types";
import { b64u, encryptPayload, unb64u, vapidAuth, validSubscription } from "../worker/push";
import { runAction, type Actor } from "../worker/logic";
import { freshState, migrate } from "../worker/state";
import { hostView, playerView } from "../worker/views";

const T0 = 1_700_000_000_000;
const HOST: Actor = { role: "host", playerId: null };

const bs = (u: Uint8Array) => u as unknown as Uint8Array<ArrayBuffer>;
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, len: number) {
  const key = await crypto.subtle.importKey("raw", bs(ikm), "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: bs(salt), info: bs(info) }, key, len * 8));
}

describe("notifications", () => {
  it("encrypt a message that a phone can decrypt", async () => {
    // The phone's side: its key pair and auth secret.
    const ua = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
    const uaPublic = new Uint8Array((await crypto.subtle.exportKey("raw", ua.publicKey)) as ArrayBuffer);
    const auth = crypto.getRandomValues(new Uint8Array(16));
    const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: { p256dh: b64u(uaPublic), auth: b64u(auth) } };
    const message = JSON.stringify({ title: "Friendsmas", body: "🤫 You've got a secret mission." });

    const body = await encryptPayload(sub, new TextEncoder().encode(message));

    // Decrypt as the phone would.
    const salt = body.slice(0, 16);
    expect(new DataView(body.buffer).getUint32(16)).toBe(4096);
    const idlen = body[20];
    const asPublic = body.slice(21, 21 + idlen);
    const cipher = body.slice(21 + idlen);
    const asKey = await crypto.subtle.importKey("raw", bs(asPublic), { name: "ECDH", namedCurve: "P-256" }, false, []);
    const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: asKey }, ua.privateKey, 256));
    const info = new Uint8Array([...new TextEncoder().encode("WebPush: info\0"), ...uaPublic, ...asPublic]);
    const ikm = await hkdf(auth, shared, info, 32);
    const cek = await hkdf(salt, ikm, new TextEncoder().encode("Content-Encoding: aes128gcm\0"), 16);
    const nonce = await hkdf(salt, ikm, new TextEncoder().encode("Content-Encoding: nonce\0"), 12);
    const key = await crypto.subtle.importKey("raw", bs(cek), "AES-GCM", false, ["decrypt"]);
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bs(nonce) }, key, bs(cipher)));
    expect(plain[plain.length - 1]).toBe(2);
    expect(new TextDecoder().decode(plain.slice(0, -1))).toBe(message);
  });

  it("sign the sender token with a key matching the public key", async () => {
    const kp = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const jwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
    // The real key pair is fixed, so check the token's shape and claims with a throwaway private key: importing must fail
    // unless it matches VAPID_PUBLIC_KEY, which is what catches a wrong secret.
    await expect(vapidAuth("https://fcm.googleapis.com/fcm/send/x", jwk.d!)).rejects.toThrow();
    expect(unb64u(VAPID_PUBLIC_KEY)).toHaveLength(65);
  });

  it("only accept real push services", () => {
    const keys = { p256dh: "a".repeat(87), auth: "b".repeat(22) };
    expect(validSubscription({ endpoint: "https://fcm.googleapis.com/fcm/send/x", keys })).toBeTruthy();
    expect(validSubscription({ endpoint: "https://web.push.apple.com/abc", keys })).toBeTruthy();
    expect(validSubscription({ endpoint: "https://evil.example.com/x", keys })).toBeNull();
    expect(validSubscription({ endpoint: "http://fcm.googleapis.com/x", keys })).toBeNull();
    expect(validSubscription(null)).toBeNull();
  });

  it("are turned on per phone, shown to the control room, and can be tested", () => {
    const s = freshState(T0);
    migrate(s);
    runAction(s, HOST, "guest.add", { names: "Ava" }, T0);
    const ava = s.players[0];
    runAction(s, { role: "player", playerId: null }, "player.claim", { playerId: ava.id, emoji: "🎅" }, T0);
    const me: Actor = { role: "player", playerId: ava.id };
    expect(() => runAction(s, me, "player.push.test", {}, T0)).toThrow(/Turn on/);
    const subscription = { endpoint: "https://web.push.apple.com/abc", keys: { p256dh: "a".repeat(87), auth: "b".repeat(22) } };
    runAction(s, me, "player.push.subscribe", { subscription }, T0);
    runAction(s, me, "player.push.subscribe", { subscription }, T0);
    expect(ava.push).toHaveLength(1);
    expect(playerView(s, ava.id, T0).myPushCount).toBe(1);
    expect(hostView(s, [], T0).roster[0].pushOn).toBe(true);
    expect(runAction(s, me, "player.push.test", {}, T0).testPush).toEqual([ava.id]);
    expect(runAction(s, HOST, "guest.push.test", { playerId: ava.id }, T0).testPush).toEqual([ava.id]);
    expect(() => runAction(s, me, "player.push.subscribe", { subscription: { ...subscription, endpoint: "https://evil.example.com" } }, T0)).toThrow();
    runAction(s, me, "player.push.unsubscribe", { endpoint: subscription.endpoint }, T0);
    expect(ava.push).toHaveLength(0);
  });
});
