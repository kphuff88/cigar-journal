// ============================================================
// Cigar Log — "delete-account" (Supabase Edge Function)
//
// Lets a signed-in user permanently delete their OWN account and data:
//   - cancels any active Stripe subscription (so they stop being billed)
//   - their band photos in the "photos" storage bucket (under {uid}/)
//   - their rows in cigars, wishlist, comps, feedback (contact messages)
//   - their auth user (this closes the account)
// Shared data (the shop directory, the cigar reference DB) is left alone.
// NOTE: feedback is deleted explicitly here BEFORE the auth user, so the
// deletion can't be blocked by the feedback.user_id not-null/set-null setup.
// Afterward it emails a "your account was deleted" confirmation.
//
// Uses the SERVICE ROLE key (a Supabase secret) to do the deletions, so
// it can remove the auth user. The user proves who they are with their
// own login token in the Authorization header.
//
// One-time setup: deploy this function (named exactly: delete-account).
// Secrets used: STRIPE_SECRET_KEY, RESEND_API_KEY (both optional — if
// missing, that step is skipped) + the built-in SUPABASE_URL,
// SUPABASE_SERVICE_ROLE_KEY and SUPABASE_ANON_KEY.
// ============================================================

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const PHOTO_BUCKET = "photos";
const FROM = "Huffman's Cigar Log <noreply@huffmanscigarlog.com>";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  try {
    const SB = Deno.env.get("SUPABASE_URL") || "";
    const SRV = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    const STRIPE = Deno.env.get("STRIPE_SECRET_KEY") || "";
    const RESEND = Deno.env.get("RESEND_API_KEY") || "";
    if (!SB || !SRV) return json({ error: "Server not configured for account deletion." }, 500);

    const user = await getUser(req);
    if (!user) return json({ error: "You need to be signed in." }, 401);
    const uid = user.id;
    const email = user.email;

    const svc = { apikey: SRV, "Authorization": "Bearer " + SRV };
    const svcJson = { ...svc, "Content-Type": "application/json" };

    // 0) Cancel any active Stripe subscription FIRST, so billing stops even
    //    if a later step hiccups. Best-effort; a missing Stripe key just skips
    //    it. (Immediate cancel — the account is going away; no proration.)
    let canceledSub = false;
    if (STRIPE && email) {
      try {
        const stripeH = { Authorization: "Bearer " + STRIPE };
        const cr = await fetch(
          "https://api.stripe.com/v1/customers?limit=10&email=" + encodeURIComponent(email),
          { headers: stripeH },
        );
        const cust = await cr.json().catch(() => ({}));
        for (const c of (cust && cust.data ? cust.data : [])) {
          const sr = await fetch(
            "https://api.stripe.com/v1/subscriptions?limit=10&status=active&customer=" + c.id,
            { headers: stripeH },
          );
          const subs = await sr.json().catch(() => ({}));
          for (const s of (subs && subs.data ? subs.data : [])) {
            const dr = await fetch("https://api.stripe.com/v1/subscriptions/" + encodeURIComponent(s.id), {
              method: "DELETE",
              headers: stripeH,
            });
            if (dr.ok) canceledSub = true;
          }
        }
      } catch (_) { /* best-effort; never block the deletion */ }
    }

    // 1) Remove the user's band photos (everything under {uid}/ in the bucket).
    try {
      const listRes = await fetch(`${SB}/storage/v1/object/list/${PHOTO_BUCKET}`, {
        method: "POST",
        headers: svcJson,
        body: JSON.stringify({ prefix: uid + "/", limit: 1000 }),
      });
      const files = await listRes.json().catch(() => []);
      const prefixes = (Array.isArray(files) ? files : [])
        .map((f: { name?: string }) => f && f.name ? `${uid}/${f.name}` : "")
        .filter(Boolean);
      if (prefixes.length) {
        await fetch(`${SB}/storage/v1/object/${PHOTO_BUCKET}`, {
          method: "DELETE",
          headers: svcJson,
          body: JSON.stringify({ prefixes }),
        });
      }
    } catch (_) { /* best-effort; continue */ }

    // 2) Delete the user's own rows (service role bypasses RLS). feedback is
    //    included here so it's gone before we delete the auth user — otherwise
    //    its not-null/on-delete-set-null column would abort the deletion.
    for (const table of ["cigars", "wishlist", "comps", "feedback"]) {
      try {
        await fetch(`${SB}/rest/v1/${table}?user_id=eq.${uid}`, {
          method: "DELETE",
          headers: { ...svc, Prefer: "return=minimal" },
        });
      } catch (_) { /* continue */ }
    }

    // 3) Delete the auth user itself (this is what actually closes the account).
    const del = await fetch(`${SB}/auth/v1/admin/users/${uid}`, { method: "DELETE", headers: svc });
    if (!del.ok) {
      const detail = (await del.text().catch(() => "")).slice(0, 200);
      return json({ error: "Couldn't delete the account.", detail }, 502);
    }

    // 4) Confirmation email (best-effort — never fails the deletion).
    if (RESEND && email) {
      try {
        await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: "Bearer " + RESEND, "Content-Type": "application/json" },
          body: JSON.stringify({
            from: FROM,
            to: email,
            subject: "Your Cigar Log account has been deleted",
            html: buildEmail(canceledSub),
          }),
        });
      } catch (_) { /* ignore */ }
    }

    return json({ ok: true, canceledSub });
  } catch (e) {
    return json({ error: "Couldn't delete the account.", detail: String(e).slice(0, 200) }, 500);
  }
});

async function getUser(req: Request): Promise<{ id: string; email: string } | null> {
  const auth = req.headers.get("Authorization") || "";
  const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
  const ANON = Deno.env.get("SUPABASE_ANON_KEY");
  if (!auth || !SUPABASE_URL || !ANON) return null;
  const r = await fetch(SUPABASE_URL + "/auth/v1/user", {
    headers: { Authorization: auth, apikey: ANON },
  });
  if (!r.ok) return null;
  const u = await r.json();
  if (!u || !u.id || !u.email) return null;
  return { id: u.id, email: u.email };
}

function buildEmail(canceledSub: boolean): string {
  const subLine = canceledSub
    ? `<p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#44352a;">Your subscription has been <b>canceled</b> and you won't be charged again.</p>`
    : "";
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
        <h1 style="margin:0 0 14px;font-size:20px;color:#2b1a10;">Your account has been deleted</h1>
        <p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#44352a;">Your Huffman's Cigar Log account and all of its data — your cigars, photos, ratings and notes — have been permanently deleted, as you requested.</p>
        ${subLine}
        <p style="margin:0 0 20px;font-size:15px;line-height:1.5;color:#44352a;">If this wasn't you, or you change your mind, you're always welcome back — just create a new account anytime at huffmanscigarlog.com. Thanks for giving Cigar Log a try. 🥃</p>
      </td></tr>
      <tr><td style="padding:16px 28px;border-top:1px solid #eee3d3;background:#faf6ef;"><p style="margin:0;font-size:12px;line-height:1.5;color:#9a8a76;">Huffman's Cigar Log<br><a href="https://huffmanscigarlog.com" style="color:#9a8a76;">huffmanscigarlog.com</a></p></td></tr>
    </table>
  </td></tr>
</table>`;
}

function json(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}
