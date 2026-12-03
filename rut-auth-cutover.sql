-- Run after the administrator PIN is provisioned and verified on the Edge Function.
-- Combustible-cmdic uses its own PIN verifier and Auth sessions, without Auth passwords.
create function fuel_private.disable_auth_password() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.encrypted_password := null;
  return new;
end;
$$;

revoke all on function fuel_private.disable_auth_password() from public, anon, authenticated;
create trigger fuel_auth_without_passwords
before insert or update of encrypted_password on auth.users
for each row execute function fuel_private.disable_auth_password();

update auth.users set encrypted_password = null where nullif(encrypted_password, '') is not null;
-- Drivers can read receiver names for deliveries without reading receiver RUTs.
revoke select on public.profiles from anon, authenticated;
grant select (id, full_name, role, active, access_status) on public.profiles to authenticated;
