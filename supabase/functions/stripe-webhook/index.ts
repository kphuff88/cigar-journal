// ============================================================
// Cigar Log — "stripe-webhook" (Supabase Edge Function)
//
// Stripe calls this the moment a checkout finishes. When it's a new
// yearly subscription, we email the subscriber a branded confirmation
// (a "welcome / you're all set" email) that restates the auto-renewal
// terms and exactly how to cancel.
//
// WHY: California's Automatic Renewal Law (and the FTC's rules that the
// other state laws follow) want a retainable ACKNOWLEDGMENT after the
// purchase that includes the renewal terms AND the cancellation method.
// Stripe's plain receipt shows the charge but not how to cancel — this
// closes that gap.
//
// Security: this endpoint is public (Stripe calls it, not a signed-in
// user), so it is deployed with **Verify JWT = OFF**. Instead it checks
// Stripe's signature on every request using STRIPE_WEBHOOK_SECRET, so
// only genuine Stripe events are accepted.
//
// A small table (sub_confirmations) stops anyone being emailed twice if
// Stripe redelivers the same event.
//
// One-time setup (see BILLING_SETUP.md / the chat steps):
//   1. Deploy this function (named exactly: stripe-webhook) with
//      Verify JWT = OFF.
//   2. In Stripe → Developers → Webhooks, add an endpoint pointing at
//      this function's URL, subscribed to "checkout.session.completed".
//   3. Copy that endpoint's "Signing secret" (whsec_...) and add it as
//      the Supabase secret STRIPE_WEBHOOK_SECRET.
//   4. Run supabase-sub-confirmations.sql once (creates the dedupe table).
//
// Secrets used: STRIPE_WEBHOOK_SECRET, STRIPE_SECRET_KEY, RESEND_API_KEY
// (+ the built-in SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY)
// ============================================================

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, stripe-signature",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const FROM = "Huffman's Cigar Log <noreply@huffmanscigarlog.com>";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  const WH_SECRET = Deno.env.get("STRIPE_WEBHOOK_SECRET") || "";
  const STRIPE = Deno.env.get("STRIPE_SECRET_KEY") || "";
  const RESEND = Deno.env.get("RESEND_API_KEY") || "";
  const SB = Deno.env.get("SUPABASE_URL") || "";
  const SRV = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!WH_SECRET || !STRIPE || !RESEND || !SB || !SRV) {
    return json({ error: "Server not fully configured." }, 500);
  }

  // Stripe signs the RAW body — read it as text and verify before parsing.
  const raw = await req.text();
  const sig = req.headers.get("stripe-signature") || "";
  const ok = await verifyStripeSig(raw, sig, WH_SECRET).catch(() => false);
  if (!ok) return json({ error: "Bad signature." }, 400);

  let event: any;
  try { event = JSON.parse(raw); } catch { return json({ error: "Bad JSON." }, 400); }

  // We only act on a completed, subscription-mode checkout. Everything
  // else we acknowledge with 200 so Stripe doesn't keep retrying.
  if (event.type !== "checkout.session.completed") return json({ ok: true, ignored: event.type });
  const session = (event.data && event.data.object) || {};
  if (session.mode !== "subscription") return json({ ok: true, ignored: "not a subscription" });

  const svc = { apikey: SRV, Authorization: "Bearer " + SRV };

  // Already handled this exact event? (Stripe redelivers on its own schedule.)
  const eventId = event.id;
  const chk = await fetch(
    `${SB}/rest/v1/sub_confirmations?event_id=eq.${encodeURIComponent(eventId)}&select=event_id`,
    { headers: svc },
  );
  const rows = await chk.json().catch(() => []);
  if (Array.isArray(rows) && rows.length) return json({ ok: true, deduped: true });

  const email = (session.customer_details && session.customer_details.email) || session.customer_email || "";
  if (!email) return json({ ok: true, skipped: "no email on session" });

  // Best effort: look up the subscription to show the exact renewal date.
  let renewalStr = "";
  try {
    if (session.subscription) {
      const sr = await fetch(
        "https://api.stripe.com/v1/subscriptions/" + encodeURIComponent(session.subscription),
        { headers: { Authorization: "Bearer " + STRIPE } },
      );
      const sub = await sr.json();
      if (sr.ok && sub && sub.current_period_end) {
        renewalStr = new Date(sub.current_period_end * 1000)
          .toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });
      }
    }
  } catch (_) { /* no date is fine; the email still states it renews yearly */ }

  const er = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: "Bearer " + RESEND, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: FROM,
      to: email,
      subject: "You're all set — welcome to Huffman's Cigar Log",
      html: buildEmail(renewalStr),
    }),
  });
  // If the email fails, return 5xx so Stripe retries later (and the
  // dedupe row is NOT written, so the retry can send it).
  if (!er.ok) {
    return json({ error: "Email send failed.", detail: (await er.text().catch(() => "")).slice(0, 160) }, 502);
  }

  await fetch(`${SB}/rest/v1/sub_confirmations`, {
    method: "POST",
    headers: { ...svc, "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify({ event_id: eventId, email }),
  });

  return json({ ok: true, sent: true });
});

