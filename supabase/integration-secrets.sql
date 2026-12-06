-- Credencial UTMify: acesso exclusivo ao servidor (Edge Function).
create table if not exists public.integration_secrets (
  secret_key text primary key,
  secret_value text not null,
  updated_at timestamptz not null default now()
);

alter table public.integration_secrets enable row level security;

revoke all on table public.integration_secrets from public, anon, authenticated;
grant select, insert, update, delete on table public.integration_secrets to service_role;
