// ============================================================
// Cigar Log — "create-portal" (Supabase Edge Function)
//
// Opens the Stripe Billing Portal for the signed-in user so they can
// CANCEL their yearly renewal, update their card, or view past receipts
// on Stripe's own secure page. Returns { url } for the app to open.
//
// Uses your SECRET Stripe key (stored as a Supabase secret), never
// exposed in the app. Reuses the STRIPE_SECRET_KEY from create-checkout.
//
// One-time setup:
//   1. In Stripe Dashboard → Settings → Billing → Customer portal,
//      click "Activate" (and allow "Cancel subscriptions"). Required,
//      or this call returns an error.
//   2. Deploy this function (named exactly: create-portal).
// ============================================================

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SITE_FALLBACK = "https://kphuff88.github.io/cigar-journal/";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  try {
    const STRIPE_KEY = Deno.env.get("STRIPE_SECRET_KEY");
    if (!STRIPE_KEY) return json({ error: "Billing isn't set up yet." }, 500);

    const user = await getUser(req);
    if (!user) return json({ error: "You need to be signed in." }, 401);

    const body = await req.json().catch(() => ({}));
    const base = sanitizeBase(body && body.returnTo);
    const h = { "Authorization": "Bearer " + STRIPE_KEY };

    // Find this user's Stripe customer by email (newest first).
    const cr = await fetch(
      "https://api.stripe.com/v1/customers?limit=10&email=" + encodeURIComponent(user.email),
      { headers: h },
    );
    const cust = await cr.json();
    if (!cr.ok) return json({ error: "Stripe lookup failed." }, 502);

    const customer = (cust.data || [])[0];
    if (!customer) {
      return json({ error: "No billing account found yet. You can manage billing here once you've subscribed." }, 404);
    }

    const form = new URLSearchParams();
    form.set("customer", customer.id);
    form.set("return_url", base);

    const pr = await fetch("https://api.stripe.com/v1/billing_portal/sessions", {
      method: "POST",
      headers: { ...h, "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    const data = await pr.json();
    if (!pr.ok) {
      const msg = (data.error && data.error.message) || "";
      // Most common cause: the portal hasn't been activated in the Stripe dashboard.
      return json({ error: "Couldn't open the billing page.", detail: msg }, 502);
    }
    return json({ url: data.url });
  } catch (e) {
    return json({ error: "Couldn't open billing.", detail: String(e).slice(0, 200) }, 500);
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

function sanitizeBase(v: unknown): string {
  try {
    if (typeof v !== "string") return SITE_FALLBACK;
    const u = new URL(v);
    if (u.protocol !== "https:" && u.hostname !== "localhost") return SITE_FALLBACK;
    return u.origin + u.pathname;
  } catch {
    return SITE_FALLBACK;
  }
}

function json(obj: unknown, status = 200): Response {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}
