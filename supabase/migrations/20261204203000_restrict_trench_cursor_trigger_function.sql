-- Trigger-only SECURITY DEFINER function; prevent direct calls from client roles.
revoke all on function public.trench_cursor_guard_and_audit() from public;
revoke all on function public.trench_cursor_guard_and_audit() from anon;
revoke all on function public.trench_cursor_guard_and_audit() from authenticated;
grant execute on function public.trench_cursor_guard_and_audit() to service_role;
