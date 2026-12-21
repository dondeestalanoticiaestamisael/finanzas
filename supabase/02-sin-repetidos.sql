-- Evita que un movimiento que se repite cada mes quede dos veces en el mismo mes
-- (por ejemplo, si la pagina se abre al tiempo en el celular y en el computador).
create unique index if not exists movimientos_recurrente_mes
  on public.movimientos (recurrente_id, (extract(year from fecha) * 100 + extract(month from fecha)))
  where recurrente_id is not null;
