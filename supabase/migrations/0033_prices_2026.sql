-- A small price rise: one-time walks rise a little more than plan walks, so plans stay the better deal.
-- 30-minute walk $28 -> $30 (plan $25 -> $27), second dog $8/$6 -> $10/$8; 15-minute check-in $20 -> $22
-- (plan $18 -> $19). The 60-minute walk is unchanged. Each price changes only if it still holds the old
-- seeded value, so a price the admin already edited is left alone. Booked visits keep their price.
do $$
declare
  v jsonb;
  pairs text[][] := array[
    array['walk30', 'oneOff', '2800', '3000'],
    array['walk30', 'recurring', '2500', '2700'],
    array['walk30', 'extraDogOneOff', '800', '1000'],
    array['walk30', 'extraDogRecurring', '600', '800'],
    array['checkin15', 'oneOff', '2000', '2200'],
    array['checkin15', 'recurring', '1800', '1900']
  ];
  p text[];
begin
  select value into v from public.config where key = 'prices' for update;
  if v is null then return; end if;
  foreach p slice 1 in array pairs loop
    if v #>> array[p[1], p[2]] = p[3] then
      v := jsonb_set(v, array[p[1], p[2]], to_jsonb(p[4]::int));
    end if;
  end loop;
  -- Drop-in visits read from the defaults unless the admin saved them; match the new walk price when present.
  if v #>> '{dropin30,oneOff}' = '2800' then v := jsonb_set(v, '{dropin30,oneOff}', '3000'); end if;
  if v #>> '{dropin30,recurring}' = '2800' then v := jsonb_set(v, '{dropin30,recurring}', '3000'); end if;
  update public.config set value = v, updated_at = now() where key = 'prices';
end $$;
