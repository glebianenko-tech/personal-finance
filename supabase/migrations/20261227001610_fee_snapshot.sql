-- AR-016-04. payment_links locks the transfer, but attaching a fee does
-- not change that row. A frozen snapshot could miss the newly committed fee.
create or replace function pf_internal.reject_payment_fee() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform pf_internal.require_fresh_snapshot();
  if exists(select from public.transactions where parent_transaction_id is not null and
    (id=new.interest_transaction_id or parent_transaction_id=new.principal_transaction_id))
  then raise exception 'fee_in_payment' using errcode='23514',constraint='fee_in_payment'; end if;
  return null;
end $$;
