-- جدول الطلبة (الرقم القومي هو المفتاح)
create table if not exists public.students (
  national_id text primary key,
  name text not null,
  paid boolean not null default false,
  gender text
);

-- الجدول مقفول: مفيش حد يقدر يقراه من التطبيق مباشرة
alter table public.students enable row level security;

-- توحيد شكل الاسم العربي عشان الفروق الصغيرة (أ/ا، ة/ه، ى/ي، مسافات) ما تبوّظش المطابقة
create or replace function public.norm_ar(t text) returns text
language sql immutable as $$
  select btrim(regexp_replace(
    translate(regexp_replace(coalesce(t, ''), '[\u064B-\u0652\u0640]', '', 'g'),
              'أإآٱىة', 'اااايه'),
    '\s+', ' ', 'g'))
$$;

-- التحقق من الطالب: بيرجّع حالة بس (من غير ما يكشف أي بيانات تانية)
create or replace function public.check_student(p_nid text, p_name text)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.students%rowtype;
  nid text;
begin
  nid := translate(coalesce(p_nid, ''), '٠١٢٣٤٥٦٧٨٩', '0123456789');
  nid := regexp_replace(nid, '\D', '', 'g');
  select * into r from public.students where national_id = nid;
  if not found or public.norm_ar(r.name) <> public.norm_ar(p_name) then
    return json_build_object('status', 'invalid');
  end if;
  if not r.paid then
    return json_build_object('status', 'unpaid');
  end if;
  return json_build_object('status', 'ok', 'name', r.name, 'gender', coalesce(r.gender, ''));
end
$$;

grant execute on function public.check_student(text, text) to anon, authenticated;

-- ===== مسؤولو التطبيق (بالاسم + كلمة مرور) =====
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.admins (
  name text primary key,
  pass text            -- فاضي لحد ما صاحب الاسم يحدده أول مرة يدخل
);
alter table public.admins enable row level security;

-- محاولات الدخول الغلط (للحماية من التخمين)
create table if not exists public.admin_fails (
  name_norm text not null,
  at timestamptz not null default now()
);
alter table public.admin_fails enable row level security;

-- المسؤولين الاتنين (كلمة المرور بتتحدد أول مرة يدخلوا)
insert into public.admins(name) values ('رحمة خالد'), ('ابراهيم الشاذلي') on conflict (name) do nothing;

-- أي كلمة مرور بتتكتب في الجدول بتتشفّر لوحدها (مفيش حد يشوفها بعد كده)
create or replace function public.hash_admin_pass() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  if new.pass is not null and new.pass !~ '^\$2[abxy]\$' then
    new.pass := extensions.crypt(new.pass, extensions.gen_salt('bf'));
  end if;
  return new;
end
$$;

drop trigger if exists admins_hash on public.admins;
create trigger admins_hash before insert or update on public.admins
for each row execute function public.hash_admin_pass();

-- التحقق من المسؤول: اسم + كلمة مرور، ويتقفل 15 دقيقة بعد 5 محاولات غلط
create or replace function public.check_admin(p_name text, p_pass text)
returns json
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  a public.admins%rowtype;
  n text;
begin
  n := public.norm_ar(p_name);
  delete from public.admin_fails where at < now() - interval '1 day';
  if (select count(*) from public.admin_fails
        where name_norm = n and at > now() - interval '15 minutes') >= 5 then
    return json_build_object('status', 'locked');
  end if;
  select * into a from public.admins
   where n = public.norm_ar(name) or n like public.norm_ar(name) || ' %'
   limit 1;
  if found and a.pass is null then
    -- أول دخول: كلمة المرور اللي اتكتبت دلوقتي هي اللي بتتحفظ
    if length(coalesce(p_pass, '')) < 6 then
      return json_build_object('status', 'weak');
    end if;
    update public.admins set pass = p_pass where name = a.name;
    delete from public.admin_fails where name_norm = n;
    return json_build_object('status', 'ok', 'name', p_name, 'first', true);
  end if;
  if not found or extensions.crypt(coalesce(p_pass, ''), a.pass) <> a.pass then
    insert into public.admin_fails(name_norm) values (n);
    return json_build_object('status', 'invalid');
  end if;
  delete from public.admin_fails where name_norm = n;
  return json_build_object('status', 'ok', 'name', p_name);
end
$$;

grant execute on function public.check_admin(text, text) to anon, authenticated;
