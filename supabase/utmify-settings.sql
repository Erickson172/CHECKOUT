-- SHOPPAY: configuração administrativa da taxa de conversão USD/Kz da UTMify.
-- Executa este ficheiro no SQL Editor do projecto Supabase.

create table if not exists public.utmify_settings (
  id boolean primary key default true check (id = true),
  usd_to_kz numeric(14,4) not null default 1200 check (usd_to_kz > 0),
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);

insert into public.utmify_settings (id, usd_to_kz)
values (true, 1200)
on conflict (id) do nothing;

alter table public.utmify_settings enable row level security;

drop policy if exists "Admins manage UTMify settings" on public.utmify_settings;
create policy "Admins manage UTMify settings" on public.utmify_settings
for all to authenticated
using ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin')
with check ((auth.jwt() -> 'app_metadata' ->> 'role') = 'admin');

grant select, insert, update on public.utmify_settings to authenticated;
