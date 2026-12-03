// ============================================================
// Cigar Log — "notify-password-change" (Supabase Edge Function)
//
// The app calls this right after a signed-in user changes their password
// from Menu -> Account -> Change password. It emails that user a short
// "your password was changed" security notice, so if someone else ever
// changes it, the real owner is tipped off.
//
// Supabase does NOT send anything on an in-app password change (only the
// "forgot password" reset link goes by email), so this fills that gap.
//
// Security: this is called by a signed-in user, so the app sends their
// login token with the request. We read the token to find WHO is asking
// and email only that account's own address — the caller can't aim the
// email anywhere else. Deploy it like create-checkout (Verify JWT = ON,
// the default).
//
// Secrets used: RESEND_API_KEY
// (+ the built-in SUPABASE_URL and SUPABASE_ANON_KEY)
// ============================================================

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const FROM = "Huffman's Cigar Log <noreply@huffmanscigarlog.com>";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  try {
    const RESEND = Deno.env.get("RESEND_API_KEY");
    if (!RESEND) return json({ error: "Email isn't set up yet." }, 500);

    const user = await getUser(req);
    if (!user) return json({ error: "You need to be signed in." }, 401);

    const when = new Date().toLocaleString("en-US", {
      dateStyle: "long",
      timeStyle: "short",
      timeZone: "America/New_York",
    });

    const er = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: "Bearer " + RESEND, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: FROM,
        to: user.email,
        subject: "Your Cigar Log password was changed",
        html: buildEmail(when),
      }),
    });
    if (!er.ok) {
      return json({ error: "Email send failed.", detail: (await er.text().catch(() => "")).slice(0, 160) }, 502);
    }
    return json({ ok: true, sent: true });
  } catch (e) {
    return json({ error: "Couldn't send the notice.", detail: String(e).slice(0, 200) }, 500);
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

function buildEmail(when: string): string {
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
        <h1 style="margin:0 0 14px;font-size:20px;color:#2b1a10;">Your password was changed</h1>
        <p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#44352a;">The password on your Huffman's Cigar Log account was just changed on <b>${when} (ET)</b>.</p>
        <p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#44352a;">If this was you, you're all set — no action needed.</p>
        <p style="margin:0 0 20px;font-size:15px;line-height:1.5;color:#44352a;"><b>If this wasn't you</b>, use <b>&#8220;Forgot your password?&#8221;</b> on the sign-in screen right away to reset it and lock your account back down.</p>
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
