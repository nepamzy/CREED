-- LOCAL DEVELOPMENT ONLY
update public.platform_settings set value = 'true'::jsonb where key = 'mock_payments_enabled';
