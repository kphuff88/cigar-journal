// ============================================================
// Cigar Log — "renewal-reminder" (Supabase Edge Function)
//
// Emails subscribers ~a month before their yearly renewal, so they get
// advance notice of the auto-renewal (required for annual subscriptions
// by California's auto-renewal law, and just good manners everywhere).
//
// Runs once a day, triggered by pg_cron (see supabase-renewal-reminder.sql),
// gated by a shared secret header so only your own schedule can call it.
// A small table (renewal_reminders) stops anyone being emailed twice for
// the same renewal.
//
// Deploy with **Verify JWT = OFF** (it's called by the schedule, not a user),
// security comes from the x-push-secret header.
//
// Secrets used: STRIPE_SECRET_KEY, RESEND_API_KEY, PUSH_SECRET
// (+ the built-in SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY)
// ============================================================

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-push-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const FROM = "Huffman's Cigar Log <noreply@huffmanscigarlog.com>";
const WINDOW_DAYS = 31; // remind once a sub is within this many days of renewing

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  const PUSH_SECRET = Deno.env.get("PUSH_SECRET") || "";
  if (!PUSH_SECRET || req.headers.get("x-push-secret") !== PUSH_SECRET) return json({ error: "Forbidden." }, 403);

  const STRIPE = Deno.env.get("STRIPE_SECRET_KEY") || "";
  const RESEND = Deno.env.get("RESEND_API_KEY") || "";
  const SB = Deno.env.get("SUPABASE_URL") || "";
  const SRV = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!STRIPE || !RESEND || !SB || !SRV) return json({ error: "Server not fully configured." }, 500);

  const stripeH = { Authorization: "Bearer " + STRIPE };
  const svc = { apikey: SRV, Authorization: "Bearer " + SRV };

  // Normally looks WINDOW_DAYS ahead. A POST body of {"days": N} widens it
  // (handy for testing, so you can catch a subscription that renews later).
  const bodyIn = await req.json().catch(() => ({}));
  const windowDays = Math.min(Math.max(Number(bodyIn && bodyIn.days) || WINDOW_DAYS, 1), 500);
  const now = Math.floor(Date.now() / 1000);
  const lte = now + windowDays * 86400;

  // Active subscriptions renewing within the window (customer expanded for the email).
  const url = `https://api.stripe.com/v1/subscriptions?status=active&limit=100` +
    `&current_period_end[gte]=${now}&current_period_end[lte]=${lte}&expand[]=data.customer`;
  const r = await fetch(url, { headers: stripeH });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) return json({ error: "Stripe lookup failed.", detail: JSON.stringify(data).slice(0, 200) }, 502);

  const subs = Array.isArray(data.data) ? data.data : [];
  let sent = 0, skipped = 0;
  const errors: string[] = [];

  for (const s of subs) {
    try {
      const periodEnd = s.current_period_end;
      const email = s.customer && typeof s.customer === "object" ? s.customer.email : null;
      if (!email) { skipped++; continue; }

      // Already reminded for this exact renewal? Skip.
      const chk = await fetch(
        `${SB}/rest/v1/renewal_reminders?subscription_id=eq.${encodeURIComponent(s.id)}&period_end=eq.${periodEnd}&select=subscription_id`,
        { headers: svc },
      );
      const rows = await chk.json().catch(() => []);
      if (Array.isArray(rows) && rows.length) { skipped++; continue; }

      let cents = 499;
      try { cents = s.items.data[0].price.unit_amount || 499; } catch (_) { /* default */ }
      const amount = "$" + (cents / 100).toFixed(2);
      const dateStr = new Date(periodEnd * 1000).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });

      const er = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: "Bearer " + RESEND, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: FROM,
          to: email,
          subject: "Your Huffman's Cigar Log renews soon",
          html: buildEmail(amount, dateStr),
        }),
      });
      if (!er.ok) { errors.push(("resend " + er.status + " " + (await er.text().catch(() => ""))).slice(0, 140)); continue; }

      await fetch(`${SB}/rest/v1/renewal_reminders`, {
        method: "POST",
        headers: { ...svc, "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify({ subscription_id: s.id, period_end: periodEnd }),
      });
      sent++;
    } catch (e) {
      errors.push(String((e as Error)?.message || e).slice(0, 140));
    }
  }

  return json({ ok: true, found: subs.length, sent, skipped, errors });
});

function buildEmail(amount: string, dateStr: string): string {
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
        <h1 style="margin:0 0 14px;font-size:20px;color:#2b1a10;">Your subscription renews soon</h1>
        <p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#44352a;">Thanks for being a Huffman's Cigar Log subscriber! Just a friendly heads-up: your subscription will <b>renew automatically on ${dateStr}</b> for <b>${amount} a year</b> (plus any applicable sales tax).</p>
        <p style="margin:0 0 20px;font-size:15px;line-height:1.5;color:#44352a;">No action needed if you'd like to keep logging your cigars. If you'd rather not renew, you can cancel anytime &mdash; just open the app and go to <b>&#8942; Menu &rarr; Account &rarr; Manage billing</b>. You'll keep access through the end of your current year.</p>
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
