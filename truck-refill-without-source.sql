-- NULL identifies deliveries. An empty value identifies a petrolero load without a point.
-- Preserve previous non-empty values for history and older devices with queued loads.
alter table public.fuel_deliveries
  drop constraint fuel_deliveries_refill_source_valid,
  add constraint fuel_deliveries_refill_source_valid
    check (refill_source is null or refill_source = '' or char_length(btrim(refill_source)) between 1 and 120);
