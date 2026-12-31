-- WhatsApp order alerts for shops: shown as "Coming soon" until the team switches it on. Nothing is charged or sent yet.

do $patch$
declare d text; old text := $t$('ordering_open', 'bool', null, null, null),$t$;
begin
  select pg_get_functiondef('app_private.setting_rule'::regproc) into strict d;
  if position(old in d) = 0 then raise exception 'not replaced: setting_rule'; end if;
  execute replace(d, old, old || $t$
    ('whatsapp_alerts_open', 'bool', null, null, null),$t$);
end $patch$;

insert into public.platform_settings (key, value, note)
  values ('whatsapp_alerts_open', 'false', 'Shops can ask to join WhatsApp order alerts. While it is off they see "Coming soon".')
  on conflict (key) do nothing;
