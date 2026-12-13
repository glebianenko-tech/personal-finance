-- Required reference data, independent of optional development seeds.
insert into public.currencies (code, name, symbol, decimal_places, is_active) values
  ('EUR', 'Евро', '€', 2, true),
  ('USD', 'Доллар США', '$', 2, true),
  ('RUB', 'Российский рубль', '₽', 2, true);
