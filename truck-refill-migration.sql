alter table public.fuel_deliveries
  add column refill_source text,
  add constraint fuel_deliveries_refill_source_valid
    check (refill_source is null or char_length(btrim(refill_source)) between 1 and 120);

alter policy deliveries_insert_asset_qr on public.fuel_deliveries
with check (
  driver_id = (select auth.uid())
  and validation_method = 'asset_qr'
  and receipt_status = 'not_requested'
  and receiver_id is null
  and qr_token_id is null
  and exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.active and p.role in ('driver', 'admin')
  )
  and exists (
    select 1 from public.fuel_trucks t
    join public.equipment e on e.id = fuel_deliveries.equipment_id and e.active
    where t.id = fuel_deliveries.truck_id and t.active
      and (
        fuel_deliveries.refill_source is null
        or (e.category = 'CAMIÓN COMBUSTIBLE' and e.code = t.code)
      )
  )
);
