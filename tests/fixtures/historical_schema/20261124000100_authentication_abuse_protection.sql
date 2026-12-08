begin;
set local lock_timeout = '5s';

alter table public.users add column session_version bigint not null default 1
    check (session_version > 0);

alter table public.messages add column tarvx_chat_dispatch_id uuid;
create unique index tarvx_chat_dispatch_once on public.messages (conversation_id, tarvx_chat_dispatch_id)
    where tarvx_chat_dispatch_id is not null;

create table public.tarvx_auth_windows (
    bucket text primary key,
    expires_at timestamptz not null,
    attempts integer not null check (attempts between 1 and 30)
);
create index tarvx_auth_windows_expiry on public.tarvx_auth_windows (expires_at);
alter table public.tarvx_auth_windows enable row level security;
revoke all on public.tarvx_auth_windows from public, anon, authenticated;

create function public.tarvx_auth_admit(p_kind text, p_client text, p_pair text)
returns jsonb language plpgsql set search_path = pg_catalog as $$
declare
    now_at timestamptz;
    client_bucket text;
    pair_bucket text;
    client_limit integer;
    blocked_until timestamptz;
    n_missing integer;
begin
    if p_kind is null or p_kind not in ('login', 'register')
        or p_client is null or p_client !~ '^[a-f0-9]{64}$'
        or (p_kind = 'login' and (p_pair is null or p_pair !~ '^[a-f0-9]{64}$')) then
        raise exception 'invalid auth scope';
    end if;
    perform pg_advisory_xact_lock(23462, 1);
    now_at := clock_timestamp();
    client_bucket := p_kind || ':' || p_client;
    pair_bucket := case when p_kind = 'login' then 'pair:' || p_pair end;
    client_limit := case when p_kind = 'login' then 30 else 10 end;
    delete from public.tarvx_auth_windows where expires_at <= now_at;
    select max(expires_at) into blocked_until from public.tarvx_auth_windows
        where (bucket = client_bucket and attempts >= client_limit)
           or (bucket = pair_bucket and attempts >= 5);
    if blocked_until is null then
        select (case when pair_bucket is null then 1 else 2 end) - count(*) into n_missing
            from public.tarvx_auth_windows where bucket in (client_bucket, pair_bucket);
        if n_missing > 0 and (select count(*) from public.tarvx_auth_windows) + n_missing > 8192 then
            select min(expires_at) into blocked_until from public.tarvx_auth_windows;
        end if;
    end if;
    if blocked_until is not null then
        return jsonb_build_object('allowed', false, 'retry_after',
            greatest(1, ceil(extract(epoch from blocked_until - now_at))::integer));
    end if;
    insert into public.tarvx_auth_windows as w (bucket, expires_at, attempts)
        select bucket, now_at + interval '15 minutes', 1
        from unnest(array[client_bucket, pair_bucket]) b(bucket) where bucket is not null
        on conflict (bucket) do update set attempts = w.attempts + 1;
    return jsonb_build_object('allowed', true);
end;
$$;
revoke all on function public.tarvx_auth_admit(text, text, text) from public, anon, authenticated;
grant execute on function public.tarvx_auth_admit(text, text, text) to service_role;
grant select, insert, update, delete on public.tarvx_auth_windows to service_role;

create table public.tarvx_ai_usage (
    user_id bigint not null,
    operation uuid not null,
    attempt text not null,
    provider text not null,
    model text not null,
    logical_chat boolean not null,
    dispatched_at timestamptz not null,
    primary key (user_id, operation, attempt)
);
create index tarvx_ai_usage_expiry on public.tarvx_ai_usage (dispatched_at);
create index tarvx_ai_usage_user_time on public.tarvx_ai_usage (user_id, dispatched_at);
create table public.tarvx_ai_leases (
    user_id bigint primary key,
    worker uuid not null,
    expires_at timestamptz not null
);
create index tarvx_ai_leases_expiry on public.tarvx_ai_leases (expires_at);
alter table public.tarvx_ai_usage enable row level security;
alter table public.tarvx_ai_leases enable row level security;
revoke all on public.tarvx_ai_usage, public.tarvx_ai_leases from public, anon, authenticated;
grant select, insert, update, delete on public.tarvx_ai_usage, public.tarvx_ai_leases to service_role;

-- p_budgets contains fixed-length seconds or a provider calendar timezone with a null duration.
-- The application supplies only validated, server-owned policies and operation IDs.
create function public.tarvx_ai_admit(
    p_uid bigint, p_operation uuid, p_worker uuid, p_attempt text, p_provider text,
    p_model text, p_logical boolean, p_budgets jsonb, p_preview boolean
) returns jsonb language plpgsql set search_path = pg_catalog as $$
declare
    now_at timestamptz;
    daily_start timestamptz;
    period_start timestamptz;
    retry_at timestamptz;
    logical_first boolean;
    rule jsonb;
    budget integer;
    seconds integer;
    zone text;
    reason text;
    stamps timestamptz[];
