-- Apply only to the dedicated Combustible-cmdic project.
create schema if not exists fuel_private;
revoke all on schema fuel_private from public, anon, authenticated;
grant usage on schema fuel_private to service_role;

select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'fuel_pin_pepper')
where not exists (select 1 from vault.secrets where name = 'fuel_pin_pepper');

create table fuel_private.credentials (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  pin_hash text not null,
  failures integer not null default 0 check (failures between 0 and 5),
  locked_until timestamptz
);
alter table fuel_private.credentials enable row level security;
create unique index profiles_unique_rut on public.profiles (upper(regexp_replace(rut, '[. -]', '', 'g'))) where rut is not null;

create function fuel_private.pin_material(p_user_id uuid, p_pin text) returns text
language sql security definer set search_path = '' as $$
  select encode(extensions.hmac(p_user_id::text || ':' || p_pin, decrypted_secret, 'sha256'), 'hex')
  from vault.decrypted_secrets where name = 'fuel_pin_pepper'
$$;
revoke all on function fuel_private.pin_material(uuid, text) from public, anon, authenticated;

create function fuel_private.set_pin(p_user_id uuid, p_pin text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_pin is null or p_pin !~ '^[0-9]{4}$' then
    raise exception 'La clave debe tener exactamente cuatro dígitos.';
  end if;
  insert into fuel_private.credentials (user_id, pin_hash)
  values (p_user_id, extensions.crypt(fuel_private.pin_material(p_user_id, p_pin), extensions.gen_salt('bf', 10)))
  on conflict (user_id) do update set pin_hash = excluded.pin_hash, failures = 0, locked_until = null;
end;
$$;

create function fuel_private.check_pin(p_rut text, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  target fuel_private.credentials%rowtype;
  login_email text;
  checked_at timestamptz;
begin
  if p_pin is null or p_pin !~ '^[0-9]{4}$' then
    return jsonb_build_object('status', 'invalid');
  end if;
  select c.* into target from fuel_private.credentials c
  join public.profiles p on p.id = c.user_id
  where upper(regexp_replace(p.rut, '[. -]', '', 'g')) = p_rut
    and p.rut is not null and p.active and p.access_status = 'approved'
  for update of c;
  if not found then
    return jsonb_build_object('status', 'invalid');
  end if;

  checked_at := clock_timestamp();
  if target.locked_until > checked_at then
    return jsonb_build_object('status', 'locked');
  end if;
  if target.locked_until is not null then
    target.failures := 0;
  end if;
  if extensions.crypt(fuel_private.pin_material(target.user_id, p_pin), target.pin_hash) = target.pin_hash then
    update fuel_private.credentials set failures = 0, locked_until = null where user_id = target.user_id;
    select email into login_email from auth.users where id = target.user_id;
    return jsonb_build_object('status', 'ok', 'email', login_email, 'user_id', target.user_id);
  end if;

  target.failures := target.failures + 1;
  update fuel_private.credentials
  set failures = target.failures,
      locked_until = case when target.failures = 5 then checked_at + interval '15 minutes' end
  where user_id = target.user_id;
  return jsonb_build_object('status', case when target.failures = 5 then 'locked' else 'invalid' end);
end;
$$;

create function fuel_private.provision_account(
  p_user_id uuid, p_name text, p_email text, p_role text, p_rut text, p_pin text, p_pending boolean
) returns void language plpgsql security invoker set search_path = '' as $$
begin
  if p_rut is null or p_rut !~ '^[0-9]{1,8}[0-9K]$' then
    raise exception 'RUT inválido.';
  end if;
  insert into public.profiles (id, full_name, role, active, access_status, rut)
  values (p_user_id, p_name, p_role, not p_pending, case when p_pending then 'pending' else 'approved' end, p_rut);
  perform fuel_private.set_pin(p_user_id, p_pin);
  if p_pending then
    insert into public.fuel_account_requests (user_id, full_name, email, requested_role)
    values (p_user_id, p_name, p_email, p_role);
  end if;
end;
$$;

create function public.fuel_set_pin(p_user_id uuid, p_pin text) returns void
language sql security invoker set search_path = '' as $$
  select fuel_private.set_pin(p_user_id, p_pin)
$$;
create function public.fuel_check_pin(p_rut text, p_pin text) returns jsonb
language sql security invoker set search_path = '' as $$
  select fuel_private.check_pin(p_rut, p_pin)
$$;
create function public.fuel_provision_account(
  p_user_id uuid, p_name text, p_email text, p_role text, p_rut text, p_pin text, p_pending boolean
) returns void language sql security invoker set search_path = '' as $$
  select fuel_private.provision_account(p_user_id, p_name, p_email, p_role, p_rut, p_pin, p_pending)
$$;

revoke all on function fuel_private.set_pin(uuid,text), fuel_private.check_pin(text,text),
  fuel_private.provision_account(uuid,text,text,text,text,text,boolean),
  public.fuel_set_pin(uuid,text), public.fuel_check_pin(text,text),
  public.fuel_provision_account(uuid,text,text,text,text,text,boolean) from public, anon, authenticated;
grant execute on function fuel_private.set_pin(uuid,text), fuel_private.check_pin(text,text),
  fuel_private.provision_account(uuid,text,text,text,text,text,boolean),
  public.fuel_set_pin(uuid,text), public.fuel_check_pin(text,text),
  public.fuel_provision_account(uuid,text,text,text,text,text,boolean) to service_role;

