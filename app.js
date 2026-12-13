import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

const $ = (id) => document.getElementById(id);
const loginView = $("login-view");
const dashboardView = $("dashboard-view");
let supabase = null;
let sales = [];

async function edgeFunctionErrorMessage(error, data) {
  if (data?.error) return data.detail ? data.error + " — " + data.detail : data.error;
  const response = error?.context;
  if (response && typeof response.clone === "function") {
    try {
      const body = await response.clone().json();
      if (body?.error) return body.detail ? body.error + " — " + body.detail : body.error;
      if (body?.message) return body.message;
    } catch {}
  }
  return error?.message || "Não foi possível concluir a operação.";
}
function toast(message) {
  const el = $("toast");
  el.textContent = message;
  el.classList.add("show");
  window.setTimeout(() => el.classList.remove("show"), 2800);
}
function money(value) {
  return new Intl.NumberFormat("pt-AO", { maximumFractionDigits: 0 }).format(Number(value || 0)) + " Kz";
}
function date(value) {
  return new Intl.DateTimeFormat("pt-AO", { dateStyle: "short", timeStyle: "short" }).format(new Date(value));
}
function statusLabel(status) {
  return ({pending:"Pendente",paid:"Pago",rejected:"Rejeitado"})[status] || status;
}
function showLogin() {
  loginView.classList.remove("hidden");
  dashboardView.classList.add("hidden");
}
const pageTitles = { overview: "Painel de desempenho", checkouts: "Checkouts", integrations: "Integrações", sales: "Vendas" };
function showPage(page, updateHash = true) {
  const selected = pageTitles[page] ? page : "overview";
  document.querySelectorAll(".page-view").forEach(view => view.classList.toggle("hidden", view.id !== selected));
  document.querySelectorAll(".sidebar .nav-item").forEach(link => link.classList.toggle("active", link.dataset.view === selected));
  if ($("page-title")) $("page-title").textContent = pageTitles[selected];
  if (updateHash && location.hash !== "#" + selected) history.replaceState(null, "", "#" + selected);
}
document.querySelector(".sidebar nav").addEventListener("click", event => {
  const link = event.target.closest("a[data-view]");
  if (!link) return;
  event.preventDefault();
  showPage(link.dataset.view);
});
window.addEventListener("hashchange", () => showPage(location.hash.slice(1), false));

