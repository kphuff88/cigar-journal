// ============================================================
// Cigar Log — "welcome-email" (Supabase Edge Function)
//
// The app calls this right after someone creates a new account (and is
// signed in). It emails that user a short, friendly "welcome to Cigar Log"
// note so there's a confirmation in their inbox that the account was made.
//
// Supabase's own "confirm your email" message is turned OFF for this project
// (new users are signed in immediately), so nothing else emails them — this
// fills that gap.
//
// Security: this is called by the signed-in new user, so the app sends their
// login token with the request. We read the token to find WHO is asking and
// email only that account's own address — the caller can't aim the email
// anywhere else. Deploy it like notify-password-change (Verify JWT = ON, the
// default).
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

    const er = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: "Bearer " + RESEND, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: FROM,
        to: user.email,
        subject: "Welcome to Huffman's Cigar Log 🥃",
        html: buildEmail(user.username),
      }),
    });
    if (!er.ok) {
      return json({ error: "Email send failed.", detail: (await er.text().catch(() => "")).slice(0, 160) }, 502);
    }
    return json({ ok: true, sent: true });
  } catch (e) {
    return json({ error: "Couldn't send the welcome email.", detail: String(e).slice(0, 200) }, 500);
  }
});

async function getUser(req: Request): Promise<{ id: string; email: string; username: string } | null> {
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
  const username = (u.user_metadata && u.user_metadata.username) ||
    String(u.email).split("@")[0] || "there";
  return { id: u.id, email: u.email, username };
}

function buildEmail(name: string): string {
  const who = name ? esc(name) : "there";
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
        <h1 style="margin:0 0 14px;font-size:20px;color:#2b1a10;">Welcome aboard, ${who}!</h1>
        <p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#44352a;">Your Huffman's Cigar Log account is all set up. You're ready to start building your personal humidor journal — log the cigars you smoke, rate them, snap photos of the bands, and keep your notes and wishlist in one place that syncs across every device you sign in on.</p>
        <p style="margin:0 0 20px;font-size:15px;line-height:1.5;color:#44352a;">Tap below to add your first cigar. Enjoy the smoke. 🥃</p>
        <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 8px;"><tr><td align="center" style="border-radius:8px;background:#b7872f;"><a href="https://huffmanscigarlog.com" style="display:inline-block;padding:13px 30px;font-size:16px;font-weight:700;color:#2b1a10;text-decoration:none;border-radius:8px;background:linear-gradient(180deg,#f0d089,#b7872f);">Open Cigar Log</a></td></tr></table>
      </td></tr>
      <tr><td style="padding:16px 28px;border-top:1px solid #eee3d3;background:#faf6ef;"><p style="margin:0;font-size:12px;line-height:1.5;color:#9a8a76;">Huffman's Cigar Log<br><a href="https://huffmanscigarlog.com" style="color:#9a8a76;">huffmanscigarlog.com</a></p></td></tr>
    </table>
  </td></tr>
</table>`;
}

function esc(s: string): string {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
}

function json(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}
