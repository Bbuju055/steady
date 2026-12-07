-- Pin the signup hook's search_path so a role can't shadow what it resolves.
-- The body references no tables, so an empty path changes nothing it does.
alter function public.hook_block_email_signups(jsonb) set search_path = '';