function showDashboard(user) {
  loginView.classList.add("hidden");
  dashboardView.classList.remove("hidden");
  const now = new Date();
  $("dashboard-date").textContent = "Aqui está o resumo da sua conta · " + new Intl.DateTimeFormat("pt-AO", { weekday:"long", day:"2-digit", month:"long", year:"numeric" }).format(now);
  showPage(location.hash.slice(1) || "overview", false);
  loadSales();
  loadCheckouts();
  loadIntegrations();
}
async function loadSales() {
  $("sales-body").innerHTML = '<tr><td colspan="7" class="empty">A carregar vendas…</td></tr>';
  const { data, error } = await supabase.from("sales").select("*").order("created_at", { ascending:false }).limit(250);
  if (error) {
    $("sales-body").innerHTML = '<tr><td colspan="7" class="empty">Não foi possível carregar. Confirma as políticas e a configuração do Supabase.</td></tr>';
    toast(error.message);
    return;
  }
  sales = await Promise.all((data || []).map(async sale => {
    if (!sale.proof_url) return sale;
    const { data: signed, error: signedError } = await supabase.storage
      .from("payment-proofs").createSignedUrl(sale.proof_url, 3600);
    return { ...sale, proof_signed_url: signedError ? null : signed?.signedUrl || null };
  }));
  render();
}
let chartPeriod = "7";
let usdToKz = 1200;
function renderOverview() {
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const paid = sales.filter(s => s.status === "paid");
  const paidTotal = paid.reduce((sum,s) => sum + Number(s.amount_kz || 0),0);
  const todayTotal = paid.filter(s => new Date(s.created_at) >= startToday).reduce((sum,s) => sum + Number(s.amount_kz || 0),0);
  const pending = sales.filter(s => s.status === "pending").length;
  const periodStart = chartPeriod === "all" ? null : new Date(now.getFullYear(), now.getMonth(), now.getDate() - (Number(chartPeriod) - 1));
  const periodSales = sales.filter(s => !periodStart || new Date(s.created_at) >= periodStart);
  $("stat-today").textContent = money(todayTotal);
  $("stat-balance").textContent = money(paidTotal);
  $("stat-period-sales").textContent = periodSales.length;
  $("period-sales-label").textContent = chartPeriod === "all" ? "Todo o período" : "Últimos " + chartPeriod + " dias";
  $("stat-average").textContent = money(paid.length ? paidTotal / paid.length : 0);
  $("stat-total").textContent = sales.length;
  $("stat-pending").textContent = pending;
  renderRevenueChart(paid, now);
}
function renderRevenueChart(paid, now) {
  const oldest = paid.length ? Math.min(...paid.map(s => new Date(s.created_at).getTime())) : now.getTime();
  const days = chartPeriod === "all" ? Math.max(7, Math.ceil((now.getTime()-oldest)/86400000)+1) : Number(chartPeriod);
  const points = [];
  for(let i=days-1;i>=0;i--){
    const day=new Date(now.getFullYear(),now.getMonth(),now.getDate()-i), next=new Date(day); next.setDate(next.getDate()+1);
    const amount=paid.filter(s=>{const d=new Date(s.created_at);return d>=day&&d<next;}).reduce((sum,s)=>sum+Number(s.amount_kz||0),0);
    points.push({day,amount});
  }
  const total=points.reduce((sum,p)=>sum+p.amount,0), max=Math.max(1000,...points.map(p=>p.amount)), axisMax=Math.ceil(max/1000)*1000;
  const count=paid.filter(s=>new Date(s.created_at)>=points[0].day).length;
  $("chart-total").textContent=money(total);
  $("chart-usd").textContent="$"+(total/usdToKz).toFixed(2);
  $("chart-caption").textContent=(chartPeriod==="all"?"Total":"Últimos "+chartPeriod+" dias")+" · "+count+" vendas";
  const yLabels=[axisMax,axisMax*.75,axisMax*.5,axisMax*.25,0];
  $("chart-y-labels").innerHTML=yLabels.map(v=>'<span>'+new Intl.NumberFormat("pt-AO",{maximumFractionDigits:0}).format(v/1000)+' Kz</span>').join("");
  const coords=points.map((p,i)=>({x:i*900/Math.max(1,points.length-1),y:245-(p.amount/axisMax)*220}));
  const grid=yLabels.map((v,i)=>'<line x1="0" y1="'+(i*55)+'" x2="900" y2="'+(i*55)+'" class="chart-grid-line"/>').join("");
  const line=coords.map(p=>p.x+","+p.y).join(" ");
  const dots=coords.map(p=>'<circle cx="'+p.x+'" cy="'+p.y+'" r="3.5" class="chart-dot"/>').join("");
  $("revenue-chart").innerHTML=grid+'<polyline points="'+line+'" class="chart-line"/>'+dots;
  const indices=[...new Set([0,Math.floor((points.length-1)/3),Math.floor(2*(points.length-1)/3),points.length-1])];
  $("chart-x-labels").innerHTML=indices.map(i=>'<span>'+new Intl.DateTimeFormat("pt-AO",{day:"2-digit",month:"2-digit"}).format(points[i].day)+'</span>').join("");
}
document.querySelector(".chart-periods").addEventListener("click",event=>{
  const button=event.target.closest("button[data-period]");if(!button)return;
  chartPeriod=button.dataset.period;
  document.querySelectorAll(".period-btn").forEach(b=>b.classList.toggle("active",b===button));
  renderOverview();
});
function render() {
  renderOverview();
  const term = $("search-input").value.trim().toLowerCase();
  const filter = $("status-filter").value;
  const filtered = sales.filter(s => {
    const text = [s.customer_name,s.customer_phone,s.transaction_code,s.payment_method].join(" ").toLowerCase();
    return (!term || text.includes(term)) && (filter === "all" || s.status === filter);
  });
  if (!filtered.length) {
    $("sales-body").innerHTML = '<tr><td colspan="7" class="empty">Ainda não existem vendas para apresentar.</td></tr>';
    return;
  }
  $("sales-body").innerHTML = filtered.map(s => {
    const safeId = String(s.id).replace(/[^a-zA-Z0-9-]/g,"");
    const proof = s.proof_url ? (s.proof_signed_url ? `<a href="${escapeAttr(s.proof_signed_url)}" target="_blank" rel="noopener">Ver comprovativo</a>` : '<span class="subline">Comprovativo carregado</span>') : '<span class="subline">Sem comprovativo</span>';
    const actions = s.status === "pending"
      ? `<div class="row-actions"><button class="mini-btn approve" data-action="paid" data-id="${safeId}">Confirmar pago</button><button class="mini-btn" data-action="rejected" data-id="${safeId}">Rejeitar</button></div>`
      : s.status === "paid"
        ? `<div class="row-actions">${s.utmify_status !== "sent" ? `<button class="mini-btn" data-action="retry-utmify" data-id="${safeId}">Reenviar UTMify</button>` : '<span class="subline">UTMify: enviado</span>'}${s.meta_capi_status !== "sent" ? `<button class="mini-btn" data-action="retry-meta-capi" data-id="${safeId}">Reenviar Purchase Meta</button>` : '<span class="subline">Meta Purchase: enviado</span>'}</div>`
        : '<span class="subline">Sem acções</span>';
    return `<tr>
      <td><span class="customer">${escapeHtml(s.customer_name || "—")}</span><span class="subline">${escapeHtml(s.customer_phone || "")}</span>${proof}</td>
      <td><span class="amount">${money(s.amount_kz)}</span></td>
      <td>${escapeHtml(s.payment_method || "—")}</td>
      <td>${escapeHtml(s.transaction_code || "Não informado")}</td>
      <td>${date(s.created_at)}</td>
      <td><span class="pill ${s.status}">${statusLabel(s.status)}</span></td>
      <td>${actions}</td>
    </tr>`;
  }).join("");
}
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}
function escapeAttr(value) { return escapeHtml(value); }

