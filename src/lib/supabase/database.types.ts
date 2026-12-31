export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {

  "public": {
          Tables: {
            "accounts": {
                  Row: {
                    "archived_at": string | null,"created_at": string,"currency_code": string,"description": string | null,"id": string,"institution": string | null,"name": string,"type": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"created_at"?: string,"currency_code": string,"description"?: string | null,"id"?: string,"institution"?: string | null,"name": string,"type": string,"user_id": string
                  }
                  Update: {
                    "archived_at"?: string | null,"created_at"?: string,"currency_code"?: string,"description"?: string | null,"id"?: string,"institution"?: string | null,"name"?: string,"type"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "accounts_currency_code_fkey"
      columns: ["currency_code"]
isOneToOne: false
      referencedRelation: "currencies"
      referencedColumns: ["code"]
    },{
      foreignKeyName: "accounts_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"ai_usage": {
                  Row: {
                    "actual_cost_eur": number | null,"billing_period": string,"created_at": string,"id": string,"input_tokens": number,"model": string,"output_tokens": number,"provider": string,"reserved_cost_eur": number,"status": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "actual_cost_eur"?: number | null,"billing_period": string,"created_at"?: string,"id"?: string,"input_tokens": number,"model": string,"output_tokens": number,"provider": string,"reserved_cost_eur": number,"status": string,"user_id": string
                  }
                  Update: {
                    "actual_cost_eur"?: number | null,"billing_period"?: string,"created_at"?: string,"id"?: string,"input_tokens"?: number,"model"?: string,"output_tokens"?: number,"provider"?: string,"reserved_cost_eur"?: number,"status"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "ai_usage_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"audit_log": {
                  Row: {
                    "action": string,"created_at": string,"entity_id": string,"entity_type": string,"id": string,"new_data": Json | null,"old_data": Json | null,"request_id": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"created_at"?: string,"entity_id": string,"entity_type": string,"id"?: string,"new_data"?: Json | null,"old_data"?: Json | null,"request_id"?: string | null,"user_id": string
                  }
                  Update: {
                    "action"?: string,"created_at"?: string,"entity_id"?: string,"entity_type"?: string,"id"?: string,"new_data"?: Json | null,"old_data"?: Json | null,"request_id"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "audit_log_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "audit_log_user_id_request_id_fkey"
      columns: ["user_id","request_id"]
isOneToOne: false
      referencedRelation: "operation_requests"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"backup_history": {
                  Row: {
                    "checksum": string | null,"completed_at": string | null,"error_code": string | null,"id": string,"size_bytes": number | null,"started_at": string,"status": string,"storage_ref": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "checksum"?: string | null,"completed_at"?: string | null,"error_code"?: string | null,"id"?: string,"size_bytes"?: number | null,"started_at"?: string,"status": string,"storage_ref"?: string | null,"user_id": string
                  }
                  Update: {
                    "checksum"?: string | null,"completed_at"?: string | null,"error_code"?: string | null,"id"?: string,"size_bytes"?: number | null,"started_at"?: string,"status"?: string,"storage_ref"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "backup_history_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"categories": {
                  Row: {
                    "archived_at": string | null,"color": string | null,"icon": string | null,"id": string,"name": string,"parent_id": string | null,"type": string,"user_id": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "archived_at"?: string | null,"color"?: string | null,"icon"?: string | null,"id"?: string,"name": string,"parent_id"?: string | null,"type": string,"user_id": string,"version"?: number
                  }
                  Update: {
                    "archived_at"?: string | null,"color"?: string | null,"icon"?: string | null,"id"?: string,"name"?: string,"parent_id"?: string | null,"type"?: string,"user_id"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "categories_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "categories_user_id_parent_id_type_fkey"
      columns: ["user_id","parent_id","type"]
isOneToOne: false
      referencedRelation: "categories"
      referencedColumns: ["user_id","id","type"]
    }
                  ]
                },"categorization_rules": {
                  Row: {
                    "account_id": string | null,"category_id": string | null,"created_at": string,"id": string,"is_active": boolean,"match_type": string,"pattern": string,"priority": number,"transaction_type": string,"updated_at": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "account_id"?: string | null,"category_id"?: string | null,"created_at"?: string,"id"?: string,"is_active"?: boolean,"match_type": string,"pattern": string,"priority"?: number,"transaction_type": string,"updated_at"?: string,"user_id": string
                  }
                  Update: {
                    "account_id"?: string | null,"category_id"?: string | null,"created_at"?: string,"id"?: string,"is_active"?: boolean,"match_type"?: string,"pattern"?: string,"priority"?: number,"transaction_type"?: string,"updated_at"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "categorization_rules_user_id_account_id_fkey"
      columns: ["user_id","account_id"]
isOneToOne: false
      referencedRelation: "accounts"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "categorization_rules_user_id_category_id_transaction_type_fkey"
      columns: ["user_id","category_id","transaction_type"]
isOneToOne: false
      referencedRelation: "categories"
      referencedColumns: ["user_id","id","type"]
    },{
      foreignKeyName: "categorization_rules_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"currencies": {
                  Row: {
                    "code": string,"decimal_places": number,"is_active": boolean,"name": string,"symbol": string
                  }
                  ComputedFields: never
                  Insert: {
                    "code": string,"decimal_places": number,"is_active"?: boolean,"name": string,"symbol": string
                  }
                  Update: {
                    "code"?: string,"decimal_places"?: number,"is_active"?: boolean,"name"?: string,"symbol"?: string
                  }
                  Relationships: [

                  ]
                },"debt_payments": {
                  Row: {
                    "created_at": string,"debt_id": string,"id": string,"interest_transaction_id": string | null,"principal_transaction_id": string | null,"schedule_id": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"debt_id": string,"id"?: string,"interest_transaction_id"?: string | null,"principal_transaction_id"?: string | null,"schedule_id"?: string | null,"user_id": string
                  }
                  Update: {
                    "created_at"?: string,"debt_id"?: string,"id"?: string,"interest_transaction_id"?: string | null,"principal_transaction_id"?: string | null,"schedule_id"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "debt_payments_user_id_debt_id_fkey"
      columns: ["user_id","debt_id"]
isOneToOne: false
      referencedRelation: "debts"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "debt_payments_user_id_debt_id_schedule_id_fkey"
      columns: ["user_id","debt_id","schedule_id"]
isOneToOne: false
      referencedRelation: "debt_schedule"
      referencedColumns: ["user_id","debt_id","id"]
    },{
      foreignKeyName: "debt_payments_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "debt_payments_user_id_interest_transaction_id_fkey"
      columns: ["user_id","interest_transaction_id"]
isOneToOne: false
      referencedRelation: "transactions"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "debt_payments_user_id_principal_transaction_id_fkey"
      columns: ["user_id","principal_transaction_id"]
isOneToOne: false
      referencedRelation: "transactions"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"debt_schedule": {
                  Row: {
                    "cancelled_at": string | null,"debt_id": string,"due_date": string,"id": string,"planned_interest": number | null,"planned_principal": number | null,"planned_total": number,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "cancelled_at"?: string | null,"debt_id": string,"due_date": string,"id"?: string,"planned_interest"?: number | null,"planned_principal"?: number | null,"planned_total": number,"user_id": string
                  }
                  Update: {
                    "cancelled_at"?: string | null,"debt_id"?: string,"due_date"?: string,"id"?: string,"planned_interest"?: number | null,"planned_principal"?: number | null,"planned_total"?: number,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "debt_schedule_user_id_debt_id_fkey"
      columns: ["user_id","debt_id"]
isOneToOne: false
      referencedRelation: "debts"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "debt_schedule_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"debts": {
                  Row: {
                    "account_id": string,"closed_at": string | null,"counterparty": string,"due_date": string | null,"id": string,"interest_rate": number | null,"principal_amount": number,"start_date": string,"terms": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "account_id": string,"closed_at"?: string | null,"counterparty": string,"due_date"?: string | null,"id"?: string,"interest_rate"?: number | null,"principal_amount": number,"start_date": string,"terms"?: string | null,"user_id": string
                  }
                  Update: {
                    "account_id"?: string,"closed_at"?: string | null,"counterparty"?: string,"due_date"?: string | null,"id"?: string,"interest_rate"?: number | null,"principal_amount"?: number,"start_date"?: string,"terms"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "debts_user_id_account_id_fkey"
      columns: ["user_id","account_id"]
isOneToOne: false
      referencedRelation: "accounts"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "debts_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"exchange_rates": {
                  Row: {
                    "currency_code": string,"fetched_at": string,"id": string,"rate_date": string,"rate_to_eur": number,"source": string
                  }
                  ComputedFields: never
                  Insert: {
                    "currency_code": string,"fetched_at"?: string,"id"?: string,"rate_date": string,"rate_to_eur": number,"source": string
                  }
                  Update: {
                    "currency_code"?: string,"fetched_at"?: string,"id"?: string,"rate_date"?: string,"rate_to_eur"?: number,"source"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "exchange_rates_currency_code_fkey"
      columns: ["currency_code"]
isOneToOne: false
      referencedRelation: "currencies"
      referencedColumns: ["code"]
    }
                  ]
                },"notifications": {
                  Row: {
                    "debt_schedule_id": string,"delivered_at": string | null,"id": string,"read_at": string | null,"scheduled_at": string,"status": string,"type": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "debt_schedule_id": string,"delivered_at"?: string | null,"id"?: string,"read_at"?: string | null,"scheduled_at": string,"status": string,"type": string,"user_id": string
                  }
                  Update: {
                    "debt_schedule_id"?: string,"delivered_at"?: string | null,"id"?: string,"read_at"?: string | null,"scheduled_at"?: string,"status"?: string,"type"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "notifications_user_id_debt_schedule_id_fkey"
      columns: ["user_id","debt_schedule_id"]
isOneToOne: false
      referencedRelation: "debt_schedule"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "notifications_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"operation_requests": {
                  Row: {
                    "completed_at": string | null,"created_at": string,"id": string,"idempotency_key": string,"payload_hash": string,"request_family": string | null,"result": Json | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "completed_at"?: string | null,"created_at"?: string,"id"?: string,"idempotency_key": string,"payload_hash": string,"request_family"?: string | null,"result"?: Json | null,"user_id": string
                  }
                  Update: {
                    "completed_at"?: string | null,"created_at"?: string,"id"?: string,"idempotency_key"?: string,"payload_hash"?: string,"request_family"?: string | null,"result"?: Json | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "operation_requests_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"profiles": {
                  Row: {
                    "created_at": string,"display_name": string,"id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "created_at"?: string,"display_name": string,"id": string
                  }
                  Update: {
                    "created_at"?: string,"display_name"?: string,"id"?: string
                  }
                  Relationships: [

                  ]
                },"transactions": {
                  Row: {
                    "category_id": string | null,"created_at": string,"deleted_at": string | null,"deleted_with_parent": boolean,"description": string | null,"from_account_id": string | null,"from_amount": number | null,"from_amount_eur": number | null,"from_fx_rate_id": string | null,"fx_status": string,"id": string,"operation_date": string,"parent_transaction_id": string | null,"source": string,"to_account_id": string | null,"to_amount": number | null,"to_amount_eur": number | null,"to_fx_rate_id": string | null,"type": string,"updated_at": string,"user_id": string,"version": number
                  }
                  ComputedFields: never
                  Insert: {
                    "category_id"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"deleted_with_parent"?: boolean,"description"?: string | null,"from_account_id"?: string | null,"from_amount"?: number | null,"from_amount_eur"?: number | null,"from_fx_rate_id"?: string | null,"fx_status": string,"id"?: string,"operation_date": string,"parent_transaction_id"?: string | null,"source": string,"to_account_id"?: string | null,"to_amount"?: number | null,"to_amount_eur"?: number | null,"to_fx_rate_id"?: string | null,"type": string,"updated_at"?: string,"user_id": string,"version"?: number
                  }
                  Update: {
                    "category_id"?: string | null,"created_at"?: string,"deleted_at"?: string | null,"deleted_with_parent"?: boolean,"description"?: string | null,"from_account_id"?: string | null,"from_amount"?: number | null,"from_amount_eur"?: number | null,"from_fx_rate_id"?: string | null,"fx_status"?: string,"id"?: string,"operation_date"?: string,"parent_transaction_id"?: string | null,"source"?: string,"to_account_id"?: string | null,"to_amount"?: number | null,"to_amount_eur"?: number | null,"to_fx_rate_id"?: string | null,"type"?: string,"updated_at"?: string,"user_id"?: string,"version"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "fee_parent"
      columns: ["user_id","parent_transaction_id"]
isOneToOne: false
      referencedRelation: "transactions"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "transactions_from_fx_rate_id_fkey"
      columns: ["from_fx_rate_id"]
isOneToOne: false
      referencedRelation: "exchange_rates"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "transactions_to_fx_rate_id_fkey"
      columns: ["to_fx_rate_id"]
isOneToOne: false
      referencedRelation: "exchange_rates"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "transactions_user_id_category_id_type_fkey"
      columns: ["user_id","category_id","type"]
isOneToOne: false
      referencedRelation: "categories"
      referencedColumns: ["user_id","id","type"]
    },{
      foreignKeyName: "transactions_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "transactions_user_id_from_account_id_fkey"
      columns: ["user_id","from_account_id"]
isOneToOne: false
      referencedRelation: "accounts"
      referencedColumns: ["user_id","id"]
    },{
      foreignKeyName: "transactions_user_id_to_account_id_fkey"
      columns: ["user_id","to_account_id"]
isOneToOne: false
      referencedRelation: "accounts"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"user_settings": {
                  Row: {
                    "ai_monthly_limit_eur": number,"base_currency": string,"debt_reminder_days": number,"language": string,"notifications_enabled": boolean,"timezone": string,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "ai_monthly_limit_eur"?: number,"base_currency"?: string,"debt_reminder_days"?: number,"language"?: string,"notifications_enabled"?: boolean,"timezone"?: string,"user_id": string
                  }
                  Update: {
                    "ai_monthly_limit_eur"?: number,"base_currency"?: string,"debt_reminder_days"?: number,"language"?: string,"notifications_enabled"?: boolean,"timezone"?: string,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "user_settings_base_currency_fkey"
      columns: ["base_currency"]
isOneToOne: false
      referencedRelation: "currencies"
      referencedColumns: ["code"]
    },{
      foreignKeyName: "user_settings_user_id_fkey"
      columns: ["user_id"]
isOneToOne: true
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"vehicle_valuations": {
                  Row: {
                    "amount": number,"comment": string | null,"created_at": string,"currency_code": string,"id": string,"user_id": string,"valuation_date": string,"vehicle_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "amount": number,"comment"?: string | null,"created_at"?: string,"currency_code": string,"id"?: string,"user_id": string,"valuation_date": string,"vehicle_id": string
                  }
                  Update: {
                    "amount"?: number,"comment"?: string | null,"created_at"?: string,"currency_code"?: string,"id"?: string,"user_id"?: string,"valuation_date"?: string,"vehicle_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "vehicle_valuations_currency_code_fkey"
      columns: ["currency_code"]
isOneToOne: false
      referencedRelation: "currencies"
      referencedColumns: ["code"]
    },{
      foreignKeyName: "vehicle_valuations_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "vehicle_valuations_user_id_vehicle_id_fkey"
      columns: ["user_id","vehicle_id"]
isOneToOne: false
      referencedRelation: "vehicles"
      referencedColumns: ["user_id","id"]
    }
                  ]
                },"vehicles": {
                  Row: {
                    "acquired_on": string,"archived_at": string | null,"brand": string | null,"created_at": string,"id": string,"manufacture_year": number | null,"model": string | null,"name": string,"sold_transaction_id": string | null,"user_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "acquired_on": string,"archived_at"?: string | null,"brand"?: string | null,"created_at"?: string,"id"?: string,"manufacture_year"?: number | null,"model"?: string | null,"name": string,"sold_transaction_id"?: string | null,"user_id": string
                  }
                  Update: {
                    "acquired_on"?: string,"archived_at"?: string | null,"brand"?: string | null,"created_at"?: string,"id"?: string,"manufacture_year"?: number | null,"model"?: string | null,"name"?: string,"sold_transaction_id"?: string | null,"user_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "vehicles_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "vehicles_user_id_sold_transaction_id_fkey"
      columns: ["user_id","sold_transaction_id"]
isOneToOne: false
      referencedRelation: "transactions"
      referencedColumns: ["user_id","id"]
    }
                  ]
                }
          }
          Views: {
            [_ in never]: never
          }
          Functions: {
            "add_manual_rate":
{ Args: { "payload": Json,"request_key": string }; Returns: Json
                           },
"archive_account":
{ Args: { "payload": Json,"request_key": string }; Returns: Json
                           },
"archive_category":
{ Args: { "payload": Json,"request_key": string }; Returns: Json
                           },
"claim_fx_run":
{ Args: { "run_id": string }; Returns: boolean
                           },
"complete_missing_fx":
{ Args: { "payload": Json,"request_key": string }; Returns: Json
                           },
"create_account":
{ Args: { "payload": Json,"request_key": string }; Returns: Json
                           },
"create_category":
{ Args: { "payload": Json,"request_key": string }; Returns: Json
                           },
"create_transaction":
{ Args: { "payload": Json,"request_key": string }; Returns: Json
                           },
"finish_fx_run":
{ Args: { "body": string,"failure": string,"run_id": string }; Returns: string
                           },
"initialize_categories":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"preview_reconciliation":
{ Args: { "payload": Json }; Returns: Json
                           },
"read_account_overview":
{ Args: { "account_id"?: string }; Returns: Json
                           },
"read_accounts":
{ Args: { "account_id"?: string }; Returns: Json
                           },
"read_history":
{ Args: { "account_filter"?: string,"category_filter"?: string,"cursor_date"?: string,"cursor_id"?: string,"cursor_time"?: string,"deletion"?: string,"end_date"?: string,"kind"?: string,"search_text"?: string,"start_date"?: string }; Returns: Json
                           },
"read_pending_fx":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"read_transaction":
{ Args: { "payload": Json }; Returns: Json
                           },
"resolve_command":
{ Args: { "payload": Json,"request_key": string }; Returns: Json
                           },
"resolve_transaction":
{ Args: { "payload": Json,"request_key": string }; Returns: Json
                           },
"restore_category":
{ Args: { "payload": Json,"request_key": string }; Returns: Json
                           },
"update_account":
{ Args: { "payload": Json,"request_key": string }; Returns: Json
                           },
"update_category":
{ Args: { "payload": Json,"request_key": string }; Returns: Json
                           }
          }
          Enums: {
            [_ in never]: never
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {

          }
        }
} as const
