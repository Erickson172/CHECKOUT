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
