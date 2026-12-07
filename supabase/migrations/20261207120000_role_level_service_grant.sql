-- Fix: saving staff roles and editing roles failed with "Нет права изменять эти доступы".
-- 20261205220000_role_hierarchy revoked role_level() from everyone but never granted it
-- to service_role, which the server uses. Postgres checks EXECUTE on every function
-- mentioned in a statement, so supportos_rbac_change() hit insufficient_privilege even
-- for Creator, and supportos_prepare_account_action() reported it as "forbidden".
grant execute on function supportos_private.role_level(uuid) to service_role;
