import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método não permitido." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ error: "Configuração interna do servidor incompleta." }, 500);
  }

  const authorization = req.headers.get("Authorization") || "";
  const accessToken = authorization.replace(/^Bearer\s+/i, "").trim();
  if (!accessToken) return json({ error: "Sessão não autenticada." }, 401);

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: authData, error: authError } = await admin.auth.getUser(accessToken);
  if (authError || !authData.user) return json({ error: "Sessão inválida ou expirada." }, 401);
  if (authData.user.app_metadata?.role !== "admin") {
    return json({ error: "Acesso reservado ao administrador." }, 403);
  }

  let body: { action?: string; token?: string; checkout_id?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Pedido inválido." }, 400);
  }


  if (body.action === "meta_token_status" || body.action === "save_meta_token") {
    const checkoutId = typeof body.checkout_id === "string" ? body.checkout_id.trim() : "";
    if (!/^[0-9a-f-]{36}$/i.test(checkoutId)) return json({ error: "Checkout inválido." }, 400);
    const { data: checkout, error: checkoutError } = await admin
      .from("checkouts").select("id").eq("id", checkoutId).maybeSingle();
    if (checkoutError || !checkout) return json({ error: "Checkout não encontrado." }, 404);

    const secretKey = "meta_capi_token_" + checkoutId;
    if (body.action === "meta_token_status") {
      const { data, error } = await admin.from("integration_secrets")
        .select("secret_key").eq("secret_key", secretKey).maybeSingle();
      if (error) return json({ error: "Não foi possível consultar o token da Meta." }, 500);
      return json({ configured: Boolean(data) });
    }

    const token = typeof body.token === "string" ? body.token.trim() : "";
    if (token.length < 10 || token.length > 4000) {
      return json({ error: "O token da Meta parece inválido. Verifica e tenta novamente." }, 400);
    }
    const { error } = await admin.from("integration_secrets").upsert({
      secret_key: secretKey,
      secret_value: token,
      updated_at: new Date().toISOString(),
    }, { onConflict: "secret_key" });
    if (error) return json({ error: "Não foi possível guardar o token da Meta no servidor." }, 500);
    return json({ success: true, configured: true });
  }

  if (body.action === "utmify_status") {
    const { data, error } = await admin
      .from("integration_secrets")
      .select("secret_key")
      .eq("secret_key", "utmify_api_token")
      .maybeSingle();

    if (error) return json({ error: "Não foi possível consultar o estado da integração." }, 500);
    return json({ connected: Boolean(data) });
  }

  if (body.action === "save_utmify_token") {
    const token = typeof body.token === "string" ? body.token.trim() : "";
    if (token.length < 10 || token.length > 2000) {
      return json({ error: "A credencial parece inválida. Verifica o token e tenta novamente." }, 400);
    }

    const { error } = await admin.from("integration_secrets").upsert({
      secret_key: "utmify_api_token",
      secret_value: token,
      updated_at: new Date().toISOString(),
    }, { onConflict: "secret_key" });

    if (error) return json({ error: "Não foi possível guardar a credencial no servidor." }, 500);
    return json({ success: true, connected: true });
  }

  return json({ error: "Acção não reconhecida." }, 400);
});
