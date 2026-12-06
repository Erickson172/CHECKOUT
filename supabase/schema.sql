-- CHECKOUT: esquema inicial da gestão manual de pagamentos.
-- Executa este ficheiro no SQL Editor do teu projecto Supabase.

create extension if not exists pgcrypto;

create table if not exists public.sales (
  id uuid primary key default gen_random_uuid(),
  customer_name text not null,
  customer_phone text not null,
  amount_kz bigint not null check (amount_kz > 0),
  payment_method text not null check (payment_method in ('PayPay','Unitel Money')),
  transaction_code text,
  proof_url text,
  status text not null default 'pending' check (status in ('pending','paid','rejected')),
  utm_data jsonb not null default '{}'::jsonb,
  fbp text,
  fbc text,
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists sales_created_at_idx on public.sales(created_at desc);
create index if not exists sales_status_idx on public.sales(status);
create unique index if not exists sales_transaction_code_unique
  on public.sales(payment_method, transaction_code)
  where transaction_code is not null and length(trim(transaction_code)) > 0;

create table if not exists public.sales_audit (
  id bigint generated always as identity primary key,
  sale_id uuid not null references public.sales(id) on delete cascade,
  old_status text,
  new_status text not null,
  changed_by uuid references auth.users(id),
  changed_at timestamptz not null default now(),
  note text
);

create or replace function public.set_sale_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists sales_updated_at on public.sales;
create trigger sales_updated_at before update on public.sales
for each row execute function public.set_sale_updated_at();

create or replace function public.audit_sale_status()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.status is distinct from new.status then
    insert into public.sales_audit(sale_id, old_status, new_status, changed_by)
    values (new.id, old.status, new.status, auth.uid());
  end if;
  return new;
end;
$$;

drop trigger if exists sales_status_audit on public.sales;
create trigger sales_status_audit after update on public.sales
for each row execute function public.audit_sale_status();

alter table public.sales enable row level security;
alter table public.sales_audit enable row level security;

-- Apenas utilizadores cujo JWT tenha app_metadata.role = 'admin' podem consultar/alterar vendas.
drop policy if exists "Admins can manage sales" on public.sales;
create policy "Admins can manage sales" on public.sales
for all to authenticated
using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
with check ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

drop policy if exists "Admins can read audit" on public.sales_audit;
create policy "Admins can read audit" on public.sales_audit
for select to authenticated
using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

-- A criação pública de pedidos e o upload privado de comprovativos serão adicionados
-- numa etapa própria, com validação server-side e políticas específicas.


-- SHOPPAY: múltiplos checkouts e pedidos públicos com preço controlado no servidor.
create table if not exists public.checkouts (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  description text,
  amount_kz bigint not null check (amount_kz > 0),
  image_url text,
  payment_methods text[] not null default array['PayPay','Unitel Money']::text[],
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint checkouts_payment_methods_valid check (
    cardinality(payment_methods) > 0
    and payment_methods <@ array['PayPay','Unitel Money']::text[]
  )
);

alter table public.sales add column if not exists checkout_id uuid references public.checkouts(id) on delete set null;
create index if not exists checkouts_created_at_idx on public.checkouts(created_at desc);
create index if not exists sales_checkout_id_idx on public.sales(checkout_id);
alter table public.checkouts enable row level security;

drop policy if exists "Admins manage checkouts" on public.checkouts;
create policy "Admins manage checkouts" on public.checkouts
for all to authenticated
using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
with check ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

drop policy if exists "Public reads active checkouts" on public.checkouts;
create policy "Public reads active checkouts" on public.checkouts
for select to anon, authenticated using (is_active = true);

grant select, insert, update, delete on public.checkouts to authenticated;
grant select on public.checkouts to anon;

-- Imagens públicas para visualização; só administradores podem carregar, alterar ou apagar.
insert into storage.buckets (id, name, public)
values ('checkout-images', 'checkout-images', true)
on conflict (id) do update set public = true;

drop policy if exists "Admins upload checkout images" on storage.objects;
create policy "Admins upload checkout images" on storage.objects
for insert to authenticated with check (
  bucket_id = 'checkout-images'
  and (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
);
drop policy if exists "Admins update checkout images" on storage.objects;
create policy "Admins update checkout images" on storage.objects
for update to authenticated using (
  bucket_id = 'checkout-images'
  and (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
) with check (
  bucket_id = 'checkout-images'
  and (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
);
drop policy if exists "Admins delete checkout images" on storage.objects;
create policy "Admins delete checkout images" on storage.objects
for delete to authenticated using (
  bucket_id = 'checkout-images'
  and (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
);

create or replace function public.create_public_sale(
  p_slug text,
  p_customer_name text,
  p_customer_phone text,
  p_payment_method text,
  p_transaction_code text default null,
  p_utm_data jsonb default '{}'::jsonb,
  p_fbp text default null,
  p_fbc text default null
)
returns uuid language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_checkout public.checkouts%rowtype;
  v_sale_id uuid;
begin
  if length(trim(coalesce(p_customer_name, ''))) < 2 or length(trim(p_customer_name)) > 120 then
    raise exception 'Nome inválido.';
  end if;
  if length(trim(coalesce(p_customer_phone, ''))) < 6 or length(trim(p_customer_phone)) > 40 then
    raise exception 'Número de telefone inválido.';
  end if;

  select * into v_checkout from public.checkouts
  where slug = trim(p_slug) and is_active = true limit 1;
  if not found then raise exception 'Este checkout não está disponível.'; end if;
  if not (p_payment_method = any(v_checkout.payment_methods)) then
    raise exception 'Método de pagamento indisponível.';
  end if;

  insert into public.sales (
    checkout_id, customer_name, customer_phone, amount_kz, payment_method,
    transaction_code, status, utm_data, fbp, fbc
  ) values (
    v_checkout.id, trim(p_customer_name), trim(p_customer_phone), v_checkout.amount_kz,
    p_payment_method, nullif(trim(coalesce(p_transaction_code, '')), ''), 'pending',
    case when jsonb_typeof(p_utm_data) = 'object' then p_utm_data else '{}'::jsonb end,
    nullif(left(coalesce(p_fbp, ''), 500), ''),
    nullif(left(coalesce(p_fbc, ''), 500), '')
  ) returning id into v_sale_id;
  return v_sale_id;
end;
$$;

revoke all on function public.create_public_sale(text,text,text,text,text,jsonb,text,text) from public;
grant execute on function public.create_public_sale(text,text,text,text,text,jsonb,text,text) to anon, authenticated;
