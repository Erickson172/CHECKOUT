-- SHOPPAY: Pixel ID individual por checkout.
-- Executar uma única vez no SQL Editor do Supabase.

alter table public.checkouts
add column if not exists meta_pixel_id text;

alter table public.checkouts
drop constraint if exists checkouts_meta_pixel_id_valid;

alter table public.checkouts
add constraint checkouts_meta_pixel_id_valid
check (meta_pixel_id is null or meta_pixel_id ~ '^[0-9]{5,30}$');
