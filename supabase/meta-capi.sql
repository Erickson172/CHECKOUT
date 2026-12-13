-- SHOPPAY: campos de estado para a API de Conversões da Meta.
alter table public.checkouts
  add column if not exists meta_pixel_id text;

alter table public.sales
  add column if not exists meta_capi_status text not null default 'not_sent',
  add column if not exists meta_capi_sent_at timestamptz,
  add column if not exists meta_capi_last_error text;

create index if not exists sales_meta_capi_status_idx
  on public.sales(meta_capi_status);
