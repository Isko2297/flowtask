-- FlowTask database for Supabase
-- Run this whole script in Supabase SQL Editor.

create extension if not exists pgcrypto;

create table if not exists public.people (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  email text,
  created_at timestamptz not null default now()
);

create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 140),
  description text default '',
  due_date date not null default current_date,
  status text not null default 'todo' check (status in ('todo','in_progress','done')),
  progress integer not null default 0 check (progress between 0 and 100),
  assignee_id uuid references public.people(id) on delete set null,
  assignee_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  author_email text,
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);

create index if not exists tasks_user_status_idx on public.tasks(user_id,status);
create index if not exists tasks_user_due_idx on public.tasks(user_id,due_date);
create index if not exists comments_task_idx on public.comments(task_id,created_at);

-- updated_at trigger
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists tasks_set_updated_at on public.tasks;
create trigger tasks_set_updated_at
before update on public.tasks
for each row execute function public.set_updated_at();

-- RLS
alter table public.people enable row level security;
alter table public.tasks enable row level security;
alter table public.comments enable row level security;

drop policy if exists "people own rows" on public.people;
create policy "people own rows" on public.people
for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "tasks own rows" on public.tasks;
create policy "tasks own rows" on public.tasks
for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "comments own rows" on public.comments;
create policy "comments own rows" on public.comments
for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- Make Realtime send changes for these tables.
do $$
begin
  alter publication supabase_realtime add table public.tasks;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.comments;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.people;
exception when duplicate_object then null;
end $$;
