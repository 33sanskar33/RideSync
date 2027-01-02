import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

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
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

function json(corsHeaders: Record<string, string>, body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json(corsHeaders, { error: "Method not allowed" }, 405);

  try {
    const authorization = req.headers.get("Authorization");
    if (!authorization) return json(corsHeaders, { error: "Authentication required" }, 401);

    const body = await req.json();
    if (body?.confirmation !== "DELETE") {
      return json(corsHeaders, { error: "Explicit DELETE confirmation is required" }, 400);
    }

    const password = typeof body?.password === "string" ? body.password : "";
    if (!password) {
      return json(corsHeaders, { error: "Current password is required to delete your account" }, 400);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const publishableKeys = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS");
    const secretKeys = Deno.env.get("SUPABASE_SECRET_KEYS");
    if (!supabaseUrl || !publishableKeys || !secretKeys) {
      throw new Error("Supabase function credentials are not configured");
    }

    const publishableKey = JSON.parse(publishableKeys).default;
    const secretKey = JSON.parse(secretKeys).default;
    if (!publishableKey || !secretKey) throw new Error("Supabase API keys are unavailable");

    const userClient = createClient(supabaseUrl, publishableKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: { user }, error: userError } = await userClient.auth.getUser();
    if (userError || !user) {
      return json(corsHeaders, { error: "Your session is invalid. Sign in again and retry." }, 401);
    }

    if (!user.email) {
      return json(corsHeaders, { error: "Account email is unavailable for password verification." }, 400);
    }

    const reauthClient = createClient(supabaseUrl, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: reauthData, error: reauthError } = await reauthClient.auth.signInWithPassword({
      email: user.email,
      password,
    });
    if (reauthError || reauthData.user?.id !== user.id) {
      return json(corsHeaders, { error: "Incorrect password. Please enter your current password to delete your account." }, 403);
    }

    const admin = createClient(supabaseUrl, secretKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Preserve rooms created by this user, but close them and remove the creator identity.
    const { error: roomsError } = await admin
      .from("ride_rooms")
      .update({
        created_by: null,
        status: "ended",
        ended_at: new Date().toISOString(),
        active_since: null,
        paused_at: null,
      })
      .eq("created_by", user.id);
    if (roomsError) throw roomsError;

    // Clear references from other riders' SOS alerts before deleting this account.
    const { error: acknowledgedError } = await admin
      .from("ride_sos_alerts")
      .update({ acknowledged_by: null })
      .eq("acknowledged_by", user.id);
    if (acknowledgedError) throw acknowledgedError;

    const { error: resolvedError } = await admin
      .from("ride_sos_alerts")
      .update({ resolved_by: null })
      .eq("resolved_by", user.id);
    if (resolvedError) throw resolvedError;

    // Auth deletion cascades this user's memberships, GPS rows, chat/SOS records and subscriptions.
    const { error: deleteError } = await admin.auth.admin.deleteUser(user.id);
    if (deleteError) throw deleteError;

    return json(corsHeaders, { success: true });
  } catch (error) {
    console.error("delete-account failed:", error);
    return json(corsHeaders, { error: error instanceof Error ? error.message : "Account deletion failed" }, 500);
  }
});
