-- SHOPPAY: upload privado de comprovativos associados a cada pedido.
-- Executar uma única vez no SQL Editor do Supabase.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'payment-proofs',
  'payment-proofs',
  false,
  10485760,
  array['image/jpeg','image/png','image/webp','application/pdf']
)
on conflict (id) do update set
  public = false,
  file_size_limit = 10485760,
  allowed_mime_types = array['image/jpeg','image/png','image/webp','application/pdf'];

drop policy if exists "Customers upload payment proofs" on storage.objects;
create policy "Customers upload payment proofs"
on storage.objects for insert to anon, authenticated
with check (
  bucket_id = 'payment-proofs'
  and name ~ '^[0-9a-fA-F-]{36}/[0-9a-fA-F-]{36}\.(jpg|jpeg|png|webp|pdf)$'
);

drop policy if exists "Admins read payment proofs" on storage.objects;
create policy "Admins read payment proofs"
on storage.objects for select to authenticated
using (
  bucket_id = 'payment-proofs'
  and (auth.jwt() -> 'app_metadata' ->> 'role') = 'admin'
);

create or replace function public.attach_payment_proof(
  p_sale_id uuid,
  p_proof_path text
)
returns void
language plpgsql
security definer
set search_path = public, storage, pg_temp
as $$
begin
  if p_proof_path !~ ('^' || p_sale_id::text || '/[0-9a-fA-F-]{36}\.(jpg|jpeg|png|webp|pdf)$') then
    raise exception 'Caminho de comprovativo inválido.';
  end if;

  update public.sales
  set proof_url = p_proof_path
  where id = p_sale_id and status = 'pending';

  if not found then
    raise exception 'Pedido não encontrado ou já foi analisado.';
  end if;
end;
$$;

revoke all on function public.attach_payment_proof(uuid,text) from public;
grant execute on function public.attach_payment_proof(uuid,text) to anon, authenticated;