$("login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("login-error").textContent = "";
  const { data, error } = await supabase.auth.signInWithPassword({ email:$("email").value.trim(), password:$("password").value });
  if (error) { $("login-error").textContent = "Não foi possível entrar. Verifica os dados de acesso."; return; }
  showDashboard(data.user);
});
$("logout-btn").addEventListener("click", async () => { await supabase.auth.signOut(); showLogin(); });
$("refresh-btn").addEventListener("click", loadSales);
$("search-input").addEventListener("input", render);
$("status-filter").addEventListener("change", render);
$("sales-body").addEventListener("click", async (event) => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const sale = sales.find(s => String(s.id) === button.dataset.id);
  if (!sale) return;
  const action = button.dataset.action;

  if (action === "paid") {
    if (sale.status !== "pending") return;
    if (!window.confirm("Confirma que verificaste o recebimento deste valor no extrato PayPay ou Unitel Money?")) return;
    button.disabled = true;
    const { data, error } = await supabase.functions.invoke("shoppay-integrations", {
      body: { action: "confirm_sale", sale_id: sale.id }
    });
    if (error || !data?.success) {
      toast(await edgeFunctionErrorMessage(error, data));
      await loadSales();
      return;
    }
    const metaMessage = data.meta?.sent ? " Purchase enviado à Meta." : data.meta?.reason ? " Meta: " + data.meta.reason : data.meta?.error ? " Falha Meta: " + data.meta.error : "";
    toast((data.already_sent ? "Venda já estava enviada à UTMify." : "Pagamento confirmado e enviado à UTMify.") + metaMessage);
    await loadSales();
    return;
  }

  if (action === "retry-meta-capi") {
    if (sale.status !== "paid" || sale.meta_capi_status === "sent") return;
    button.disabled = true;
    const { data, error } = await supabase.functions.invoke("shoppay-integrations", {
      body: { action: "retry_meta_capi", sale_id: sale.id }
    });
    if (error || !data?.success) {
      toast(await edgeFunctionErrorMessage(error, data));
      await loadSales();
      return;
    }
    toast("Evento Purchase enviado à Meta com sucesso.");
    await loadSales();
    return;
  }

  if (action === "retry-utmify") {
    if (sale.status !== "paid" || sale.utmify_status === "sent") return;
    button.disabled = true;
    const { data, error } = await supabase.functions.invoke("shoppay-integrations", {
      body: { action: "retry_utmify", sale_id: sale.id }
    });
    if (error || !data?.success) {
      toast(await edgeFunctionErrorMessage(error, data));
      await loadSales();
      return;
    }
    toast("Venda enviada à UTMify com sucesso.");
    await loadSales();
    return;
  }

  if (action === "rejected") {
    if (sale.status !== "pending") return;
    if (!window.confirm("Confirmas que pretendes rejeitar este pedido?")) return;
    button.disabled = true;
    const { data: userData } = await supabase.auth.getUser();
    const { error } = await supabase.from("sales").update({
      status: "rejected",
      reviewed_by: userData.user.id,
      reviewed_at: new Date().toISOString()
    }).eq("id", sale.id).eq("status", "pending");
    if (error) { toast("Não foi possível actualizar: " + error.message); button.disabled = false; return; }
    toast("Pedido rejeitado.");
    await loadSales();
  }
});

