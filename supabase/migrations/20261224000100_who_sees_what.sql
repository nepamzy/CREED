-- Who brings the order. A stranger at the door can say "I am from Creed"; with the first name, the vehicle and the plate the customer can tell.
-- Only the person who placed the order, and only while the order is with that rider. No surname, no phone number.
create function public.order_rider(p_order uuid) returns jsonb
language plpgsql stable security definer set search_path to '' as $$
declare v_actor uuid := (select auth.uid());
begin
  if v_actor is null then raise exception 'authentication required' using errcode = '28000'; end if;
  if not app_private.is_aal2() then raise exception 'MFA (aal2) required' using errcode = '42501'; end if;
  if not exists (select 1 from public.orders o where o.id = p_order and o.customer_id = v_actor) then raise exception 'forbidden' using errcode = '42501'; end if;
  return (select jsonb_build_object('name', split_part(btrim(r.full_name), ' ', 1), 'vehicle', r.vehicle_type, 'plate', r.plate)
            from public.delivery_assignments a join public.rider_profiles r on r.user_id = a.rider_id
           where a.order_id = p_order and a.status in ('accepted', 'picked_up', 'en_route') order by a.assignment_no desc limit 1);
end $$;
grant execute on function public.order_rider(uuid) to authenticated;

-- Only what a person needs. The customer keeps the own signature, not the rider's: whoever has the picture can practise it.
revoke select on public.handover_evidence from authenticated;
grant select (order_id, recipient_name, signature_png, signature_sha256, completed_at, capture_method, typed_text, evidence_kind, arrival_detected_at, confirmation_channel)
  on public.handover_evidence to authenticated;
-- What the team wrote down when it hid a review is for the team.
revoke select on public.reviews from authenticated;
grant select (id, order_id, vendor_id, customer_id, rating, comment, status, created_at) on public.reviews to authenticated;
