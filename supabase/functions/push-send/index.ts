// ============================================================
// Huffman's Cigar Log — "push-send" Edge Function (Web Push sender).
//
// A database trigger calls this with { title, body, url?, count? } and a
// shared secret header. It encrypts and delivers a Web Push to every stored
// admin subscription, so your phone buzzes (banner + sound + badge) even
// when the app is closed.
//
// Uses a Deno-native Web Push library (no Node crypto) so it runs on the
// Supabase Edge runtime.
//
// Secrets required: VAPID_PUBLIC, VAPID_PRIVATE, PUSH_SECRET
// ============================================================

import * as webpush from "jsr:@negrel/webpush@^0.5.0";

const SB_URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const VAPID_PUBLIC = Deno.env.get("VAPID_PUBLIC") || "";
const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE") || "";
const PUSH_SECRET = Deno.env.get("PUSH_SECRET") || "";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-push-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const svc = { apikey: SERVICE, Authorization: "Bearer " + SERVICE };

function b64urlToBytes(s: string): Uint8Array {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}
function bytesToB64url(b: Uint8Array): string {
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

// Build the ApplicationServer once, from the existing base64url VAPID keys.
let appServerPromise: Promise<webpush.ApplicationServer> | null = null;
function getAppServer(): Promise<webpush.ApplicationServer> {
  if (!appServerPromise) {
    appServerPromise = (async () => {
      const pub = b64urlToBytes(VAPID_PUBLIC); // 0x04 || X(32) || Y(32)
      const x = bytesToB64url(pub.slice(1, 33));
      const y = bytesToB64url(pub.slice(33, 65));
      const exported = {
        publicKey: { kty: "EC", crv: "P-256", x, y, key_ops: ["verify"], ext: true },
        privateKey: { kty: "EC", crv: "P-256", x, y, d: VAPID_PRIVATE, key_ops: ["sign"], ext: true },
      };
      const vapidKeys = await webpush.importVapidKeys(exported, { extractable: true });
      return await webpush.ApplicationServer.new({
        contactInformation: "mailto:kphuff88@gmail.com",
        vapidKeys,
      });
    })();
  }
  return appServerPromise;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  if (!PUSH_SECRET || req.headers.get("x-push-secret") !== PUSH_SECRET) return json({ error: "Forbidden." }, 403);
  if (!VAPID_PUBLIC || !VAPID_PRIVATE) return json({ error: "VAPID keys not configured." }, 500);

  const body = await req.json().catch(() => ({}));
  const payload = JSON.stringify({
    title: body.title || "Huffman's Cigar Log",
    body: body.body || "",
    url: body.url || "./",
    count: (typeof body.count === "number" ? body.count : undefined),
  });

  let appServer: webpush.ApplicationServer;
  try { appServer = await getAppServer(); }
  catch (e) { appServerPromise = null; return json({ error: "VAPID setup failed: " + String((e as Error)?.message || e).slice(0, 200) }, 500); }

  const r = await fetch(SB_URL + "/rest/v1/push_subscriptions?select=endpoint,p256dh,auth", { headers: svc });
  const subs = await r.json().catch(() => []);

  let sent = 0, removed = 0;
  const errors: string[] = [];
  for (const s of (Array.isArray(subs) ? subs : [])) {
    try {
      const subscriber = appServer.subscribe({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } });
      await subscriber.pushTextMessage(payload, {});
      sent++;
    } catch (e) {
      const err = e as { response?: { status?: number }; statusCode?: number; message?: string };
      const status = (err && err.response && err.response.status) || (err && err.statusCode) || 0;
      if (status === 404 || status === 410) {
        try {
          await fetch(SB_URL + "/rest/v1/push_subscriptions?endpoint=eq." + encodeURIComponent(s.endpoint), {
            method: "DELETE", headers: { ...svc, Prefer: "return=minimal" },
          });
          removed++;
        } catch (_) { /* ignore */ }
      } else {
        errors.push(String((err && err.message) || e).slice(0, 140));
      }
    }
  }
  return json({ ok: true, sent, removed, errors });
});

function json(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}