if (!SUPABASE_URL || !SUPABASE_ANON_KEY || SUPABASE_URL.includes("COLOCA_") || SUPABASE_ANON_KEY.includes("COLOCA_")) {
  $("login-error").textContent = "Falta configurar o Supabase. Consulta o ficheiro README.";
} else {
  supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const { data } = await supabase.auth.getSession();
  if (data.session) showDashboard(data.session.user); else showLogin();
  supabase.auth.onAuthStateChange((_event, session) => { if (session) showDashboard(session.user); else showLogin(); });
}

// Ligação segura da conta UTMify através da Edge Function
async function loadUtmifyConnection() {
  const status = $("utmify-connection-status");
  const message = $("utmify-token-message");
  const { data, error } = await supabase.functions.invoke("shoppay-integrations", {
    body: { action: "utmify_status" }
  });
  if (error || !data) {
    status.textContent = "A verificar ligação";
    status.className = "connection-status disconnected";
    if (message) message.textContent = "A ligação segura será activada após concluir a configuração do servidor.";
    return;
  }
  const connected = data.connected === true;
  status.textContent = connected ? "Configurada" : "Não configurada";
  status.className = "connection-status " + (connected ? "connected" : "disconnected");
}
$("utmify-token-form").addEventListener("submit", async event => {
  event.preventDefault();
  const input = $("utmify-api-token");
  const message = $("utmify-token-message");
  const button = $("utmify-token-form").querySelector('button[type="submit"]');
  const token = input.value.trim();
  if (!token) { message.textContent = "Insere a credencial API da UTMify."; return; }
  button.disabled = true;
  message.textContent = "A proteger e guardar a credencial…";
  const { data, error } = await supabase.functions.invoke("shoppay-integrations", {
    body: { action: "save_utmify_token", token }
  });
  input.value = "";
  if (error || !data?.success) {
    message.textContent = data?.error || "Não foi possível guardar. A configuração segura do servidor ainda precisa de ser concluída.";
  } else {
    message.textContent = "Credencial guardada com segurança.";
    toast("Credencial UTMify guardada.");
    await loadUtmifyConnection();
  }
  button.disabled = false;
});

