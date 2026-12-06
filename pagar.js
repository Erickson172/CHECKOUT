import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";
const supabase=createClient(SUPABASE_URL,SUPABASE_ANON_KEY);
const root=document.getElementById("checkout-card");
const params=new URLSearchParams(location.search);
const slug=params.get("c");
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const money=v=>new Intl.NumberFormat("pt-AO",{maximumFractionDigits:0}).format(Number(v||0))+" Kz";
const cookie=n=>document.cookie.split("; ").find(x=>x.startsWith(n+"="))?.split("=").slice(1).join("=")||null;
function attribution(){const u=new URLSearchParams(location.search);const data={};for(const [k,v] of u.entries())if(k.startsWith("utm_")||["fbclid","gclid","ttclid"].includes(k))data[k]=v;return data;}
function showError(message){root.innerHTML='<h1>Checkout indisponível</h1><p class="public-description">'+esc(message)+'</p>';}
if(!slug){showError("O link do checkout é inválido.");}
else{
 const {data:checkout,error}=await supabase.from("checkouts").select("name,description,amount_kz,image_url,payment_methods").eq("slug",slug).eq("is_active",true).maybeSingle();
 if(error||!checkout){showError("Este checkout não existe ou está temporariamente inactivo.");}
 else{
 const configuredMethod=checkout.payment_methods?.[0];
 if(!configuredMethod){showError("Este checkout ainda não tem um método de pagamento configurado.");}
 else {
 root.innerHTML=`
 <div class="product-head">
 ${checkout.image_url?'<img class="public-image" src="'+esc(checkout.image_url)+'" alt="'+esc(checkout.name)+'">':''}
 <div class="product-copy"><h1>${esc(checkout.name)}</h1>
 ${checkout.description?'<p class="public-description">${esc(checkout.description)}</p>':''}
 <div class="public-price">${money(checkout.amount_kz)}</div></div>
 </div>
 <form class="public-form" id="order-form">
 <label for="customer-name">Nome completo</label><input id="customer-name" required minlength="2" maxlength="120" autocomplete="name" placeholder="Introduza o seu nome">
 <label for="customer-phone">Número de telefone</label><input id="customer-phone" required minlength="6" maxlength="40" autocomplete="tel" placeholder="Introduza o seu número">
 <label for="payment-method">Método de pagamento</label>
 <div class="payment-select-wrap"><select id="payment-method" required><option value="${esc(configuredMethod)}">Pagamento por referência</option></select></div>
 <button type="submit"><span>Confirmar e pagar</span><span>${money(checkout.amount_kz)}</span></button><p class="public-message" id="form-message" role="status"></p></form>`;
 document.getElementById("order-form") document.getElementById("order-form").addEventListener("submit",async e=>{
 e.preventDefault();const btn=e.currentTarget.querySelector("button");const msg=document.getElementById("form-message");btn.disabled=true;msg.textContent="A registar o teu pedido…";
 const paymentMethod=configuredMethod;
 const {data,error}=await supabase.rpc("create_public_sale",{p_slug:slug,p_customer_name:document.getElementById("customer-name").value.trim(),p_customer_phone:document.getElementById("customer-phone").value.trim(),p_payment_method:paymentMethod,p_utm_data:attribution(),p_fbp:cookie("_fbp"),p_fbc:cookie("_fbc")});
 if(error){msg.className="public-message error";msg.textContent=error.message||"Não foi possível registar o pedido.";btn.disabled=false;return;}
 const paymentDetails={
 "PayPay":{entity:"10116",reference:"963591776"},
 "Unitel Money":{entity:"00930",reference:"941492716"}
 }[paymentMethod];
 const instructions=paymentDetails?'<section class="payment-instructions"><h2>Dados para pagamento — '+esc(paymentMethod)+'</h2><p><strong>Entidade:</strong> '+esc(paymentDetails.entity)+'</p><p><strong>Referência:</strong> '+esc(paymentDetails.reference)+'</p><p><strong>Valor:</strong> '+money(checkout.amount_kz)+'</p></section>':'';
 root.innerHTML='<p class="eyebrow">PEDIDO REGISTADO</p><h1>Pedido enviado com sucesso</h1><p class="public-description">Utiliza os dados abaixo para efectuar o pagamento. O teu pedido ficará pendente até à confirmação do recebimento.</p>'+instructions+'<p class="public-message">Código do pedido: '+esc(data)+'</p><p class="public-description">Guarda os dados e confirma que o valor enviado corresponde ao valor do produto.</p>';
 });
 }
}