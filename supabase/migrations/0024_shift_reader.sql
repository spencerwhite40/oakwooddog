-- 0024: a reader for whole shift rows after 0023 closed customer_price_cents.
-- Screens that load a whole row (`select s.*`) read this view instead of the table. It runs as the
-- caller (security_invoker), so row-level security on shifts still decides which rows they see, and the
-- price comes through shift_price_cents(), which answers only the household's owner, an admin or a server
-- step. A walker reading it gets null for the price. A migration that adds a column to shifts recreates
-- this view as well as granting the column.
do $$
declare cols text;
begin
  select string_agg('s.' || quote_ident(column_name), ', ' order by ordinal_position) into cols
    from information_schema.columns
   where table_schema = 'public' and table_name = 'shifts' and column_name <> 'customer_price_cents';
  execute format(
    'create view public.shift_rows with (security_invoker = true) as select %s, public.shift_price_cents(s.id) as customer_price_cents from public.shifts s',
    cols);
end $$;
grant select on public.shift_rows to authenticated, service_role;
