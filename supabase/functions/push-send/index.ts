// ============================================================
// Huffman's Cigar Log — "push-send" Edge Function (Web Push sender).
//
// A database trigger calls this with { title, body, url?, count? } and a
// shared secret header. It encrypts and delivers a Web Push to every stored
// admin subscription, so your phone buzzes (banner + sound + badge) even
// when the app is closed.
//
// One-time setup:
//   1. Run supabase-webpush.sql in the SQL editor.
//   2. Deploy this function (named exactly: push-send).
//   3. Add secrets:
//        VAPID_PUBLIC   = the public key from the app
//        VAPID_PRIVATE  = the private key (keep secret!)
//        PUSH_SECRET    = any long random string (also in the SQL trigger)
// ============================================================

import webpush from "npm:web-push@3.6.7";

const SB_URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const VAPID_PUBLIC = Deno.env.get("VAPID_PUBLIC") || "";
const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE") || "";
const PUSH_SECRET = Deno.env.get("PUSH_SECRET") || "";

try { webpush.setVapidDetails("mailto:kphuff88@gmail.com", VAPID_PUBLIC, VAPID_PRIVATE); } catch (_) { /* set on first send */ }

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-push-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const svc = { apikey: SERVICE, Authorization: "Bearer " + SERVICE };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  // Only callers who know the shared secret may send pushes.
  if (!PUSH_SECRET || req.headers.get("x-push-secret") !== PUSH_SECRET) {
    return json({ error: "Forbidden." }, 403);
  }
  if (!VAPID_PUBLIC || !VAPID_PRIVATE) return json({ error: "VAPID keys not configured." }, 500);

  const body = await req.json().catch(() => ({}));
  const payload = JSON.stringify({
    title: body.title || "Huffman's Cigar Log",
    body: body.body || "",
    url: body.url || "./",
    count: (typeof body.count === "number" ? body.count : undefined),
  });

  const r = await fetch(SB_URL + "/rest/v1/push_subscriptions?select=endpoint,p256dh,auth", { headers: svc });
  const subs = await r.json().catch(() => []);

  let sent = 0, removed = 0;
  for (const s of (Array.isArray(subs) ? subs : [])) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload);
      sent++;
    } catch (e) {
      const code = (e && (e as { statusCode?: number }).statusCode) || 0;
      if (code === 404 || code === 410) {
        // Subscription is dead — remove it.
        try {
          await fetch(SB_URL + "/rest/v1/push_subscriptions?endpoint=eq." + encodeURIComponent(s.endpoint), {
            method: "DELETE", headers: { ...svc, Prefer: "return=minimal" },
          });
          removed++;
        } catch (_) { /* ignore */ }
      }
    }
  }
  return json({ ok: true, sent, removed });
});

function json(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}
