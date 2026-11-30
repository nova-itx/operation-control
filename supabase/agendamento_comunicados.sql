-- Agenda de hora em hora que chama /api/comunicados (comunicados por e-mail aos prestadores).
-- A função confere a hora configurada na tela e só envia na hora certa.
-- Troque a URL abaixo pelo endereço do ambiente (produção: https://operation-control.vercel.app).
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- chave aleatória guardada no cofre do Supabase; ninguém precisa copiá-la
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'comunicados_token') then
    perform vault.create_secret(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'comunicados_token', 'Chave da rotina de comunicados');
  end if;
end $$;

create or replace function public.comunicados_token() returns text
language sql stable security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'comunicados_token'
$$;
revoke execute on function public.comunicados_token() from public, anon, authenticated;
grant execute on function public.comunicados_token() to service_role;

create or replace function public.comunicados_tick(url text) returns bigint
language sql security definer set search_path = '' as $$
  select net.http_post(
    url := url,
    headers := jsonb_build_object('Authorization', 'Bearer tick:' || public.comunicados_token(), 'Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000)
$$;
revoke execute on function public.comunicados_tick(text) from public, anon, authenticated;

select cron.schedule('comunicados', '5 * * * *', $$select public.comunicados_tick('https://operation-control.vercel.app/api/comunicados')$$);