begin
    if p_uid is null or p_uid < 1 or p_operation is null or p_worker is null
       or p_attempt is null or length(p_attempt) not between 1 and 120
       or p_provider is null or p_provider not in ('gemini', 'groq', 'openrouter')
       or p_model is null or length(p_model) not between 1 and 120
       or p_logical is null or p_preview is null or p_budgets is null
       or jsonb_typeof(p_budgets) <> 'array' or jsonb_array_length(p_budgets) > 8 then
        raise exception 'invalid quota scope';
    end if;
    -- Serialize short database admissions, including cross-account provider limits.
    -- Never hold this lock while contacting a provider.
    if not p_preview then perform pg_advisory_xact_lock(23462, 2); end if;
    now_at := clock_timestamp();
    if not p_preview then
        delete from public.tarvx_ai_usage where dispatched_at <= now_at - interval '48 hours';
        delete from public.tarvx_ai_leases where expires_at <= now_at;
        if exists (select 1 from public.tarvx_ai_usage where user_id=p_uid and operation=p_operation and attempt=p_attempt) then
            return jsonb_build_object('allowed', false, 'reason', 'duplicate');
        end if;
    end if;
    select expires_at into retry_at from public.tarvx_ai_leases
        where user_id=p_uid and worker<>p_worker and expires_at>now_at;
    if retry_at is not null then
        return jsonb_build_object('allowed', false, 'reason', 'shared_busy', 'reset_at', retry_at);
    end if;
    logical_first := p_logical and not exists (
        select 1 from public.tarvx_ai_usage where user_id=p_uid and operation=p_operation and logical_chat
    );
    if logical_first then
        daily_start := date_trunc('day', now_at, 'Asia/Kolkata');
        select array_agg(dispatched_at order by dispatched_at desc) into stamps
            from public.tarvx_ai_usage where user_id=p_uid and logical_chat and dispatched_at>=daily_start;
        if cardinality(stamps)>=30 then
            return jsonb_build_object('allowed', false, 'reason', 'chat_day',
                'reset_at', daily_start + interval '24 hours');
        end if;
        select array_agg(dispatched_at order by dispatched_at desc) into stamps
            from public.tarvx_ai_usage where user_id=p_uid and logical_chat
                and dispatched_at>now_at-interval '60 seconds';
        if cardinality(stamps)>=3 then
            return jsonb_build_object('allowed', false, 'reason', 'chat_minute',
                'reset_at', stamps[3]+interval '60 seconds');
        end if;
    end if;
    for rule in select value from jsonb_array_elements(p_budgets) loop
        seconds := (rule->>'seconds')::integer;
        zone := rule->>'zone';
        budget := (rule->>'limit')::integer;
        reason := rule->>'reason';
        if budget is null or budget not between 1 and 100000 or reason is null
           or (seconds is not null and seconds not in (60, 86400))
           or (seconds is null and (zone is null or zone <> 'America/Los_Angeles')) then
            raise exception 'invalid provider budget';
        end if;
        period_start := case when seconds is null then date_trunc('day', now_at, zone)
            else now_at-make_interval(secs => seconds) end;
        select array_agg(dispatched_at order by dispatched_at desc) into stamps
            from public.tarvx_ai_usage where provider=p_provider and dispatched_at>=period_start
                and (seconds is null or dispatched_at>period_start)
                and (rule->>'scope' <> 'user' or user_id=p_uid)
                and (rule->>'scope' <> 'model' or model=p_model);
        if cardinality(stamps)>=budget then
            retry_at := case when seconds is null
                then (date_trunc('day', now_at at time zone zone) + interval '1 day') at time zone zone
                else stamps[budget]+make_interval(secs => seconds) end;
            return jsonb_build_object('allowed', false, 'reason', reason, 'reset_at', retry_at);
        end if;
    end loop;
    if not p_preview then
        -- Longer than the hosted function's entire 300-second lifetime, including
        -- a worker lost mid-call. A worker can release only its own lease.
        insert into public.tarvx_ai_leases (user_id, worker, expires_at)
            values (p_uid, p_worker, now_at+interval '6 minutes')
            on conflict (user_id) do update set worker=excluded.worker, expires_at=excluded.expires_at;
        insert into public.tarvx_ai_usage values (
            p_uid, p_operation, p_attempt, p_provider, p_model, logical_first, now_at
        );
    end if;
    return jsonb_build_object('allowed', true);
