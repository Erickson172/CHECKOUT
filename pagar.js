import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./config.js";

const root=document.getElementById("checkout-card");
const params=new URLSearchParams(location.search);
const slug=params.get("c") || decodeURIComponent(location.pathname.replace(/^\/+|\/+$/g,""));
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const money=v=>new Intl.NumberFormat("pt-AO",{maximumFractionDigits:0}).format(Number(v||0))+" Kz";
const cookie=n=>document.cookie.split("; ").find(x=>x.startsWith(n+"="))?.split("=").slice(1).join("=")||null;
function attribution(){const u=new URLSearchParams(location.search);const data={};for(const [k,v] of u.entries())if(k.startsWith("utm_")||["src","sck","fbclid","gclid","ttclid"].includes(k))data[k]=v;return data;}
function showError(message){root.innerHTML='<h1>Checkout indisponível</h1><p class="public-description">'+esc(message)+'</p>';}
async function supabaseRequest(path,options={}){
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),15000);
 try{
  const response=await fetch(SUPABASE_URL+"/rest/v1/"+path,{...options,signal:controller.signal,headers:{apikey:SUPABASE_ANON_KEY,Authorization:"Bearer "+SUPABASE_ANON_KEY,"Content-Type":"application/json",...(options.headers||{})}});
  const body=await response.text();
  let data=null;try{data=body?JSON.parse(body):null;}catch{}
  if(!response.ok)throw new Error(data?.message||data?.hint||"Erro de comunicação com o servidor ("+response.status+").");
  return data;
 }finally{clearTimeout(timer);}
}
async function loadCheckout(){
 if(!slug){showError("O link do checkout é inválido.");return;}
 try{
  const query="checkouts?select=name,description,amount_kz,image_url,payment_methods,meta_pixel_id&slug=eq."+encodeURIComponent(slug)+"&is_active=eq.true&limit=1";
  const rows=await supabaseRequest(query);
  const checkout=rows?.[0];
  if(!checkout){showError("Este checkout não existe ou está temporariamente inactivo.");return;}
  const configuredMethod=checkout.payment_methods?.[0];
  if(!configuredMethod){showError("Este checkout ainda não tem um método de pagamento configurado.");return;}
  if(checkout.meta_pixel_id && /^\d{5,30}$/.test(checkout.meta_pixel_id)){
    !function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version="2.0";n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,"script","https://connect.facebook.net/en_US/fbevents.js");
    window.fbq("init",checkout.meta_pixel_id);
    window.fbq("track","PageView");
    window.fbq("track","InitiateCheckout");
  }
  root.innerHTML=`
  <div class="product-head">
  ${checkout.image_url?'<img class="public-image" src="'+esc(checkout.image_url)+'" alt="'+esc(checkout.name)+'">':''}
  <div class="product-copy"><h1>${esc(checkout.name)}</h1>
  <div class="public-price">${money(checkout.amount_kz)}</div>
  ${checkout.description?'<p class="public-description">'+esc(checkout.description)+'</p>':''}</div>
  </div>
  <form class="public-form" id="order-form">
  <input id="customer-name" required minlength="2" maxlength="120" autocomplete="name" aria-label="Nome completo" placeholder="Escreva o Seu Nome Completo">
  <input id="customer-phone" required minlength="6" maxlength="40" autocomplete="tel" aria-label="Número de telefone" placeholder="Escreva o Seu Número">
  <div class="payment-heading">Método de Pagamento:</div>
        <label class="payment-option" for="payment-method"><input id="payment-method" type="radio" name="payment-method" value="${esc(configuredMethod)}" checked><span class="payment-option-text">Pagamento por referência</span></label>
  <button type="submit"><span>Confirmar e pagar</span><span>${money(checkout.amount_kz)}</span></button><p class="public-message" id="form-message" role="status"></p></form>`;
  document.getElementById("order-form").addEventListener("submit",async e=>{
   e.preventDefault();const btn=e.currentTarget.querySelector("button");const msg=document.getElementById("form-message");btn.disabled=true;msg.textContent="A registar o teu pedido…";
   try{
    const data=await supabaseRequest("rpc/create_public_sale",{method:"POST",body:JSON.stringify({p_slug:slug,p_customer_name:document.getElementById("customer-name").value.trim(),p_customer_phone:document.getElementById("customer-phone").value.trim(),p_payment_method:configuredMethod,p_utm_data:attribution(),p_fbp:cookie("_fbp"),p_fbc:cookie("_fbc")})});
    const paymentDetails={"PayPay":{entity:"10116",reference:"963591776"},"Unitel Money":{entity:"00930",reference:"931195092"}}[configuredMethod];
    const rows=paymentDetails?[
      ["Entidade",paymentDetails.entity],
      ["Referência",paymentDetails.reference],
      ["Valor",money(checkout.amount_kz).replace(/\s*Kz$/, " 00")]
    ]:[];
    root.innerHTML=`
      <section class="success-content">
        <h1>A sua referência foi gerada com sucesso!</h1>
        <p class="public-description">Pode efectuar o pagamento por qualquer uma destas três modalidades: Multicaixa Express, aplicação do seu banco ou ATM. Para pagar, escolha a opção “Pagamento por Referência”, introduza a entidade e a referência indicadas abaixo, confirme se o valor está correcto e conclua a operação.</p>
        <div class="payment-instructions">
          <h2>Dados para pagamento</h2>
          ${rows.map(([label,value])=>'<div class="payment-data-row"><strong>'+esc(label)+'</strong><span class="payment-data-value">'+esc(value)+'</span><button type="button" class="copy-payment" data-copy="'+esc(value)+'" aria-label="Copiar '+esc(label)+'">Copiar</button></div>').join("")}
        </div>
        <div class="proof-upload-section">
          <h2>Após efectuar o pagamento, envie aqui abaixo o comprovativo para activar a sua conta e poder validar mais Kwiks de graça sem precisar pagar mais nada!</h2>
          <p class="proof-label">ENVIE AQUI 👇</p>
          <form id="proof-form" class="proof-form">
            <label class="proof-picker" for="proof-file"><span>Carregar fotografia ou documento</span><small>JPG, PNG, WEBP ou PDF · Máximo 10 MB</small></label>
            <input id="proof-file" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" required>
            <button type="submit" id="proof-submit">Enviar comprovativo</button>
            <p class="public-message" id="proof-message" role="status"></p>
          </form>
        </div>
      </section>`;
    root.querySelectorAll("[data-copy]").forEach(button=>button.addEventListener("click",async()=>{
      try{await navigator.clipboard.writeText(button.dataset.copy);button.textContent="Copiado";setTimeout(()=>button.textContent="Copiar",1600);}
      catch{button.textContent="Não foi possível copiar";}
    }));
    document.getElementById("proof-form").addEventListener("submit",async event=>{
      event.preventDefault();
      const file=document.getElementById("proof-file").files[0];
      const submit=document.getElementById("proof-submit");
      const message=document.getElementById("proof-message");
      if(!file)return;
      const allowed=["image/jpeg","image/png","image/webp","application/pdf"];
      if(!allowed.includes(file.type)){message.className="public-message error";message.textContent="Envia uma imagem JPG, PNG, WEBP ou um documento PDF.";return;}
      if(file.size>10*1024*1024){message.className="public-message error";message.textContent="O ficheiro deve ter no máximo 10 MB.";return;}
      submit.disabled=true;message.textContent="A enviar comprovativo…";
      try{
        const extension=file.type==="application/pdf"?"pdf":file.type.split("/")[1];
        const path=String(data)+"/"+crypto.randomUUID()+"."+extension;
        const uploadResponse=await fetch(SUPABASE_URL+"/storage/v1/object/payment-proofs/"+path,{
          method:"POST",
          headers:{apikey:SUPABASE_ANON_KEY,Authorization:"Bearer "+SUPABASE_ANON_KEY,"Content-Type":file.type,"x-upsert":"false"},
          body:file
        });
        if(!uploadResponse.ok){const err=await uploadResponse.json().catch(()=>({}));throw new Error(err.message||"Não foi possível carregar o ficheiro.");}
        await supabaseRequest("rpc/attach_payment_proof",{method:"POST",body:JSON.stringify({p_sale_id:data,p_proof_path:path})});
        root.innerHTML=`<section class="proof-warning" role="alert" aria-live="assertive"><div class="proof-warning-icon" aria-hidden="true"><svg viewBox="0 0 48 48" width="42" height="42" fill="none"><circle cx="24" cy="24" r="21" stroke="currentColor" stroke-width="3"/><path d="M24 13v14" stroke="currentColor" stroke-width="4" stroke-linecap="round"/><circle cx="24" cy="34" r="2.3" fill="currentColor"/></svg></div><p class="proof-warning-eyebrow">ATENÇÃO</p><p class="proof-warning-message">Você não efectuou o Pagamento e Carregou um Comprovativo Falso!</p><h1>Comprovativo não validado</h1><p class="proof-warning-message">Carregue um comprovativo verdadeiro para continuar. Se for confirmado o envio repetido de comprovativos falsos, o seu acesso poderá ser bloqueado permanentemente.</p><p class="proof-warning-note">Para continuar, efectue o pagamento real.</p><button type="button" id="return-checkout">Voltar ao checkout</button><p class="proof-warning-brand">SHOPPAY</p></section>`;
        document.getElementById("return-checkout").addEventListener("click",()=>{location.href=location.pathname+location.search;});
      }catch(error){message.className="public-message error";message.textContent=error.message||"Falha ao enviar o comprovativo.";submit.disabled=false;}
    });
   }catch(error){msg.className="public-message error";msg.textContent=error.name==="AbortError"?"O servidor demorou demasiado a responder. Tenta novamente.":error.message;btn.disabled=false;}
  });
 }catch(error){showError(error.name==="AbortError"?"A ligação ao servidor demorou demasiado. Actualiza a página e tenta novamente.":error.message||"Não foi possível carregar os dados do checkout.");}
}
loadCheckout();