// Configuração da taxa manual utilizada pela integração UTMify
async function loadIntegrations() {
  loadUtmifyConnection();
  const message = $("utmify-rate-message");
  const { data, error } = await supabase.from("utmify_settings").select("usd_to_kz").eq("id", true).maybeSingle();
  if (error) {
    message.textContent = "Não foi possível carregar. Executa o ficheiro supabase/utmify-settings.sql no Supabase.";
    return;
  }
  if (data) { usdToKz = Number(data.usd_to_kz); $("usd-to-kz").value = usdToKz; renderOverview(); }
}
$("utmify-rate-form").addEventListener("submit", async event => {
  event.preventDefault();
  const input = $("usd-to-kz");
  const message = $("utmify-rate-message");
  const rate = Number(input.value);
  if (!Number.isFinite(rate) || rate <= 0) {
    message.textContent = "Introduz uma taxa válida, superior a zero.";
    return;
  }
  const button = $("utmify-rate-form").querySelector('button[type="submit"]');
  button.disabled = true;
  message.textContent = "A guardar…";
  const { data: userData } = await supabase.auth.getUser();
  const { error } = await supabase.from("utmify_settings").upsert({
    id: true,
    usd_to_kz: rate,
    updated_by: userData.user.id,
    updated_at: new Date().toISOString()
  }, { onConflict: "id" });
  if (error) {
    message.textContent = "Não foi possível guardar a taxa. Confirma se executaste o SQL de integrações.";
  } else {
    message.textContent = "Taxa guardada com sucesso.";
    usdToKz = rate;
    renderOverview();
    toast("Taxa USD/Kz actualizada.");
  }
  button.disabled = false;
});

