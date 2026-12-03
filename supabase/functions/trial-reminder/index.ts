// ============================================================
// Cigar Log — "trial-reminder" (Supabase Edge Function)
//
// Emails people near the end of their 15-day free trial (by default when
// ~2 days are left) to nudge them to subscribe, UNLESS they've already
// subscribed. Runs once a day via pg_cron (see supabase-trial-reminder.sql),
// gated by the x-push-secret header. A small table (trial_reminders) makes
// sure nobody is emailed more than once.
//
// The trial is app-side (15 days from the account's created_at), so this
// reads the user list via the Supabase Admin API and does the date math
// here — then checks Stripe to skip anyone who's already paying.
//
// Deploy with **Verify JWT = OFF** (called by the schedule, not a user).
//
// Secrets used: RESEND_API_KEY, PUSH_SECRET, STRIPE_SECRET_KEY (optional —
// without it, subscribers can't be filtered out) + the built-in
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
//
// Testing: POST {"testEmail":"you@example.com"} to target one account and
// ignore the day window; add {"force":true} to ignore the "already sent"
// table. Clear the trial_reminders table after testing if needed.
// ============================================================

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-push-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const FROM = "Huffman's Cigar Log <noreply@huffmanscigarlog.com>";
const TRIAL_DAYS = 15;          // must match the app's TRIAL_DAYS
const REMIND_AT_DAYS_LEFT = 2;  // email once this many days (or fewer) remain

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  const PUSH_SECRET = Deno.env.get("PUSH_SECRET") || "";
  if (!PUSH_SECRET || req.headers.get("x-push-secret") !== PUSH_SECRET) return json({ error: "Forbidden." }, 403);

  const RESEND = Deno.env.get("RESEND_API_KEY") || "";
  const STRIPE = Deno.env.get("STRIPE_SECRET_KEY") || "";
  const SB = Deno.env.get("SUPABASE_URL") || "";
  const SRV = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!RESEND || !SB || !SRV) return json({ error: "Server not fully configured." }, 500);

  const svc = { apikey: SRV, Authorization: "Bearer " + SRV };
  const stripeH = STRIPE ? { Authorization: "Bearer " + STRIPE } : null;

  const bodyIn = await req.json().catch(() => ({}));
  const testEmail = (bodyIn && typeof bodyIn.testEmail === "string") ? bodyIn.testEmail.toLowerCase() : "";
  const force = !!(bodyIn && bodyIn.force);

  const now = Date.now();

  // 1) Pull the user list from the Admin API (paginate).
  const users: Array<{ id: string; email: string; created_at: string }> = [];
  try {
    for (let page = 1; page <= 20; page++) {
      const ur = await fetch(`${SB}/auth/v1/admin/users?page=${page}&per_page=200`, { headers: svc });
      if (!ur.ok) break;
      const data = await ur.json().catch(() => ({}));
      const batch = Array.isArray(data) ? data : (data.users || []);
      for (const u of batch) {
        if (u && u.id && u.email) users.push({ id: u.id, email: u.email, created_at: u.created_at });
      }
      if (batch.length < 200) break;
    }
  } catch (e) {
    return json({ error: "Couldn't list users.", detail: String(e).slice(0, 160) }, 502);
  }

  let sent = 0, skipped = 0, considered = 0;
  const errors: string[] = [];

  for (const u of users) {
    try {
      if (testEmail && u.email.toLowerCase() !== testEmail) continue;

      const created = Date.parse(u.created_at);
      if (!Number.isFinite(created)) { skipped++; continue; }
      const daysUsed = (now - created) / 86400000;
      const daysLeft = Math.ceil(TRIAL_DAYS - daysUsed);

      // In the reminder window? (Skipped when targeting a single test email.)
      if (!testEmail) {
        if (daysLeft > REMIND_AT_DAYS_LEFT || daysLeft < 0) { skipped++; continue; }
      }
      considered++;

      // Already reminded? (dedupe by user_id)
      if (!force) {
        const chk = await fetch(
          `${SB}/rest/v1/trial_reminders?user_id=eq.${encodeURIComponent(u.id)}&select=user_id`,
          { headers: svc },
        );
        const rows = await chk.json().catch(() => []);
        if (Array.isArray(rows) && rows.length) { skipped++; continue; }
      }

      // Already subscribed? Then don't nag them. (Needs the Stripe key.)
      if (stripeH) {
        const cr = await fetch(
          "https://api.stripe.com/v1/customers?limit=10&email=" + encodeURIComponent(u.email),
          { headers: stripeH },
        );
        const cust = await cr.json().catch(() => ({}));
        let active = false;
        for (const c of (cust && cust.data ? cust.data : [])) {
          const sr = await fetch(
            "https://api.stripe.com/v1/subscriptions?limit=3&status=active&customer=" + c.id,
            { headers: stripeH },
          );
          const subs = await sr.json().catch(() => ({}));
          if (subs && subs.data && subs.data.length) { active = true; break; }
        }
        if (active) { skipped++; continue; }
      }

      const daysLabel = daysLeft <= 0 ? "today" : (daysLeft === 1 ? "tomorrow" : `in ${daysLeft} days`);
      const er = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: "Bearer " + RESEND, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: FROM,
          to: u.email,
          subject: `Your Cigar Log free trial ends ${daysLabel}`,
          html: buildEmail(daysLabel),
        }),
      });
      if (!er.ok) { errors.push(("resend " + er.status + " " + (await er.text().catch(() => ""))).slice(0, 140)); continue; }

      await fetch(`${SB}/rest/v1/trial_reminders`, {
        method: "POST",
        headers: { ...svc, "Content-Type": "application/json", Prefer: "return=minimal,resolution=merge-duplicates" },
        body: JSON.stringify({ user_id: u.id, email: u.email }),
      });
      sent++;
    } catch (e) {
      errors.push(String((e as Error)?.message || e).slice(0, 140));
    }
  }

  return json({ ok: true, users: users.length, considered, sent, skipped, errors });
});

function buildEmail(daysLabel: string): string {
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
        <h1 style="margin:0 0 14px;font-size:20px;color:#2b1a10;">Your free trial ends ${daysLabel}</h1>
        <p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#44352a;">Hope you've been enjoying keeping track of your cigars! Your free trial of Huffman's Cigar Log ends <b>${daysLabel}</b>.</p>
        <p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#44352a;">To keep your collection, photos, ratings and notes — and keep logging — subscribe for just <b>$4.99 a year</b>. Open the app and tap <b>Subscribe</b> when the trial ends.</p>
        <p style="margin:0 0 20px;font-size:15px;line-height:1.5;color:#44352a;">Your cigars stay saved, so you can pick up right where you left off.</p>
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
