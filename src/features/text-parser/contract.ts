export type Intent = 'expense'|'income'|'transfer'|'exchange'
export type Currency = 'EUR'|'USD'|'RUB'
export type Amount = string & {readonly __positiveDecimal:unique symbol}
export type Money = Readonly<{amount:Amount; currency:Currency; currencySource?:'dollar_assumption'}>
export type Mention = Readonly<{text:string; start:number; end:number}>
export type ParseContext = Readonly<{today:string; timeZone:'Europe/Nicosia'}>
export type DateField = Readonly<{value:string; source:'absolute'|'relative'|'default'}>
type Common = Readonly<{date:DateField; description?:string; account:Mention; money:Money}>
export type Complete = Common & (
  | Readonly<{intent:'expense'|'income'; category:Mention}>
  | Readonly<{intent:'transfer'; destinationAccount:Mention}>
  | Readonly<{intent:'exchange'; destinationAccount:Mention; destinationMoney:Money}>
)
export type PartialFields = Readonly<{
  intent?:Intent; date?:DateField; description?:string
  account?:Mention; destinationAccount?:Mention; category?:Mention
  money?:Partial<Money>; destinationMoney?:Partial<Money>
}>
export type Missing = 'intent'|'amount'|'currency'|'account'|'category'|'destinationAccount'|
  'destinationAmount'|'destinationCurrency'
export type Ambiguity = 'missing_fields'|'multiple_intents'|'multiple_amounts'|'multiple_dates'|
  'multiple_accounts'|'multiple_categories'|'conflicting_currencies'|'unclear_direction'|
  'negation'|'unclear_description'|'factuality_unclear'|'future_date_conflict'|'unclear_quantity'
export type Invalid = 'empty_input'|'input_too_long'|'too_many_tokens'|'invalid_character'|
  'invalid_quoted_field'|'mention_too_long'|'description_too_long'|'too_many_dates'|'too_many_amounts'|
  'number_too_long'|'invalid_amount'|'zero_amount'|'negative_amount'|'amount_overflow'|'excess_precision'|
  'invalid_number_words'|'invalid_date'|'inconsistent_transfer'|'unrecognized_input'
export type Unsupported = 'debt'|'loan'|'repayment'|'interest'|'reconciliation'|'opening_balance'|
  'vehicle'|'scheduled_operation'|'lifecycle_action'|'multiple_operations'|'fee'|'unsupported_currency'|
  'unsupported_number_format'|'unsupported_date_format'|'non_transaction'|'unsupported_quote'|
  'informational_query'|'conditional_statement'|'hypothetical_statement'|'planned_operation'|
  'intended_operation'|'unit_price'
type NonEmpty<T> = readonly [T,...T[]]
type Failure = Readonly<{status:'invalid'; errors:NonEmpty<Invalid>}> |
  Readonly<{status:'unsupported'; reason:Unsupported}>
export type ParseResult = Failure |
  Readonly<{status:'ambiguous'; fields:PartialFields; missing:readonly Missing[]; reasons:NonEmpty<Ambiguity>}> |
  Readonly<{status:'recognized'; fields:Complete; resolution:'unresolved'}>

// Stop a bounded scan without returning a partially validated candidate.
export class Rejection {
  constructor(readonly result:Failure) {}
}
export function invalid(code:Invalid):never {
  throw new Rejection({status:'invalid',errors:[code]})
}
export function unsupported(reason:Unsupported):never {
  throw new Rejection({status:'unsupported',reason})
}