// Gestão de checkouts
var checkouts = [];
function slugify(value) {
  return String(value).normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase()
    .replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,48);
}
function openCheckoutForm(item=null) {
  $("checkout-form").reset();
  $("checkout-id").value = item?.id || "";
  $("checkout-form-title").textContent = item ? "Editar checkout" : "Novo checkout";
  $("checkout-name").value = item?.name || "";
  $("checkout-price").value = item?.amount_kz || "";
  $("checkout-description").value = item?.description || "";
  $("checkout-image-url").value = item?.image_url || "";
  $("checkout-meta-pixel").value = item?.meta_pixel_id || "";
  $("checkout-meta-token").value = "";
  document.querySelectorAll('input[name="checkout-method"]').forEach(el => el.checked = item ? item.payment_methods?.[0] === el.value : el.value === "PayPay");
  $("checkout-image-file").value = "";
  $("checkout-error").textContent = "";
  $("checkout-form-wrap").classList.remove("hidden");
  $("checkout-form-wrap").scrollIntoView({behavior:"smooth",block:"start"});
}
async function loadCheckouts() {
  const {data,error}=await supabase.from("checkouts").select("*").order("created_at",{ascending:false});
  if(error){$("checkouts-list").innerHTML='<p class="empty">Não foi possível carregar os checkouts. Executa primeiro o SQL actualizado no Supabase.</p>';return;}
  checkouts=data||[];
  renderCheckouts();
}
function renderCheckouts() {
  if(!checkouts.length){$("checkouts-list").innerHTML='<p class="empty">Ainda não criaste nenhum checkout.</p>';return;}
  $("checkouts-list").innerHTML=checkouts.map(c=>`<article class="checkout-item">
    <div class="checkout-thumb">${c.image_url?'<img src="'+escapeAttr(c.image_url)+'" alt="">':'<span>IMG</span>'}</div>
    <div class="checkout-info"><strong>${escapeHtml(c.name)}</strong><span>${money(c.amount_kz)}</span><small>${escapeHtml(c.description||"Sem descrição")}</small><small class="checkout-url">${escapeHtml(location.origin+'/'+c.slug)}</small></div>
    <span class="pill ${c.is_active?'paid':'rejected'}">${c.is_active?'Activo':'Inactivo'}</span>
    <div class="checkout-actions"><button class="mini-btn" data-checkout-action="copy" data-id="${c.id}">Copiar link</button><button class="mini-btn" data-checkout-action="edit" data-id="${c.id}">Editar</button><button class="mini-btn" data-checkout-action="toggle" data-id="${c.id}">${c.is_active?'Desactivar':'Activar'}</button></div>
  </article>`).join("");
}
async function uploadCheckoutImage(file) {
  if(!file) return null;
  if(!["image/jpeg","image/png","image/webp"].includes(file.type)) throw new Error("Usa uma imagem JPG, PNG ou WEBP.");
  if(file.size>5*1024*1024) throw new Error("A imagem deve ter no máximo 5 MB.");
  const safeName=file.name.toLowerCase().replace(/[^a-z0-9._-]/g,"-");
  const path=crypto.randomUUID()+"-"+safeName;
  const {error}=await supabase.storage.from("checkout-images").upload(path,file,{upsert:false,contentType:file.type});
  if(error) throw error;
  return supabase.storage.from("checkout-images").getPublicUrl(path).data.publicUrl;
}
$("new-checkout-btn").addEventListener("click",()=>openCheckoutForm());
$("cancel-checkout-btn").addEventListener("click",()=>$("checkout-form-wrap").classList.add("hidden"));
$("checkout-form").addEventListener("submit",async event=>{
  event.preventDefault();
  const errorEl=$("checkout-error"); errorEl.textContent="";
  const selectedMethod=document.querySelector('input[name="checkout-method"]:checked')?.value;
  if(!selectedMethod){errorEl.textContent="Selecciona um método de pagamento.";return;}
  const methods=[selectedMethod];
  const name=$("checkout-name").value.trim();
  const price=Number($("checkout-price").value);
  if(!Number.isSafeInteger(price)||price<1){errorEl.textContent="Indica um preço válido em Kwanzas.";return;}
  const btn=$("checkout-form").querySelector('button[type="submit"]');btn.disabled=true;
  try{
    const file=$("checkout-image-file").files[0];
    let imageUrl=$("checkout-image-url").value.trim()||null;
    if(file) imageUrl=await uploadCheckoutImage(file);
    const id=$("checkout-id").value;
    const pixelId=$("checkout-meta-pixel").value.trim();
    const metaToken=$("checkout-meta-token").value.trim();
    if(pixelId && !/^\d{5,30}$/.test(pixelId)) throw new Error("O Meta Pixel ID deve conter apenas números.");
    const payload={name,amount_kz:price,description:$("checkout-description").value.trim()||null,image_url:imageUrl,payment_methods:methods,meta_pixel_id:pixelId||null};
    const base=slugify(name.split(/\s+/)[0])||"produto";let candidate=base;let suffix=2;while(checkouts.some(c=>c.slug===candidate&&c.id!==id))candidate=base+"-"+suffix++;payload.slug=candidate;
    let savedCheckoutId = id;
    if (id) {
      const {data,error}=await supabase.from("checkouts").update(payload).eq("id",id).select("id").maybeSingle();
      if(error) throw error;
      if(!data?.id) throw new Error("O checkout seleccionado já não existe. Actualiza a lista e abre-o novamente.");
      savedCheckoutId = data.id;
    } else {
      const {data,error}=await supabase.from("checkouts").insert(payload).select("id").single();
      if(error) throw error;
      savedCheckoutId = data.id;
    }
    if (metaToken) {
      const { data: tokenData, error: tokenError } = await supabase.functions.invoke("shoppay-integrations", {
        body: { action: "save_meta_token", checkout_id: savedCheckoutId, token: metaToken }
      });
      if (tokenError || !tokenData?.success) { const detail = await edgeFunctionErrorMessage(tokenError, tokenData); throw new Error("Falha ao guardar o token da Meta: " + detail); }
    }
    toast(id?"Checkout actualizado.":"Checkout criado.");
    $("checkout-form-wrap").classList.add("hidden");
    await loadCheckouts();
  }catch(error){errorEl.textContent=error.message||"Não foi possível guardar o checkout.";}
  finally{btn.disabled=false;}
});
$("checkouts-list").addEventListener("click",async event=>{
  const btn=event.target.closest("button[data-checkout-action]");if(!btn)return;
  const item=checkouts.find(c=>c.id===btn.dataset.id);if(!item)return;
  const action=btn.dataset.checkoutAction;
  if(action==="edit"){openCheckoutForm(item);return;}
  if(action==="copy"){await navigator.clipboard.writeText(location.origin+"/"+item.slug);toast("Link copiado.");return;}
  const {error}=await supabase.from("checkouts").update({is_active:!item.is_active}).eq("id",item.id);
  if(error){toast("Não foi possível alterar o estado: "+error.message);return;}
  await loadCheckouts();
});
