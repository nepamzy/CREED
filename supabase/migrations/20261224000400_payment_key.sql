-- Paystack turns Creed's key away: it was changed over there, or it may not do this. Nobody can pay, or no money can go back, until somebody
-- puts it right, so the owner hears about it at once. The app says what it wanted to do and what Paystack answered.
create function public.payment_key_refused(p_what text, p_answer text) returns void
language plpgsql security definer set search_path to '' as $$
declare v_wanted text := case p_what when 'pay' then 'take a payment' when 'refund' then 'send money back to a customer' when 'share' then 'set up the bank account of a shop' when 'bank' then 'look up a bank account' end;
begin
  if v_wanted is null then raise exception 'invalid_choice' using errcode = '22023'; end if;
  perform app_private.guard_report('payment_key', case p_what when 'bank' then 'warning' else 'danger' end, p_what, 'Paystack turns Creed''s key away',
    format('Creed wanted to %s, and Paystack answered: "%s". Open Paystack, go to API configuration and look at the key that Creed uses: is it still there, and may it do this? If you made a new key, put it into Vercel.', v_wanted, left(coalesce(nullif(btrim(p_answer), ''), 'no reason'), 200)),
    case p_what when 'refund' then 'No money was moved. Refunds that Creed sends by itself are tried again later.' else 'No money was moved.' end, '/admin/payments', interval '10 minutes');
end $$;
grant execute on function public.payment_key_refused(text, text) to service_role;
