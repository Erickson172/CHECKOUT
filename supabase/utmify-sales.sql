-- SHOPPAY: confirmação segura de vendas e estado de envio para a UTMify.
-- Executar uma única vez no SQL Editor do Supabase.

alter table public.sales
  add column if not exists usd_to_kz_snapshot numeric(14,4),
  add column if not exists amount_usd_cents bigint,
  add column if not exists utmify_status text not null default 'not_sent'
    check (utmify_status in ('not_sent','sending','sent','failed')),
  add column if not exists utmify_sent_at timestamptz,
  add column if not exists utmify_last_error text;

create index if not exists sales_utmify_status_idx
  on public.sales(utmify_status, created_at desc);

create or replace function public.admin_confirm_sale(p_sale_id uuid)
returns public.sales
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_sale public.sales%rowtype;
  v_rate numeric(14,4);
begin
  if coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'admin' then
    raise exception 'Acesso reservado ao administrador.';
  end if;

  select * into v_sale
  from public.sales
  where id = p_sale_id
  for update;

  if not found then
    raise exception 'Venda não encontrada.';
  end if;

  if v_sale.status = 'rejected' then
    raise exception 'Uma venda rejeitada não pode ser confirmada.';
  end if;

  if v_sale.status = 'pending' then
    select usd_to_kz into v_rate
    from public.utmify_settings
    where id = true;

    v_rate := coalesce(v_rate, 1200);

    update public.sales
    set status = 'paid',
        reviewed_by = auth.uid(),
        reviewed_at = now(),
        usd_to_kz_snapshot = v_rate,
        amount_usd_cents = round((amount_kz::numeric / v_rate) * 100)::bigint,
        utmify_status = 'not_sent',
        utmify_last_error = null
    where id = p_sale_id
    returning * into v_sale;
  end if;

  return v_sale;
end;
$$;

revoke all on function public.admin_confirm_sale(uuid) from public, anon;
grant execute on function public.admin_confirm_sale(uuid) to authenticated;
