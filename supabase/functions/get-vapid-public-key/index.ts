import "jsr:@supabase/functions-js/edge-runtime.d.ts";

function getCorsHeaders(req: Request) {
  const origin = req.headers.get("Origin") ?? "";
  const isAllowedOrigin =
    origin === "https://ride-sync-7lik.vercel.app" ||
    /^https:\/\/ride-sync-[a-z0-9-]+\.vercel\.app$/i.test(origin) ||
    origin === "http://localhost:5173" ||
    origin === "http://127.0.0.1:5173";
  return {
    "Access-Control-Allow-Origin": isAllowedOrigin ? origin : "https://ride-sync-7lik.vercel.app",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Vary": "Origin",
  };
}

Deno.serve((req: Request) => {
  const cors = getCorsHeaders(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "GET" && req.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405, headers: cors });
  }

  const publicKey = Deno.env.get("VAPID_PUBLIC_KEY");
  if (!publicKey) {
    return Response.json({ error: "Push notifications are not configured" }, { status: 503, headers: cors });
  }

  return Response.json({ publicKey }, { headers: cors });
});
