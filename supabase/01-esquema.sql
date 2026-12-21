-- Esquema de Finanzas de Misael (Supabase / Postgres)
-- Cada fila pertenece a un usuario (user_id). Las reglas RLS hacen que cada
-- persona solo pueda ver y cambiar lo suyo. La clave publica del navegador
-- no puede leer nada sin iniciar sesion.

create table if not exists public.cuentas (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  nombre text not null check (length(trim(nombre)) > 0),
  saldo_inicial numeric(16,2) not null default 0,
  desde date not null default current_date,
  creado timestamptz not null default now()
);

create table if not exists public.clientes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  nombre text not null check (length(trim(nombre)) > 0),
  creado timestamptz not null default now(),
  unique (user_id, nombre)
);

create table if not exists public.recurrentes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  tipo text not null check (tipo in ('Ingreso','Gasto')),
  concepto text not null,
  categoria text not null,
  monto numeric(16,2) not null check (monto > 0),
  dia smallint not null check (dia between 1 and 31),
  cuenta uuid references public.cuentas(id) on delete set null,
  cliente text not null default '',
  desde text not null check (desde ~ '^\d{4}-\d{2}$'),
  omitir text[] not null default '{}',
  activo boolean not null default true,
  creado timestamptz not null default now()
);

create table if not exists public.movimientos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  tipo text not null check (tipo in ('Ingreso','Gasto')),
  concepto text not null,
  categoria text not null,
  monto numeric(16,2) not null check (monto > 0),
  fecha date not null,
  estado text not null default 'Pendiente' check (estado in ('Pendiente','Hecho')),
  cuenta uuid references public.cuentas(id) on delete set null,
  cliente text not null default '',
  nota text not null default '',
  recordar boolean not null default false,
  recurrente_id uuid references public.recurrentes(id) on delete set null,
  creado timestamptz not null default now(),
  actualizado timestamptz not null default now()
);

create table if not exists public.preferencias (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  ocultar boolean not null default false
);

create index if not exists movimientos_usuario_fecha on public.movimientos (user_id, fecha);
create index if not exists movimientos_recurrente on public.movimientos (recurrente_id);
create index if not exists cuentas_usuario on public.cuentas (user_id);
create index if not exists clientes_usuario on public.clientes (user_id);
create index if not exists recurrentes_usuario on public.recurrentes (user_id);

-- Fecha de ultima modificacion
create or replace function public.tocar_actualizado() returns trigger
language plpgsql set search_path = '' as $$
begin new.actualizado := now(); return new; end; $$;
drop trigger if exists movimientos_actualizado on public.movimientos;
create trigger movimientos_actualizado before update on public.movimientos
  for each row execute function public.tocar_actualizado();

-- Seguridad por fila: cada usuario solo ve y cambia lo suyo
do $$
declare t text;
begin
  foreach t in array array['cuentas','clientes','recurrentes','movimientos','preferencias'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "solo_lo_propio" on public.%I', t);
    execute format('create policy "solo_lo_propio" on public.%I for all to authenticated
      using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;
