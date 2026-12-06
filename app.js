import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

const $ = (id) => document.getElementById(id);
const loginView = $("login-view");
const dashboardView = $("dashboard-view");
let supabase = null;
let sales = [];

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
function showDashboard(user) {
  loginView.classList.add("hidden");
  dashboardView.classList.remove("hidden");
  $("admin-email").textContent = user.email || "Administrador";
  loadSales();
}
async function loadSales() {
  $("sales-body").innerHTML = '<tr><td colspan="7" class="empty">A carregar vendas…</td></tr>';
  const { data, error } = await supabase.from("sales").select("*").order("created_at", { ascending:false }).limit(250);
  if (error) {
    $("sales-body").innerHTML = '<tr><td colspan="7" class="empty">Não foi possível carregar. Confirma as políticas e a configuração do Supabase.</td></tr>';
    toast(error.message);
    return;
  }
  sales = data || [];
  render();
}
function render() {
  const pending = sales.filter(s => s.status === "pending").length;
  const paid = sales.filter(s => s.status === "paid");
  $("stat-total").textContent = sales.length;
  $("stat-pending").textContent = pending;
  $("stat-paid").textContent = paid.length;
  $("stat-revenue").textContent = money(paid.reduce((sum,s) => sum + Number(s.amount_kz || 0),0));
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
    const proof = s.proof_url ? `<a href="${escapeAttr(s.proof_url)}" target="_blank" rel="noopener">Ver comprovativo</a>` : '<span class="subline">Sem comprovativo</span>';
    const actions = s.status === "pending"
      ? `<div class="row-actions"><button class="mini-btn approve" data-action="paid" data-id="${safeId}">Confirmar pago</button><button class="mini-btn" data-action="rejected" data-id="${safeId}">Rejeitar</button></div>`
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
  if (!sale || sale.status !== "pending") return;
  const nextStatus = button.dataset.action;
  const promptText = nextStatus === "paid"
    ? "Confirma que verificaste o recebimento deste valor no extrato PayPay ou Unitel Money?"
    : "Confirmas que pretendes rejeitar este pedido?";
  if (!window.confirm(promptText)) return;
  button.disabled = true;
  const { data: userData } = await supabase.auth.getUser();
  const { error } = await supabase.from("sales").update({
    status: nextStatus,
    reviewed_by: userData.user.id,
    reviewed_at: new Date().toISOString()
  }).eq("id", sale.id).eq("status", "pending");
  if (error) { toast("Não foi possível actualizar: " + error.message); button.disabled = false; return; }
  toast(nextStatus === "paid" ? "Pagamento marcado como confirmado." : "Pedido rejeitado.");
  await loadSales();
});

if (!SUPABASE_URL || !SUPABASE_ANON_KEY || SUPABASE_URL.includes("COLOCA_") || SUPABASE_ANON_KEY.includes("COLOCA_")) {
  $("login-error").textContent = "Falta configurar o Supabase. Consulta o ficheiro README.";
} else {
  supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const { data } = await supabase.auth.getSession();
  if (data.session) showDashboard(data.session.user); else showLogin();
  supabase.auth.onAuthStateChange((_event, session) => { if (session) showDashboard(session.user); else showLogin(); });
}