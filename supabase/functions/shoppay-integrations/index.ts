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

const sha256 = async (value: string) => {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
};

async function sendMetaPurchase(admin: ReturnType<typeof createClient>, sale: Record<string, any>) {
  const { data: checkout, error: checkoutError } = await admin
    .from("checkouts")
    .select("id, name, slug, meta_pixel_id")
    .eq("id", sale.checkout_id)
    .maybeSingle();
  if (checkoutError) throw new Error("Não foi possível consultar o Pixel do checkout: " + checkoutError.message);
  if (!checkout?.meta_pixel_id) return { sent: false, skipped: true, reason: "Pixel ID não configurado neste checkout." };

  const secretKey = "meta_capi_token_" + sale.checkout_id;
  const { data: tokenRow, error: tokenError } = await admin
    .from("integration_secrets").select("secret_value").eq("secret_key", secretKey).maybeSingle();
  if (tokenError) throw new Error("Não foi possível consultar o token da Meta: " + tokenError.message);
  if (!tokenRow?.secret_value) return { sent: false, skipped: true, reason: "Token da API de Conversões não configurado neste checkout." };

  const phoneDigits = String(sale.customer_phone || "").replace(/\D/g, "");
  const normalizedPhone = phoneDigits.length === 9 ? "244" + phoneDigits : phoneDigits;
  const userData: Record<string, unknown> = {};
  if (normalizedPhone.length >= 8) userData.ph = [await sha256(normalizedPhone)];
  if (sale.fbp) userData.fbp = sale.fbp;
  if (sale.fbc) userData.fbc = sale.fbc;

  const tracking = sale.utm_data && typeof sale.utm_data === "object" ? sale.utm_data : {};
  const suppliedUrl = typeof tracking.event_source_url === "string" ? tracking.event_source_url : "";
  const eventSourceUrl = /^https:\/\//i.test(suppliedUrl)
    ? suppliedUrl
    : "https://shoppay-xd.onrender.com/" + encodeURIComponent(checkout.slug || "");
  if (typeof tracking.client_user_agent === "string" && tracking.client_user_agent) {
    userData.client_user_agent = tracking.client_user_agent;
  }

  const eventTime = Math.floor(Date.now() / 1000);
  const event = {
    event_name: "Purchase",
    event_time: eventTime,
    event_id: sale.id,
    action_source: "website",
    event_source_url: eventSourceUrl,
    user_data: userData,
    custom_data: {
      currency: "AOA",
      value: Number(sale.amount_kz),
      order_id: sale.id,
      content_name: checkout.name || "Produto SHOPPAY",
      content_ids: [checkout.id],
      content_type: "product",
    },
  };

  const response = await fetch(
    "https://graph.facebook.com/v25.0/" + encodeURIComponent(checkout.meta_pixel_id) +
      "/events?access_token=" + encodeURIComponent(tokenRow.secret_value),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data: [event] }),
      signal: AbortSignal.timeout(20000),
    },
  );
  const responseText = await response.text();
  let result: Record<string, any> = {};
  try { result = responseText ? JSON.parse(responseText) : {}; } catch {}
  if (!response.ok || result.error) {
    throw new Error(result.error?.message || responseText.slice(0, 1000) || "A Meta recusou o evento Purchase.");
  }
  await admin.from("sales").update({
    meta_capi_status: "sent",
    meta_capi_sent_at: new Date().toISOString(),
    meta_capi_last_error: null,
  }).eq("id", sale.id);
  return { sent: true, events_received: result.events_received ?? null };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método não permitido." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const secretKeysRaw = Deno.env.get("SUPABASE_SECRET_KEYS");
  let serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

  // Supabase new API keys are exposed as a JSON object; "default" is the
  // default secret key and replaces the deprecated service_role key.
  if (secretKeysRaw) {
    try {
      const secretKeys = JSON.parse(secretKeysRaw) as Record<string, string>;
      serviceRoleKey = secretKeys["default"] || serviceRoleKey;
    } catch {
      return json({ error: "Não foi possível ler as chaves secretas do Supabase." }, 500);
    }
  }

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

  let body: { action?: string; token?: string; checkout_id?: string; sale_id?: string };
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
    if (checkoutError) {
      console.error("Meta checkout lookup failed:", { message: checkoutError.message, code: checkoutError.code, details: checkoutError.details, hint: checkoutError.hint });
      return json({ error: "Falha ao consultar o checkout no servidor.", detail: checkoutError.message, code: checkoutError.code || null }, 500);
    }
    if (!checkout) return json({ error: "Checkout não encontrado. Actualiza a lista de checkouts e tenta novamente." }, 404);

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
    if (error) { console.error("Meta token storage failed:", { message: error.message, code: error.code, details: error.details, hint: error.hint }); return json({ success: false, error: "Não foi possível guardar o token da Meta no servidor.", detail: error.message, code: error.code || null, hint: error.hint || null }, 500); }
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


  if (body.action === "confirm_sale" || body.action === "retry_utmify" || body.action === "retry_meta_capi") {
    const saleId = typeof body.sale_id === "string" ? body.sale_id.trim() : "";
    if (!/^[0-9a-f-]{36}$/i.test(saleId)) return json({ error: "Venda inválida." }, 400);

    const { data: sale, error: saleError } = await admin
      .from("sales")
      .select("id, customer_name, customer_phone, amount_kz, payment_method, status, utm_data, created_at, checkout_id, utmify_status, fbp, fbc, meta_capi_status")
      .eq("id", saleId)
      .maybeSingle();

    if (saleError) {
      console.error("UTMify sale query failed:", saleError.message, saleId);
      return json({ error: "Falha ao consultar a venda.", detail: saleError.message }, 500);
    }
    if (!sale) {
      console.error("UTMify sale not found:", saleId);
      return json({ error: "Venda não encontrada na base de dados.", detail: "O identificador recebido não corresponde a uma venda." }, 404);
    }
    if (body.action === "confirm_sale" && sale.status === "pending") {
      const { data: updatedSale, error: updateError } = await admin
        .from("sales")
        .update({
          status: "paid",
          reviewed_by: authData.user.id,
          reviewed_at: new Date().toISOString(),
          utmify_status: "not_sent",
          utmify_last_error: null,
        })
        .eq("id", saleId)
        .eq("status", "pending")
        .select("id, status, utmify_status")
        .maybeSingle();

      if (updateError) {
        console.error("Sale confirmation update failed:", updateError.message, saleId);
        return json({ error: "Não foi possível actualizar a venda.", detail: updateError.message }, 500);
      }

      if (updatedSale) {
        sale.status = "paid";
        sale.utmify_status = updatedSale.utmify_status;
      } else {
        const { data: latestSale, error: latestError } = await admin
          .from("sales")
          .select("status, utmify_status")
          .eq("id", saleId)
          .maybeSingle();
        if (latestError || !latestSale) {
          return json({ error: "Não foi possível confirmar o estado actualizado da venda.", detail: latestError?.message || null }, 500);
        }
        sale.status = latestSale.status;
        sale.utmify_status = latestSale.utmify_status;
      }
    }

    if (sale.status === "rejected") return json({ error: "Uma venda rejeitada não pode ser confirmada." }, 409);
    if (sale.status !== "paid") return json({ error: "A venda precisa estar confirmada como paga antes do envio." }, 409);

    let metaResult: Record<string, unknown> = { sent: false, skipped: true, reason: "Evento ainda não processado." };
    if (sale.meta_capi_status !== "sent") {
      try {
        metaResult = await sendMetaPurchase(admin, sale);
        if (metaResult.skipped) {
          await admin.from("sales").update({
            meta_capi_status: "not_configured",
            meta_capi_last_error: String(metaResult.reason || ""),
          }).eq("id", saleId);
        }
      } catch (metaError) {
        const detail = metaError instanceof Error ? metaError.message : "Falha ao enviar Purchase à Meta.";
        await admin.from("sales").update({
          meta_capi_status: "failed",
          meta_capi_last_error: detail.slice(0, 1200),
        }).eq("id", saleId);
        metaResult = { sent: false, error: detail };
      }
    } else {
      metaResult = { sent: true, already_sent: true };
    }

    if (body.action === "retry_meta_capi") {
      if (metaResult.sent) return json({ success: true, meta: metaResult });
      return json({ success: false, meta: metaResult, error: String(metaResult.error || metaResult.reason || "Não foi possível enviar Purchase à Meta.") }, 502);
    }
    if (sale.utmify_status === "sent") {
      return json({ success: true, already_sent: true, meta: metaResult, message: "UTMify já recebeu a venda." });
    }

    const { data: tokenRow, error: tokenError } = await admin
      .from("integration_secrets")
      .select("secret_value")
      .eq("secret_key", "utmify_api_token")
      .maybeSingle();
    if (tokenError) return json({ error: "Não foi possível consultar a credencial UTMify." }, 500);
    if (!tokenRow?.secret_value) return json({ error: "Configura primeiro a credencial da UTMify na SHOPPAY." }, 400);

    const { data: settings, error: settingsError } = await admin
      .from("utmify_settings")
      .select("usd_to_kz")
      .eq("id", true)
      .maybeSingle();
    if (settingsError) {
      console.error("UTMify exchange-rate lookup failed:", settingsError.message);
      return json({ error: "Não foi possível consultar a taxa USD/Kz.", detail: settingsError.message }, 500);
    }
    const rate = Number(settings?.usd_to_kz || 1200);
    const amountUsdCents = Math.round((Number(sale.amount_kz) / rate) * 100);
    if (!Number.isFinite(amountUsdCents) || amountUsdCents <= 0) {
      return json({ error: "Não foi possível calcular o valor em USD." }, 400);
    }

    const createdAt = new Date(sale.created_at).toISOString().replace("T", " ").slice(0, 19);
    const approvedDate = new Date().toISOString().replace("T", " ").slice(0, 19);
    const tracking = sale.utm_data && typeof sale.utm_data === "object" ? sale.utm_data : {};
    const trackingParameters = {
      src: tracking.src ?? null,
      sck: tracking.sck ?? null,
      utm_source: tracking.utm_source ?? null,
      utm_campaign: tracking.utm_campaign ?? null,
      utm_medium: tracking.utm_medium ?? null,
      utm_content: tracking.utm_content ?? null,
      utm_term: tracking.utm_term ?? null,
    };
    // Load the checkout name separately so a missing PostgREST relationship
    // cannot prevent an otherwise valid sale from being sent to UTMify.
    let productName = "Produto SHOPPAY";
    if (sale.checkout_id) {
      const { data: checkout } = await admin
        .from("checkouts")
        .select("name")
        .eq("id", sale.checkout_id)
        .maybeSingle();
      productName = checkout?.name || productName;
    }
    const payload = {
      orderId: sale.id,
      platform: "ShopPay",
      paymentMethod: "pix",
      status: "paid",
      createdAt,
      approvedDate,
      refundedAt: null,
      customer: {
        name: sale.customer_name,
        email: `cliente-${sale.id}@example.com`,
        phone: sale.customer_phone || null,
        document: null,
        country: "AO",
      },
      products: [{
        id: sale.checkout_id || sale.id,
        name: productName || "Produto SHOPPAY",
        planId: null,
        planName: null,
        quantity: 1,
        priceInCents: amountUsdCents,
      }],
      trackingParameters,
      commission: {
        totalPriceInCents: amountUsdCents,
        gatewayFeeInCents: 0,
        userCommissionInCents: amountUsdCents,
        currency: "USD",
      },
      isTest: false,
    };

    await admin.from("sales").update({ utmify_status: "sending", utmify_last_error: null }).eq("id", saleId);
    try {
      const response = await fetch("https://api.utmify.com.br/api-credentials/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-token": tokenRow.secret_value,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(20000),
      });
      const responseText = await response.text();
      if (!response.ok) {
        const detail = responseText.slice(0, 1200) || `HTTP ${response.status}`;
        await admin.from("sales").update({
          utmify_status: "failed",
          utmify_last_error: detail,
        }).eq("id", saleId);
        return json({ error: "A venda foi confirmada, mas a UTMify recusou o envio.", detail, meta: metaResult }, 502);
      }
      await admin.from("sales").update({
        utmify_status: "sent",
        utmify_sent_at: new Date().toISOString(),
        utmify_last_error: null,
      }).eq("id", saleId);
      return json({ success: true, sent: true, amount_usd_cents: amountUsdCents, meta: metaResult });
    } catch (sendError) {
      const detail = sendError instanceof Error ? sendError.message : "Falha de comunicação com a UTMify.";
      await admin.from("sales").update({
        utmify_status: "failed",
        utmify_last_error: detail.slice(0, 1200),
      }).eq("id", saleId);
      return json({ error: "A venda foi confirmada, mas não foi possível contactar a UTMify.", detail, meta: metaResult }, 502);
    }
  }

  return json({ error: "Acção não reconhecida." }, 400);
});
