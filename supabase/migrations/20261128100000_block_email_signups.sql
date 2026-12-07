-- Steady signs people up with Apple only. The email provider is on solely so the demo
-- account can sign in to the Claude connector's consent page. This before-user-created hook
-- refuses every new email signup, so turning the provider on doesn't open sign-ups to anyone.
--
-- Enable it in the dashboard: Authentication > Hooks > Before User Created >
-- Postgres function public.hook_block_email_signups. Create the demo user first.

create or replace function public.hook_block_email_signups(event jsonb)
returns jsonb
language plpgsql
as $$
begin
  if event->'user'->'app_metadata'->>'provider' = 'email' then
    return jsonb_build_object(
      'error', jsonb_build_object('message', 'Steady accounts are created with Sign in with Apple.', 'http_code', 403)
    );
  end if;
  return '{}'::jsonb;
end;
$$;

grant execute on function public.hook_block_email_signups to supabase_auth_admin;
revoke execute on function public.hook_block_email_signups from authenticated, anon, public;
