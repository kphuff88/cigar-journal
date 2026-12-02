// ============================================================
// Cigar Log — "Scan band" secure middleman (Supabase Edge Function)
//
// What it does: the app sends a band photo here; this function calls
// Google Gemini with your SECRET key and returns the cigar's brand/name.
// The key lives only here (as a Supabase secret), never in the public app.
//
// One-time setup (see SCAN_SETUP.md):
//   1. Create a free Google AI key.
//   2. Deploy this function in Supabase (named exactly: scan-band).
//   3. Add the key as a secret named GEMINI_API_KEY.
//   4. Run supabase-lockdown.sql once (creates the scan_usage table).
//
// Abuse protection: the caller must be a signed-in user (we check their
// login token), and each user is capped at DAILY_SCAN_CAP scans per day
// so nobody can run up the Gemini bill.
// ============================================================

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// Google's current free-tier model that can read images.
const MODEL = "gemini-3.5-flash-lite";

// Most scans one real person could do in a day. Generous for cataloguing a
// humidor; low enough to stop a script. Change here if you ever need more.
const DAILY_SCAN_CAP = 100;

const PROMPT = `You are identifying a cigar from a photo of its band (paper label).
Step 1 — read the band to identify the brand and the line/blend name.
Step 2 — using what is printed PLUS your knowledge of that specific cigar line, give its typical specifications.

Return ONLY a JSON object with these string fields:
{"brand":"","name":"","shape":"","size":"","length":"","origin":"","wrapper":"","binder":"","filler":"","strength":""}
- brand: the cigar maker or brand (e.g. "Padrón", "Arturo Fuente", "Mark Twain").
- name: the specific line or blend name (e.g. "1964 Anniversary", "Hemingway", "Riverboat").
- shape: shape/vitola name if known (e.g. "Toro", "Robusto", "Churchill"), else "".
- size: ring gauge number only if known (e.g. "50"), else "".
- length: length in inches only if known (e.g. "6"), else "".
- origin: country of origin (e.g. "Nicaragua", "Dominican Republic").
- wrapper: wrapper leaf or shade (e.g. "Maduro", "Connecticut", "Habano").
- binder: binder leaf origin/type.
- filler: filler leaf origin(s), comma-separated.
- strength: exactly one of "Very mild","Mild","Mild-Medium","Medium","Medium-Full","Full","Very full".

Rules:
- If you clearly recognize the cigar, fill the specs from your knowledge even when they are not printed on the band.
- If you cannot identify the cigar at all, return empty strings for every field. Do NOT invent specs for a cigar you do not recognize.
Output the JSON object only, with no extra words.`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  try {
    const KEY = Deno.env.get("GEMINI_API_KEY");
    if (!KEY) return json({ error: "Server not set up yet: missing GEMINI_API_KEY secret." }, 500);

    // Must be a signed-in user — no anonymous scanning.
    const user = await getUser(req);
    if (!user) return json({ error: "You need to be signed in to scan a band." }, 401);

    // Per-user daily cap, so nobody can run up the AI bill.
    const SB = Deno.env.get("SUPABASE_URL") || "";
    const SRV = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    const svc = { apikey: SRV, Authorization: "Bearer " + SRV };
    const today = new Date().toISOString().slice(0, 10);
    let used = 0;
    if (SB && SRV) {
      try {
        const ur = await fetch(
          `${SB}/rest/v1/scan_usage?user_id=eq.${user.id}&day=eq.${today}&select=count`,
          { headers: svc },
        );
        const rows = await ur.json().catch(() => []);
        used = (Array.isArray(rows) && rows[0] && Number(rows[0].count)) || 0;
      } catch (_) { /* if the check fails, don't block a real user */ }
      if (used >= DAILY_SCAN_CAP) {
        return json({ error: "You've reached today's scan limit. Please try again tomorrow." }, 429);
      }
    }

    const { image, mimeType } = await req.json().catch(() => ({}));
    if (!image || typeof image !== "string") return json({ error: "No image was sent." }, 400);

    const body = {
      contents: [{
        parts: [
          { inline_data: { mime_type: mimeType || "image/jpeg", data: image } },
          { text: PROMPT },
        ],
      }],
      generationConfig: { temperature: 0, maxOutputTokens: 256, responseMimeType: "application/json" },
    };

    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": KEY },
        body: JSON.stringify(body),
      },
    );

    if (!r.ok) {
      const detail = (await r.text().catch(() => "")).slice(0, 300);
      return json({ error: "The AI service returned an error.", detail }, 502);
    }

    const data = await r.json();
    const text = (data?.candidates?.[0]?.content?.parts || [])
      .map((p: { text?: string }) => p?.text || "").join("").trim();

    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(text);
    } catch {
      const m = text.match(/\{[\s\S]*\}/);
      if (m) { try { parsed = JSON.parse(m[0]); } catch { /* leave empty */ } }
    }

    // Count this successful scan against the user's daily cap.
    if (SB && SRV) {
      try {
        await fetch(`${SB}/rest/v1/scan_usage`, {
          method: "POST",
          headers: { ...svc, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
          body: JSON.stringify({ user_id: user.id, day: today, count: used + 1 }),
        });
      } catch (_) { /* best effort */ }
    }

    return json({
      brand: str(parsed.brand),
      name: str(parsed.name),
      shape: str(parsed.shape),
      size: str(parsed.size),
      length: str(parsed.length),
      origin: str(parsed.origin),
      wrapper: str(parsed.wrapper),
      binder: str(parsed.binder),
      filler: str(parsed.filler),
      strength: str(parsed.strength),
    });
  } catch (e) {
    return json({ error: "Something went wrong reading the band.", detail: String(e).slice(0, 300) }, 500);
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
  if (!u || !u.id) return null;
  return { id: u.id, email: u.email || "" };
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function json(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}