// --- Stripe signature check (HMAC-SHA256 over "timestamp.rawBody") ---
async function verifyStripeSig(rawBody: string, header: string, secret: string): Promise<boolean> {
  if (!header) return false;
  let t = "";
  const v1: string[] = [];
  for (const part of header.split(",")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k === "t") t = v;
    else if (k === "v1") v1.push(v);
  }
  if (!t || !v1.length) return false;

  // Reject very old/replayed timestamps (5-minute tolerance).
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(Number(t)) || Math.abs(now - Number(t)) > 300) return false;

  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(`${t}.${rawBody}`));
  const expected = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return v1.some((s) => timingSafeEqual(s, expected));
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function buildEmail(renewalStr: string): string {
  const renewLine = renewalStr
    ? `Your subscription is active. It will <b>renew automatically on ${renewalStr}</b> for <b>$4.99 a year</b> (plus any applicable sales tax), and each year after that, until you cancel.`
    : `Your subscription is active. It will <b>renew automatically each year</b> for <b>$4.99 a year</b> (plus any applicable sales tax) until you cancel.`;
  return `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1ece3;padding:24px 0;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <tr><td align="center">
    <table role="presentation" width="480" cellpadding="0" cellspacing="0" style="max-width:480px;width:100%;background:#ffffff;border:1px solid #e3d9c8;border-radius:12px;overflow:hidden;">
      <tr><td style="background:#2b1a10;padding:18px 28px;">
        <table role="presentation" cellpadding="0" cellspacing="0"><tr>
          <td style="padding-right:14px;vertical-align:middle;"><img src="https://huffmanscigarlog.com/icon-192.png" width="46" height="46" alt="" style="display:block;border-radius:10px;"></td>
          <td style="vertical-align:middle;"><div style="font-size:13px;letter-spacing:3px;color:#c19763;font-weight:700;">HUFFMAN'S</div><div style="font-size:26px;color:#f3e7cb;font-weight:800;line-height:1.1;">Cigar Log</div></td>
        </tr></table>
      </td></tr>
      <tr><td style="padding:28px;color:#2b1a10;">
        <h1 style="margin:0 0 14px;font-size:20px;color:#2b1a10;">You're all set! 🎉</h1>
        <p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#44352a;">Thanks for subscribing to Huffman's Cigar Log — your account is ready, and every cigar, photo, rating and note you add stays saved.</p>
        <p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#44352a;">${renewLine}</p>
        <p style="margin:0 0 20px;font-size:15px;line-height:1.5;color:#44352a;"><b>How to cancel.</b> You can cancel anytime — open the app and go to <b>&#8942; Menu &rarr; Account &rarr; Manage billing</b>. If you cancel, you'll keep access through the end of your paid year and won't be charged again. Fees aren't prorated or refunded except where the law requires.</p>
        <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 8px;"><tr><td align="center" style="border-radius:8px;background:#b7872f;"><a href="https://huffmanscigarlog.com" style="display:inline-block;padding:13px 30px;font-size:16px;font-weight:700;color:#2b1a10;text-decoration:none;border-radius:8px;background:linear-gradient(180deg,#f0d089,#b7872f);">Open Cigar Log</a></td></tr></table>
      </td></tr>
      <tr><td style="padding:16px 28px;border-top:1px solid #eee3d3;background:#faf6ef;"><p style="margin:0;font-size:12px;line-height:1.5;color:#9a8a76;">Huffman's Cigar Log<br><a href="https://huffmanscigarlog.com" style="color:#9a8a76;">huffmanscigarlog.com</a></p></td></tr>
    </table>
  </td></tr>
</table>`;
}

function json(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}
