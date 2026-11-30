// ============================================================
// Cigar Log — "delete-account" (Supabase Edge Function)
//
// Lets a signed-in user permanently delete their OWN account and data:
//   - their band photos in the "photos" storage bucket (under {uid}/)
//   - their rows in cigars, wishlist, comps
//   - their auth user (messages they sent keep, but get un-linked)
// Shared data (the shop directory, the cigar reference DB) is left alone.
//
// Uses the SERVICE ROLE key (a Supabase secret) to do the deletions, so
// it can remove the auth user. The user proves who they are with their
// own login token in the Authorization header.
//
// One-time setup: deploy this function (named exactly: delete-account).
// It uses the built-in SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
// ============================================================

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const PHOTO_BUCKET = "photos";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  try {
    const SB = Deno.env.get("SUPABASE_URL") || "";
    const SRV = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    if (!SB || !SRV) return json({ error: "Server not configured for account deletion." }, 500);

    const user = await getUser(req);
    if (!user) return json({ error: "You need to be signed in." }, 401);
    const uid = user.id;

    const svc = { apikey: SRV, "Authorization": "Bearer " + SRV };
    const svcJson = { ...svc, "Content-Type": "application/json" };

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

    // 2) Delete the user's own rows (service role bypasses RLS).
    for (const table of ["cigars", "wishlist", "comps"]) {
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

    return json({ ok: true });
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

function json(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}