end;
$$;
create function public.tarvx_ai_availability(p_uid bigint, p_operation uuid, p_worker uuid, p_models jsonb)
returns jsonb language sql set search_path = pg_catalog as $$
    select coalesce(jsonb_object_agg(model, public.tarvx_ai_admit(
        p_uid, p_operation, p_worker, model, provider, model, true, budgets, true
    )), '{}'::jsonb)
    from jsonb_to_recordset(p_models) as m(model text, provider text, budgets jsonb);
$$;
revoke all on function public.tarvx_ai_availability(bigint, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.tarvx_ai_availability(bigint, uuid, uuid, jsonb) to service_role;

create function public.tarvx_ai_release(p_uid bigint, p_worker uuid)
returns void language sql set search_path = pg_catalog as $$
    delete from public.tarvx_ai_leases where user_id=p_uid and worker=p_worker;
$$;
revoke all on function public.tarvx_ai_admit(bigint, uuid, uuid, text, text, text, boolean, jsonb, boolean) from public, anon, authenticated;
revoke all on function public.tarvx_ai_release(bigint, uuid) from public, anon, authenticated;
grant execute on function public.tarvx_ai_admit(bigint, uuid, uuid, text, text, text, boolean, jsonb, boolean) to service_role;
grant execute on function public.tarvx_ai_release(bigint, uuid) to service_role;

-- Remove only the undispatched, still-owned pending prompt. For first send,
-- preserve a receipt fence separately so an ambiguous response cannot replay it.
create table public.tarvx_rejected_first_sends (
    user_id bigint not null,
    request_id uuid not null,
    expires_at timestamptz not null,
    primary key (user_id, request_id)
);
create index tarvx_rejected_first_sends_expiry on public.tarvx_rejected_first_sends (expires_at);
alter table public.tarvx_rejected_first_sends enable row level security;
revoke all on public.tarvx_rejected_first_sends from public, anon, authenticated;
grant select, insert, delete on public.tarvx_rejected_first_sends to service_role;

create function public.tarvx_write_first_send(p_uid bigint, p_receipt uuid, p_creation jsonb)
returns jsonb language plpgsql set search_path = pg_catalog as $$
declare
    saved public.conversations%rowtype;
begin
    if p_uid is null or p_uid < 1 or p_receipt is null then
        raise exception 'invalid receipt';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('tarvx-first:' || p_uid || ':' || p_receipt, 0));
    if exists (select 1 from public.conversations where user_id=p_uid and new_chat_request_id=p_receipt) then
        return jsonb_build_object('state','duplicate');
    end if;
    if exists (select 1 from public.tarvx_rejected_first_sends where user_id=p_uid and request_id=p_receipt
               and expires_at>clock_timestamp()) then
        return jsonb_build_object('state','rejected');
    end if;
    if p_creation is null or p_creation='null'::jsonb then
        delete from public.tarvx_rejected_first_sends where expires_at<=clock_timestamp();
        insert into public.tarvx_rejected_first_sends values (p_uid, p_receipt, clock_timestamp()+interval '48 hours')
            on conflict do nothing;
        return jsonb_build_object('state','rejected');
    end if;
    insert into public.conversations (user_id, new_chat_request_id, title, model_id, fallback_mode, fallback_models)
        values (p_uid, p_receipt, p_creation->>'title', p_creation->>'model_id', p_creation->>'fallback_mode',
                p_creation->'fallback_models') returning * into saved;
    return jsonb_build_object('state','created', 'id',saved.id,'title',saved.title);
end;
$$;
revoke all on function public.tarvx_write_first_send(bigint, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.tarvx_write_first_send(bigint, uuid, jsonb) to service_role;

create function public.tarvx_discard_undispatched(
    p_uid bigint, p_cid bigint, p_pid bigint, p_new boolean, p_receipt uuid
) returns boolean language plpgsql set search_path = pg_catalog as $$
begin
    if p_receipt is not null then
        perform pg_advisory_xact_lock(hashtextextended('tarvx-first:' || p_uid || ':' || p_receipt, 0));
    end if;
    perform id from public.conversations where id=p_cid and user_id=p_uid for update;
    if not found then return false; end if;
    delete from public.messages where id=p_pid and conversation_id=p_cid and role='user' and status='pending';
    if not found then return false; end if;
    if p_new and not exists (select 1 from public.messages where conversation_id=p_cid) then
        if p_receipt is not null then
            delete from public.tarvx_rejected_first_sends where expires_at<=clock_timestamp();
            insert into public.tarvx_rejected_first_sends values (p_uid, p_receipt, clock_timestamp()+interval '48 hours')
                on conflict do nothing;
        end if;
        delete from public.conversations where id=p_cid and user_id=p_uid;
    end if;
    return true;
end;
$$;
revoke all on function public.tarvx_discard_undispatched(bigint, bigint, bigint, boolean, uuid) from public, anon, authenticated;
grant execute on function public.tarvx_discard_undispatched(bigint, bigint, bigint, boolean, uuid) to service_role;

commit;
