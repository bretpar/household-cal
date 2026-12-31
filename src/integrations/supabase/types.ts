export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.15"
  }
  public: {
    Tables: {
      account_credential_remediations: {
        Row: {
          reason: string
          remediated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          reason?: string
          remediated_at?: string
          user_id: string
        }
        Update: {
          reason?: string
          remediated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      account_deletion_jobs: {
        Row: {
          attempt_id: string | null
          attempts: number
          attempts_before_requeue: number | null
          ban_provenance: string | null
          completed_at: string | null
          created_at: string
          deletion_ban_applied_at: string | null
          deletion_ban_expires_at: string | null
          error_before_requeue: string | null
          google_revoke_failures: number
          last_error: string | null
          last_requeued_at: string | null
          lease_expires_at: string | null
          personal_google_cleanup_attempt_id: string | null
          personal_google_cleanup_finished: boolean
          prior_banned_until: string | null
          requeue_count: number
          restoration_reason: string | null
          rolled_back_at: string | null
          sign_in_restored: boolean
          sign_in_restored_at: string | null
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          attempt_id?: string | null
          attempts?: number
          attempts_before_requeue?: number | null
          ban_provenance?: string | null
          completed_at?: string | null
          created_at?: string
          deletion_ban_applied_at?: string | null
          deletion_ban_expires_at?: string | null
          error_before_requeue?: string | null
          google_revoke_failures?: number
          last_error?: string | null
          last_requeued_at?: string | null
          lease_expires_at?: string | null
          personal_google_cleanup_attempt_id?: string | null
          personal_google_cleanup_finished?: boolean
          prior_banned_until?: string | null
          requeue_count?: number
          restoration_reason?: string | null
          rolled_back_at?: string | null
          sign_in_restored?: boolean
          sign_in_restored_at?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          attempt_id?: string | null
          attempts?: number
          attempts_before_requeue?: number | null
          ban_provenance?: string | null
          completed_at?: string | null
          created_at?: string
          deletion_ban_applied_at?: string | null
          deletion_ban_expires_at?: string | null
          error_before_requeue?: string | null
          google_revoke_failures?: number
          last_error?: string | null
          last_requeued_at?: string | null
          lease_expires_at?: string | null
          personal_google_cleanup_attempt_id?: string | null
          personal_google_cleanup_finished?: boolean
          prior_banned_until?: string | null
          requeue_count?: number
          restoration_reason?: string | null
          rolled_back_at?: string | null
          sign_in_restored?: boolean
          sign_in_restored_at?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      activities: {
        Row: {
          active: boolean
          created_at: string
          event_type: Database["public"]["Enums"]["event_type"]
          family_id: string
          id: string
          location: string | null
          name: string
          recurrence_rule: string | null
          schedule_label: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          created_at?: string
          event_type?: Database["public"]["Enums"]["event_type"]
          family_id: string
          id?: string
          location?: string | null
          name: string
          recurrence_rule?: string | null
          schedule_label?: string | null
          updated_at?: string
        }
        Update: {
          active?: boolean
          created_at?: string
          event_type?: Database["public"]["Enums"]["event_type"]
          family_id?: string
          id?: string
          location?: string | null
          name?: string
          recurrence_rule?: string | null
          schedule_label?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "activities_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      activity_members: {
        Row: {
          activity_id: string
          created_at: string
          family_member_id: string
        }
        ComputedFields: never
        Insert: {
          activity_id: string
          created_at?: string
          family_member_id: string
        }
        Update: {
          activity_id?: string
          created_at?: string
          family_member_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "activity_members_activity_id_fkey"
            columns: ["activity_id"]
            isOneToOne: false
            referencedRelation: "activities"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "activity_members_family_member_id_fkey"
            columns: ["family_member_id"]
            isOneToOne: false
            referencedRelation: "family_members"
            referencedColumns: ["id"]
          },
        ]
      }
      app_tour_states: {
        Row: {
          status: string
          tour_version: number
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          status: string
          tour_version: number
          updated_at?: string
          user_id: string
        }
        Update: {
          status?: string
          tour_version?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      apple_auth_tokens: {
        Row: {
          apple_sub: string
          encrypted_refresh_token: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          apple_sub: string
          encrypted_refresh_token: string
          updated_at?: string
          user_id: string
        }
        Update: {
          apple_sub?: string
          encrypted_refresh_token?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      apple_authorization_codes: {
        Row: {
          apple_sub: string
          attempts: number
          created_at: string
          encrypted_code: string
          expires_at: string
          last_error: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          apple_sub: string
          attempts?: number
          created_at?: string
          encrypted_code: string
          expires_at: string
          last_error?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          apple_sub?: string
          attempts?: number
          created_at?: string
          encrypted_code?: string
          expires_at?: string
          last_error?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      apple_token_revocations: {
        Row: {
          attempts: number
          created_at: string
          encrypted_refresh_token: string
          id: string
          last_error: string | null
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          created_at?: string
          encrypted_refresh_token: string
          id?: string
          last_error?: string | null
        }
        Update: {
          attempts?: number
          created_at?: string
          encrypted_refresh_token?: string
          id?: string
          last_error?: string | null
        }
        Relationships: []
      }
      auth_lookup_attempts: {
        Row: {
          bucket: string
          created_at: string
          id: number
        }
        ComputedFields: never
        Insert: {
          bucket: string
          created_at?: string
          id?: never
        }
        Update: {
          bucket?: string
          created_at?: string
          id?: never
        }
        Relationships: []
      }
      babysitter_access_calendars: {
        Row: {
          calendar_source_id: string
          created_at: string
          family_user_id: string
        }
        ComputedFields: never
        Insert: {
          calendar_source_id: string
          created_at?: string
          family_user_id: string
        }
        Update: {
          calendar_source_id?: string
          created_at?: string
          family_user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "babysitter_access_calendars_calendar_source_id_fkey"
            columns: ["calendar_source_id"]
            isOneToOne: false
            referencedRelation: "calendar_sources"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "babysitter_access_calendars_family_user_id_fkey"
            columns: ["family_user_id"]
            isOneToOne: false
            referencedRelation: "babysitter_access_profiles"
            referencedColumns: ["family_user_id"]
          },
        ]
      }
      babysitter_access_profiles: {
        Row: {
          calendar_editable: boolean
          created_at: string
          date_scope: Database["public"]["Enums"]["babysitter_date_scope"]
          family_id: string
          family_user_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          calendar_editable?: boolean
          created_at?: string
          date_scope?: Database["public"]["Enums"]["babysitter_date_scope"]
          family_id: string
          family_user_id: string
          updated_at?: string
        }
        Update: {
          calendar_editable?: boolean
          created_at?: string
          date_scope?: Database["public"]["Enums"]["babysitter_date_scope"]
          family_id?: string
          family_user_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "babysitter_access_profiles_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "babysitter_access_profiles_family_user_id_fkey"
            columns: ["family_user_id"]
            isOneToOne: true
            referencedRelation: "family_users"
            referencedColumns: ["id"]
          },
        ]
      }
      babysitter_coverage_settings: {
        Row: {
          buffer_after_minutes: number
          buffer_before_minutes: number
          family_id: string
          parent_one_label: string
          parent_one_source_id: string | null
          parent_two_label: string
          parent_two_source_id: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          buffer_after_minutes?: number
          buffer_before_minutes?: number
          family_id: string
          parent_one_label?: string
          parent_one_source_id?: string | null
          parent_two_label?: string
          parent_two_source_id?: string | null
          updated_at?: string
        }
        Update: {
          buffer_after_minutes?: number
          buffer_before_minutes?: number
          family_id?: string
          parent_one_label?: string
          parent_one_source_id?: string | null
          parent_two_label?: string
          parent_two_source_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "babysitter_coverage_settings_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: true
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "babysitter_coverage_settings_parent_one_source_id_fkey"
            columns: ["parent_one_source_id"]
            isOneToOne: false
            referencedRelation: "calendar_sources"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "babysitter_coverage_settings_parent_two_source_id_fkey"
            columns: ["parent_two_source_id"]
            isOneToOne: false
            referencedRelation: "calendar_sources"
            referencedColumns: ["id"]
          },
        ]
      }
      babysitter_schedule_drafts: {
        Row: {
          content: NonNullable<Json>
          family_id: string
          id: string
          month: string
          revision: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          content?: NonNullable<Json>
          family_id: string
          id?: string
          month: string
          revision?: number
          updated_at?: string
        }
        Update: {
          content?: NonNullable<Json>
          family_id?: string
          id?: string
          month?: string
          revision?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "babysitter_schedule_drafts_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      babysitter_schedule_publish_ops: {
        Row: {
          attempts: number
          created_at: string
          draft_id: string
          draft_revision: number
          draft_shift_id: string
          event_id: string | null
          family_id: string
          google_status: string
          id: string
          kind: string
          last_error: string | null
          op_key: string
          payload: NonNullable<Json>
          run_id: string | null
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          created_at?: string
          draft_id: string
          draft_revision: number
          draft_shift_id: string
          event_id?: string | null
          family_id: string
          google_status?: string
          id?: string
          kind: string
          last_error?: string | null
          op_key: string
          payload: NonNullable<Json>
          run_id?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          attempts?: number
          created_at?: string
          draft_id?: string
          draft_revision?: number
          draft_shift_id?: string
          event_id?: string | null
          family_id?: string
          google_status?: string
          id?: string
          kind?: string
          last_error?: string | null
          op_key?: string
          payload?: NonNullable<Json>
          run_id?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "babysitter_schedule_publish_ops_draft_id_fkey"
            columns: ["draft_id"]
            isOneToOne: false
            referencedRelation: "babysitter_schedule_drafts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "babysitter_schedule_publish_ops_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "babysitter_schedule_publish_ops_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "babysitter_schedule_publish_ops_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "babysitter_schedule_publish_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      babysitter_schedule_publish_previews: {
        Row: {
          created_at: string
          created_by: string
          draft_id: string
          draft_revision: number
          event_versions: NonNullable<Json>
          family_id: string
          id: string
          plan: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          draft_id: string
          draft_revision: number
          event_versions: NonNullable<Json>
          family_id: string
          id?: string
          plan: NonNullable<Json>
        }
        Update: {
          created_at?: string
          created_by?: string
          draft_id?: string
          draft_revision?: number
          event_versions?: NonNullable<Json>
          family_id?: string
          id?: string
          plan?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "babysitter_schedule_publish_previews_draft_id_fkey"
            columns: ["draft_id"]
            isOneToOne: false
            referencedRelation: "babysitter_schedule_drafts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "babysitter_schedule_publish_previews_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      babysitter_schedule_publish_runs: {
        Row: {
          completed_at: string | null
          created_at: string
          draft_id: string
          draft_revision: number
          family_id: string
          id: string
          month: string
          started_by: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          created_at?: string
          draft_id: string
          draft_revision: number
          family_id: string
          id?: string
          month: string
          started_by?: string | null
          status?: string
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          draft_id?: string
          draft_revision?: number
          family_id?: string
          id?: string
          month?: string
          started_by?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "babysitter_schedule_publish_runs_draft_id_fkey"
            columns: ["draft_id"]
            isOneToOne: false
            referencedRelation: "babysitter_schedule_drafts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "babysitter_schedule_publish_runs_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      babysitter_schedule_templates: {
        Row: {
          content: NonNullable<Json>
          family_id: string
          id: string
          name: string
          revision: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          content: NonNullable<Json>
          family_id: string
          id?: string
          name: string
          revision?: number
          updated_at?: string
        }
        Update: {
          content?: NonNullable<Json>
          family_id?: string
          id?: string
          name?: string
          revision?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "babysitter_schedule_templates_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      babysitter_shifts: {
        Row: {
          assignee_member_id: string | null
          assignee_name: string | null
          assignment: string
          created_at: string
          event_id: string
          family_id: string
          family_user_id: string | null
          id: string
        }
        ComputedFields: never
        Insert: {
          assignee_member_id?: string | null
          assignee_name?: string | null
          assignment?: string
          created_at?: string
          event_id: string
          family_id: string
          family_user_id?: string | null
          id?: string
        }
        Update: {
          assignee_member_id?: string | null
          assignee_name?: string | null
          assignment?: string
          created_at?: string
          event_id?: string
          family_id?: string
          family_user_id?: string | null
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "babysitter_shifts_assignee_member_id_fkey"
            columns: ["assignee_member_id"]
            isOneToOne: false
            referencedRelation: "family_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "babysitter_shifts_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "babysitter_shifts_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "babysitter_shifts_family_user_id_fkey"
            columns: ["family_user_id"]
            isOneToOne: false
            referencedRelation: "babysitter_access_profiles"
            referencedColumns: ["family_user_id"]
          },
        ]
      }
      calendar_sources: {
        Row: {
          active: boolean
          app_managed_calendar: boolean
          calendar_kind: string
          color: string | null
          created_at: string
          display_icon: string | null
          display_mode: Database["public"]["Enums"]["calendar_display_mode"]
          external_calendar_id: string | null
          family_id: string
          google_channel_expires_at: string | null
          google_channel_id: string | null
          google_channel_last_notified_at: string | null
          google_channel_resource_id: string | null
          google_sync_token: string | null
          google_time_zone: string | null
          id: string
          is_main: boolean
          last_synced_at: string | null
          name: string
          provider: Database["public"]["Enums"]["calendar_provider"]
          selectable_in_email: boolean
          sort_order: number
          subscription_member_id: string | null
          sync_error: string | null
          sync_failure_count: number
          sync_paused_at: string | null
          sync_status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          active?: boolean
          app_managed_calendar?: boolean
          calendar_kind?: string
          color?: string | null
          created_at?: string
          display_icon?: string | null
          display_mode?: Database["public"]["Enums"]["calendar_display_mode"]
          external_calendar_id?: string | null
          family_id: string
          google_channel_expires_at?: string | null
          google_channel_id?: string | null
          google_channel_last_notified_at?: string | null
          google_channel_resource_id?: string | null
          google_sync_token?: string | null
          google_time_zone?: string | null
          id?: string
          is_main?: boolean
          last_synced_at?: string | null
          name: string
          provider?: Database["public"]["Enums"]["calendar_provider"]
          selectable_in_email?: boolean
          sort_order?: number
          subscription_member_id?: string | null
          sync_error?: string | null
          sync_failure_count?: number
          sync_paused_at?: string | null
          sync_status?: string
          updated_at?: string
        }
        Update: {
          active?: boolean
          app_managed_calendar?: boolean
          calendar_kind?: string
          color?: string | null
          created_at?: string
          display_icon?: string | null
          display_mode?: Database["public"]["Enums"]["calendar_display_mode"]
          external_calendar_id?: string | null
          family_id?: string
          google_channel_expires_at?: string | null
          google_channel_id?: string | null
          google_channel_last_notified_at?: string | null
          google_channel_resource_id?: string | null
          google_sync_token?: string | null
          google_time_zone?: string | null
          id?: string
          is_main?: boolean
          last_synced_at?: string | null
          name?: string
          provider?: Database["public"]["Enums"]["calendar_provider"]
          selectable_in_email?: boolean
          sort_order?: number
          subscription_member_id?: string | null
          sync_error?: string | null
          sync_failure_count?: number
          sync_paused_at?: string | null
          sync_status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "calendar_sources_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "calendar_sources_subscription_member_id_fkey"
            columns: ["subscription_member_id"]
            isOneToOne: false
            referencedRelation: "family_members"
            referencedColumns: ["id"]
          },
        ]
      }
      caregiver_clients: {
        Row: {
          archived: boolean
          color: string
          created_at: string
          email: string | null
          id: string
          name: string
          timesheet_anchor: string | null
          timesheet_frequency: string | null
          timesheet_schedule_customized: boolean
          user_id: string
        }
        ComputedFields: never
        Insert: {
          archived?: boolean
          color?: string
          created_at?: string
          email?: string | null
          id?: string
          name: string
          timesheet_anchor?: string | null
          timesheet_frequency?: string | null
          timesheet_schedule_customized?: boolean
          user_id: string
        }
        Update: {
          archived?: boolean
          color?: string
          created_at?: string
          email?: string | null
          id?: string
          name?: string
          timesheet_anchor?: string | null
          timesheet_frequency?: string | null
          timesheet_schedule_customized?: boolean
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "caregiver_clients_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "caregiver_workspaces"
            referencedColumns: ["user_id"]
          },
        ]
      }
      caregiver_google_connections: {
        Row: {
          account_email: string | null
          calendar_id: string | null
          calendar_name: string | null
          connection_key_ciphertext: string
          last_error: string | null
          status: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          account_email?: string | null
          calendar_id?: string | null
          calendar_name?: string | null
          connection_key_ciphertext: string
          last_error?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          account_email?: string | null
          calendar_id?: string | null
          calendar_name?: string | null
          connection_key_ciphertext?: string
          last_error?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "caregiver_google_connections_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "caregiver_workspaces"
            referencedColumns: ["user_id"]
          },
        ]
      }
      caregiver_google_deliveries: {
        Row: {
          attempts: number
          calendar_id: string
          desired_action: string
          last_error: string | null
          lease_reconciliation_version: string | null
          lease_token: string | null
          lease_until: string | null
          reconciliation_version: string
          shift_id: string
          status: string
          updated_at: string
          user_id: string
          version: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          calendar_id: string
          desired_action?: string
          last_error?: string | null
          lease_reconciliation_version?: string | null
          lease_token?: string | null
          lease_until?: string | null
          reconciliation_version?: string
          shift_id: string
          status?: string
          updated_at?: string
          user_id: string
          version: string
        }
        Update: {
          attempts?: number
          calendar_id?: string
          desired_action?: string
          last_error?: string | null
          lease_reconciliation_version?: string | null
          lease_token?: string | null
          lease_until?: string | null
          reconciliation_version?: string
          shift_id?: string
          status?: string
          updated_at?: string
          user_id?: string
          version?: string
        }
        Relationships: [
          {
            foreignKeyName: "caregiver_google_deliveries_shift_id_fkey"
            columns: ["shift_id"]
            isOneToOne: false
            referencedRelation: "caregiver_work_shifts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "caregiver_google_deliveries_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "caregiver_workspaces"
            referencedColumns: ["user_id"]
          },
        ]
      }
      caregiver_google_oauth_attempts: {
        Row: {
          challenge: string
          code_ciphertext: string | null
          consumed_at: string | null
          expires_at: string
          id: string
          mode: string
          return_secret: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          challenge: string
          code_ciphertext?: string | null
          consumed_at?: string | null
          expires_at?: string
          id?: string
          mode: string
          return_secret: string
          user_id: string
        }
        Update: {
          challenge?: string
          code_ciphertext?: string | null
          consumed_at?: string | null
          expires_at?: string
          id?: string
          mode?: string
          return_secret?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "caregiver_google_oauth_attempts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "caregiver_workspaces"
            referencedColumns: ["user_id"]
          },
        ]
      }
      caregiver_shift_actuals: {
        Row: {
          actual_end: string
          actual_start: string
          client_id: string | null
          confirmed: boolean
          excluded: boolean
          note: string | null
          shift_id: string
          updated_at: string
          user_id: string
          work_date: string | null
        }
        ComputedFields: never
        Insert: {
          actual_end: string
          actual_start: string
          client_id?: string | null
          confirmed?: boolean
          excluded?: boolean
          note?: string | null
          shift_id: string
          updated_at?: string
          user_id: string
          work_date?: string | null
        }
        Update: {
          actual_end?: string
          actual_start?: string
          client_id?: string | null
          confirmed?: boolean
          excluded?: boolean
          note?: string | null
          shift_id?: string
          updated_at?: string
          user_id?: string
          work_date?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "caregiver_shift_actuals_shift_id_user_id_fkey"
            columns: ["shift_id", "user_id"]
            isOneToOne: false
            referencedRelation: "caregiver_work_shifts"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "caregiver_shift_actuals_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "caregiver_workspaces"
            referencedColumns: ["user_id"]
          },
        ]
      }
      caregiver_shift_series: {
        Row: {
          client_id: string
          end_at: string
          id: string
          notes: string | null
          start_at: string
          until_date: string | null
          user_id: string
          version: string
          weekdays: string[]
        }
        ComputedFields: never
        Insert: {
          client_id: string
          end_at: string
          id?: string
          notes?: string | null
          start_at: string
          until_date?: string | null
          user_id: string
          version?: string
          weekdays: string[]
        }
        Update: {
          client_id?: string
          end_at?: string
          id?: string
          notes?: string | null
          start_at?: string
          until_date?: string | null
          user_id?: string
          version?: string
          weekdays?: string[]
        }
        Relationships: [
          {
            foreignKeyName: "caregiver_shift_series_client_id_user_id_fkey"
            columns: ["client_id", "user_id"]
            isOneToOne: false
            referencedRelation: "caregiver_clients"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "caregiver_shift_series_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "caregiver_workspaces"
            referencedColumns: ["user_id"]
          },
        ]
      }
      caregiver_work_shifts: {
        Row: {
          client_id: string
          created_at: string
          deleted_at: string | null
          end_at: string
          id: string
          is_exception: boolean
          notes: string | null
          occurrence_date: string | null
          series_id: string | null
          start_at: string
          updated_at: string
          user_id: string
          version: string
        }
        ComputedFields: never
        Insert: {
          client_id: string
          created_at?: string
          deleted_at?: string | null
          end_at: string
          id?: string
          is_exception?: boolean
          notes?: string | null
          occurrence_date?: string | null
          series_id?: string | null
          start_at: string
          updated_at?: string
          user_id: string
          version?: string
        }
        Update: {
          client_id?: string
          created_at?: string
          deleted_at?: string | null
          end_at?: string
          id?: string
          is_exception?: boolean
          notes?: string | null
          occurrence_date?: string | null
          series_id?: string | null
          start_at?: string
          updated_at?: string
          user_id?: string
          version?: string
        }
        Relationships: [
          {
            foreignKeyName: "caregiver_shift_series_owner"
            columns: ["series_id", "user_id"]
            isOneToOne: false
            referencedRelation: "caregiver_shift_series"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "caregiver_work_shifts_client_id_user_id_fkey"
            columns: ["client_id", "user_id"]
            isOneToOne: false
            referencedRelation: "caregiver_clients"
            referencedColumns: ["id", "user_id"]
          },
          {
            foreignKeyName: "caregiver_work_shifts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "caregiver_workspaces"
            referencedColumns: ["user_id"]
          },
        ]
      }
      caregiver_workspaces: {
        Row: {
          created_at: string
          onboarding_finished_at: string | null
          timesheet_anchor: string
          timesheet_frequency: string
          timezone: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          onboarding_finished_at?: string | null
          timesheet_anchor?: string
          timesheet_frequency?: string
          timezone?: string
          user_id: string
        }
        Update: {
          created_at?: string
          onboarding_finished_at?: string | null
          timesheet_anchor?: string
          timesheet_frequency?: string
          timezone?: string
          user_id?: string
        }
        Relationships: []
      }
      email_schedule_recipient_calendars: {
        Row: {
          calendar_source_id: string
          created_at: string
          recipient_id: string
        }
        ComputedFields: never
        Insert: {
          calendar_source_id: string
          created_at?: string
          recipient_id: string
        }
        Update: {
          calendar_source_id?: string
          created_at?: string
          recipient_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "email_schedule_recipient_calendars_calendar_source_id_fkey"
            columns: ["calendar_source_id"]
            isOneToOne: false
            referencedRelation: "calendar_sources"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_schedule_recipient_calendars_recipient_id_fkey"
            columns: ["recipient_id"]
            isOneToOne: false
            referencedRelation: "email_schedule_recipients"
            referencedColumns: ["id"]
          },
        ]
      }
      email_schedule_recipients: {
        Row: {
          content_mode: string
          created_at: string
          email: string
          family_id: string
          family_member_id: string | null
          id: string
          include_related_on_shift_days: boolean
          name: string
          schedule_id: string
          unsubscribe_token: string
          unsubscribed_at: string | null
          updated_at: string
          user_id: string | null
          weekdays: string[]
        }
        ComputedFields: never
        Insert: {
          content_mode?: string
          created_at?: string
          email: string
          family_id: string
          family_member_id?: string | null
          id?: string
          include_related_on_shift_days?: boolean
          name: string
          schedule_id: string
          unsubscribe_token?: string
          unsubscribed_at?: string | null
          updated_at?: string
          user_id?: string | null
          weekdays?: string[]
        }
        Update: {
          content_mode?: string
          created_at?: string
          email?: string
          family_id?: string
          family_member_id?: string | null
          id?: string
          include_related_on_shift_days?: boolean
          name?: string
          schedule_id?: string
          unsubscribe_token?: string
          unsubscribed_at?: string | null
          updated_at?: string
          user_id?: string | null
          weekdays?: string[]
        }
        Relationships: [
          {
            foreignKeyName: "email_schedule_recipients_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_schedule_recipients_family_member_id_fkey"
            columns: ["family_member_id"]
            isOneToOne: false
            referencedRelation: "family_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_schedule_recipients_schedule_id_fkey"
            columns: ["schedule_id"]
            isOneToOne: false
            referencedRelation: "email_schedules"
            referencedColumns: ["id"]
          },
        ]
      }
      email_schedules: {
        Row: {
          created_at: string
          created_by: string | null
          enabled: boolean
          family_id: string
          frequency: Database["public"]["Enums"]["email_summary_frequency"]
          id: string
          name: string
          send_time: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          enabled?: boolean
          family_id: string
          frequency?: Database["public"]["Enums"]["email_summary_frequency"]
          id?: string
          name: string
          send_time?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          enabled?: boolean
          family_id?: string
          frequency?: Database["public"]["Enums"]["email_summary_frequency"]
          id?: string
          name?: string
          send_time?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "email_schedules_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      email_summary_presyncs: {
        Row: {
          attempts: number
          completed_at: string | null
          created_at: string
          detail: string | null
          family_id: string
          id: string
          period_key: string
          schedule_id: string
          started_at: string
          status: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          completed_at?: string | null
          created_at?: string
          detail?: string | null
          family_id: string
          id?: string
          period_key: string
          schedule_id: string
          started_at?: string
          status?: string
        }
        Update: {
          attempts?: number
          completed_at?: string | null
          created_at?: string
          detail?: string | null
          family_id?: string
          id?: string
          period_key?: string
          schedule_id?: string
          started_at?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "email_summary_presyncs_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_summary_presyncs_schedule_id_fkey"
            columns: ["schedule_id"]
            isOneToOne: false
            referencedRelation: "email_schedules"
            referencedColumns: ["id"]
          },
        ]
      }
      email_summary_sends: {
        Row: {
          created_at: string
          detail: string | null
          family_id: string
          id: string
          period_key: string
          recipient_id: string
          schedule_id: string
          status: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          detail?: string | null
          family_id: string
          id?: string
          period_key: string
          recipient_id: string
          schedule_id: string
          status?: string
        }
        Update: {
          created_at?: string
          detail?: string | null
          family_id?: string
          id?: string
          period_key?: string
          recipient_id?: string
          schedule_id?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "email_summary_sends_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_summary_sends_recipient_id_fkey"
            columns: ["recipient_id"]
            isOneToOne: false
            referencedRelation: "email_schedule_recipients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "email_summary_sends_schedule_id_fkey"
            columns: ["schedule_id"]
            isOneToOne: false
            referencedRelation: "email_schedules"
            referencedColumns: ["id"]
          },
        ]
      }
      event_babysitter_needs: {
        Row: {
          created_at: string
          event_id: string
          family_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          event_id: string
          family_id: string
        }
        Update: {
          created_at?: string
          event_id?: string
          family_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "event_babysitter_needs_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: true
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_babysitter_needs_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      event_categories: {
        Row: {
          color: string
          created_at: string
          family_id: string
          id: string
          name: string
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          color?: string
          created_at?: string
          family_id: string
          id?: string
          name: string
          sort_order?: number
          updated_at?: string
        }
        Update: {
          color?: string
          created_at?: string
          family_id?: string
          id?: string
          name?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "event_categories_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      event_members: {
        Row: {
          created_at: string
          event_id: string
          family_member_id: string
          weekdays: string[] | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          event_id: string
          family_member_id: string
          weekdays?: string[] | null
        }
        Update: {
          created_at?: string
          event_id?: string
          family_member_id?: string
          weekdays?: string[] | null
        }
        Relationships: [
          {
            foreignKeyName: "event_members_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_members_family_member_id_fkey"
            columns: ["family_member_id"]
            isOneToOne: false
            referencedRelation: "family_members"
            referencedColumns: ["id"]
          },
        ]
      }
      event_sync_links: {
        Row: {
          app_version: number
          branch_key: string
          calendar_source_id: string
          created_at: string
          dst_repair: Json | null
          event_id: string
          family_id: string
          google_etag: string | null
          google_event_id: string
          google_original_start: string | null
          google_recurring_event_id: string | null
          google_updated_at: string | null
          id: string
          last_pushed_at: string | null
          last_source: string
          sync_error: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          app_version?: number
          branch_key?: string
          calendar_source_id: string
          created_at?: string
          dst_repair?: Json | null
          event_id: string
          family_id: string
          google_etag?: string | null
          google_event_id: string
          google_original_start?: string | null
          google_recurring_event_id?: string | null
          google_updated_at?: string | null
          id?: string
          last_pushed_at?: string | null
          last_source?: string
          sync_error?: string | null
          updated_at?: string
        }
        Update: {
          app_version?: number
          branch_key?: string
          calendar_source_id?: string
          created_at?: string
          dst_repair?: Json | null
          event_id?: string
          family_id?: string
          google_etag?: string | null
          google_event_id?: string
          google_original_start?: string | null
          google_recurring_event_id?: string | null
          google_updated_at?: string | null
          id?: string
          last_pushed_at?: string | null
          last_source?: string
          sync_error?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "event_sync_links_calendar_source_id_fkey"
            columns: ["calendar_source_id"]
            isOneToOne: false
            referencedRelation: "calendar_sources"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_sync_links_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "event_sync_links_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      events: {
        Row: {
          all_day: boolean
          babysitter_needed: boolean
          calendar_source_id: string | null
          category_id: string | null
          created_at: string
          created_by: string | null
          end_at: string
          event_type: Database["public"]["Enums"]["event_type"]
          excluded_dates: string[]
          external_event_id: string | null
          external_recurring_event_id: string | null
          family_id: string
          id: string
          last_change_source: string
          location: string | null
          needs_family_assignment: boolean
          notes: string | null
          recurrence_rule: string | null
          recurrence_until: string | null
          split_from_date: string | null
          split_from_event_id: string | null
          start_at: string
          title: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          all_day?: boolean
          babysitter_needed?: boolean
          calendar_source_id?: string | null
          category_id?: string | null
          created_at?: string
          created_by?: string | null
          end_at: string
          event_type?: Database["public"]["Enums"]["event_type"]
          excluded_dates?: string[]
          external_event_id?: string | null
          external_recurring_event_id?: string | null
          family_id: string
          id?: string
          last_change_source?: string
          location?: string | null
          needs_family_assignment?: boolean
          notes?: string | null
          recurrence_rule?: string | null
          recurrence_until?: string | null
          split_from_date?: string | null
          split_from_event_id?: string | null
          start_at: string
          title: string
          updated_at?: string
        }
        Update: {
          all_day?: boolean
          babysitter_needed?: boolean
          calendar_source_id?: string | null
          category_id?: string | null
          created_at?: string
          created_by?: string | null
          end_at?: string
          event_type?: Database["public"]["Enums"]["event_type"]
          excluded_dates?: string[]
          external_event_id?: string | null
          external_recurring_event_id?: string | null
          family_id?: string
          id?: string
          last_change_source?: string
          location?: string | null
          needs_family_assignment?: boolean
          notes?: string | null
          recurrence_rule?: string | null
          recurrence_until?: string | null
          split_from_date?: string | null
          split_from_event_id?: string | null
          start_at?: string
          title?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "events_calendar_source_id_fkey"
            columns: ["calendar_source_id"]
            isOneToOne: false
            referencedRelation: "calendar_sources"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "events_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "event_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "events_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "events_split_from_event_id_fkey"
            columns: ["split_from_event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
        ]
      }
      families: {
        Row: {
          babysitter_calendar_source_id: string | null
          created_at: string
          created_by: string | null
          default_babysitter_family_user_id: string | null
          default_babysitter_member_id: string | null
          id: string
          include_google_event_initials: boolean
          name: string
          onboarding_finished_at: string | null
          timesheets_enabled: boolean
          timezone: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          babysitter_calendar_source_id?: string | null
          created_at?: string
          created_by?: string | null
          default_babysitter_family_user_id?: string | null
          default_babysitter_member_id?: string | null
          id?: string
          include_google_event_initials?: boolean
          name: string
          onboarding_finished_at?: string | null
          timesheets_enabled?: boolean
          timezone?: string
          updated_at?: string
        }
        Update: {
          babysitter_calendar_source_id?: string | null
          created_at?: string
          created_by?: string | null
          default_babysitter_family_user_id?: string | null
          default_babysitter_member_id?: string | null
          id?: string
          include_google_event_initials?: boolean
          name?: string
          onboarding_finished_at?: string | null
          timesheets_enabled?: boolean
          timezone?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "families_babysitter_calendar_source_id_fkey"
            columns: ["babysitter_calendar_source_id"]
            isOneToOne: false
            referencedRelation: "calendar_sources"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "families_default_babysitter_family_user_id_fkey"
            columns: ["default_babysitter_family_user_id"]
            isOneToOne: false
            referencedRelation: "babysitter_access_profiles"
            referencedColumns: ["family_user_id"]
          },
          {
            foreignKeyName: "families_default_babysitter_member_id_fkey"
            columns: ["default_babysitter_member_id"]
            isOneToOne: false
            referencedRelation: "family_members"
            referencedColumns: ["id"]
          },
        ]
      }
      family_invitations: {
        Row: {
          accepted_at: string | null
          accepted_by: string | null
          accepted_membership_id: string | null
          babysitter_calendar_ids: string[]
          babysitter_date_scope:
            | Database["public"]["Enums"]["babysitter_date_scope"]
            | null
          babysitter_family_member_id: string | null
          created_at: string
          email: string
          expires_at: string
          family_id: string
          family_member_id: string | null
          id: string
          invited_by: string | null
          is_babysitter: boolean
          role: Database["public"]["Enums"]["family_role"]
          status: Database["public"]["Enums"]["invitation_status"]
          token: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string | null
          accepted_by?: string | null
          accepted_membership_id?: string | null
          babysitter_calendar_ids?: string[]
          babysitter_date_scope?:
            | Database["public"]["Enums"]["babysitter_date_scope"]
            | null
          babysitter_family_member_id?: string | null
          created_at?: string
          email: string
          expires_at?: string
          family_id: string
          family_member_id?: string | null
          id?: string
          invited_by?: string | null
          is_babysitter?: boolean
          role?: Database["public"]["Enums"]["family_role"]
          status?: Database["public"]["Enums"]["invitation_status"]
          token?: string
          updated_at?: string
        }
        Update: {
          accepted_at?: string | null
          accepted_by?: string | null
          accepted_membership_id?: string | null
          babysitter_calendar_ids?: string[]
          babysitter_date_scope?:
            | Database["public"]["Enums"]["babysitter_date_scope"]
            | null
          babysitter_family_member_id?: string | null
          created_at?: string
          email?: string
          expires_at?: string
          family_id?: string
          family_member_id?: string | null
          id?: string
          invited_by?: string | null
          is_babysitter?: boolean
          role?: Database["public"]["Enums"]["family_role"]
          status?: Database["public"]["Enums"]["invitation_status"]
          token?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "family_invitations_babysitter_family_member_id_fkey"
            columns: ["babysitter_family_member_id"]
            isOneToOne: false
            referencedRelation: "family_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "family_invitations_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "family_invitations_family_member_id_fkey"
            columns: ["family_member_id"]
            isOneToOne: false
            referencedRelation: "family_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "family_invitations_member_same_family"
            columns: ["family_member_id", "family_id"]
            isOneToOne: false
            referencedRelation: "family_members"
            referencedColumns: ["id", "family_id"]
          },
        ]
      }
      family_members: {
        Row: {
          access: Database["public"]["Enums"]["member_access"]
          active: boolean
          caregiver_payment_type: string | null
          color: string
          created_at: string
          family_id: string
          id: string
          initial: string
          name: string
          onboarding_invite_email: string | null
          pto_enabled: boolean
          removed_at: string | null
          role: Database["public"]["Enums"]["member_role"]
          sick_time_enabled: boolean
          sort_order: number
          timesheet_emails_enabled: boolean
          timesheet_start_date: string | null
          timesheets_enabled: boolean
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          access?: Database["public"]["Enums"]["member_access"]
          active?: boolean
          caregiver_payment_type?: string | null
          color?: string
          created_at?: string
          family_id: string
          id?: string
          initial: string
          name: string
          onboarding_invite_email?: string | null
          pto_enabled?: boolean
          removed_at?: string | null
          role?: Database["public"]["Enums"]["member_role"]
          sick_time_enabled?: boolean
          sort_order?: number
          timesheet_emails_enabled?: boolean
          timesheet_start_date?: string | null
          timesheets_enabled?: boolean
          updated_at?: string
        }
        Update: {
          access?: Database["public"]["Enums"]["member_access"]
          active?: boolean
          caregiver_payment_type?: string | null
          color?: string
          created_at?: string
          family_id?: string
          id?: string
          initial?: string
          name?: string
          onboarding_invite_email?: string | null
          pto_enabled?: boolean
          removed_at?: string | null
          role?: Database["public"]["Enums"]["member_role"]
          sick_time_enabled?: boolean
          sort_order?: number
          timesheet_emails_enabled?: boolean
          timesheet_start_date?: string | null
          timesheets_enabled?: boolean
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "family_members_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      family_users: {
        Row: {
          created_at: string
          family_id: string
          family_member_id: string | null
          id: string
          role: Database["public"]["Enums"]["family_role"]
          selected_at: string | null
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          family_id: string
          family_member_id?: string | null
          id?: string
          role?: Database["public"]["Enums"]["family_role"]
          selected_at?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          family_id?: string
          family_member_id?: string | null
          id?: string
          role?: Database["public"]["Enums"]["family_role"]
          selected_at?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "family_users_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "family_users_family_member_id_fkey"
            columns: ["family_member_id"]
            isOneToOne: false
            referencedRelation: "family_members"
            referencedColumns: ["id"]
          },
        ]
      }
      google_connection_secrets: {
        Row: {
          connection_id: string
          connection_key_ciphertext: string
          created_at: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          connection_id: string
          connection_key_ciphertext: string
          created_at?: string
          updated_at?: string
        }
        Update: {
          connection_id?: string
          connection_key_ciphertext?: string
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "google_connection_secrets_connection_id_fkey"
            columns: ["connection_id"]
            isOneToOne: true
            referencedRelation: "google_connections"
            referencedColumns: ["id"]
          },
        ]
      }
      google_connections: {
        Row: {
          account_email: string
          connected_by: string | null
          created_at: string
          family_id: string
          google_account_id: string | null
          id: string
          last_error: string | null
          last_synced_at: string | null
          manual_sync_attempt_id: string | null
          manual_sync_error: string | null
          manual_sync_started_at: string | null
          status: string
          sync_runner_token: string | null
          sync_runner_until: string | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          account_email: string
          connected_by?: string | null
          created_at?: string
          family_id: string
          google_account_id?: string | null
          id?: string
          last_error?: string | null
          last_synced_at?: string | null
          manual_sync_attempt_id?: string | null
          manual_sync_error?: string | null
          manual_sync_started_at?: string | null
          status?: string
          sync_runner_token?: string | null
          sync_runner_until?: string | null
          updated_at?: string
        }
        Update: {
          account_email?: string
          connected_by?: string | null
          created_at?: string
          family_id?: string
          google_account_id?: string | null
          id?: string
          last_error?: string | null
          last_synced_at?: string | null
          manual_sync_attempt_id?: string | null
          manual_sync_error?: string | null
          manual_sync_started_at?: string | null
          status?: string
          sync_runner_token?: string | null
          sync_runner_until?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "google_connections_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      google_import_signals: {
        Row: {
          completed_at: string
          family_id: string
          id: string
          import_id: string
        }
        ComputedFields: never
        Insert: {
          completed_at: string
          family_id: string
          id?: string
          import_id: string
        }
        Update: {
          completed_at?: string
          family_id?: string
          id?: string
          import_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "google_import_signals_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: true
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      google_sync_attempts: {
        Row: {
          created_at: string
          error: string | null
          family_id: string
          finished_at: string | null
          id: string
          initial: boolean
          runs: number
          status: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          error?: string | null
          family_id: string
          finished_at?: string | null
          id: string
          initial?: boolean
          runs?: number
          status?: string
        }
        Update: {
          created_at?: string
          error?: string | null
          family_id?: string
          finished_at?: string | null
          id?: string
          initial?: boolean
          runs?: number
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "google_sync_attempts_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      google_sync_outbox: {
        Row: {
          attempts: number
          calendar_source_id: string | null
          created_at: string
          delivery_version: string
          event_id: string | null
          family_id: string
          google_event_id: string | null
          id: string
          kind: string
          last_error: string | null
          lease_token: string | null
          lease_until: string | null
          op_key: string
          payload: NonNullable<Json>
          status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          calendar_source_id?: string | null
          created_at?: string
          delivery_version?: string
          event_id?: string | null
          family_id: string
          google_event_id?: string | null
          id?: string
          kind: string
          last_error?: string | null
          lease_token?: string | null
          lease_until?: string | null
          op_key: string
          payload: NonNullable<Json>
          status?: string
          updated_at?: string
        }
        Update: {
          attempts?: number
          calendar_source_id?: string | null
          created_at?: string
          delivery_version?: string
          event_id?: string | null
          family_id?: string
          google_event_id?: string | null
          id?: string
          kind?: string
          last_error?: string | null
          lease_token?: string | null
          lease_until?: string | null
          op_key?: string
          payload?: NonNullable<Json>
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "google_sync_outbox_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      google_sync_requests: {
        Row: {
          attempt_id: string
          request_id: string
        }
        ComputedFields: never
        Insert: {
          attempt_id: string
          request_id: string
        }
        Update: {
          attempt_id?: string
          request_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "google_sync_requests_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: false
            referencedRelation: "google_sync_attempts"
            referencedColumns: ["id"]
          },
        ]
      }
      ics_subscription_secrets: {
        Row: {
          created_at: string
          source_id: string
          updated_at: string
          url_ciphertext: string
          url_hint: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          source_id: string
          updated_at?: string
          url_ciphertext: string
          url_hint: string
        }
        Update: {
          created_at?: string
          source_id?: string
          updated_at?: string
          url_ciphertext?: string
          url_hint?: string
        }
        Relationships: [
          {
            foreignKeyName: "ics_subscription_secrets_source_id_fkey"
            columns: ["source_id"]
            isOneToOne: true
            referencedRelation: "calendar_sources"
            referencedColumns: ["id"]
          },
        ]
      }
      native_auth_handoffs: {
        Row: {
          challenge: string
          code_expires_at: string | null
          code_hash: string | null
          completed_at: string | null
          consumed_at: string | null
          created_at: string
          expires_at: string
          id: string
          refresh_token_enc: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          challenge: string
          code_expires_at?: string | null
          code_hash?: string | null
          completed_at?: string | null
          consumed_at?: string | null
          created_at?: string
          expires_at: string
          id?: string
          refresh_token_enc?: string | null
          user_id?: string | null
        }
        Update: {
          challenge?: string
          code_expires_at?: string | null
          code_hash?: string | null
          completed_at?: string | null
          consumed_at?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          refresh_token_enc?: string | null
          user_id?: string | null
        }
        Relationships: []
      }
      onboarding_member_invites: {
        Row: {
          email: string
          family_id: string
          family_member_id: string
        }
        ComputedFields: never
        Insert: {
          email: string
          family_id: string
          family_member_id: string
        }
        Update: {
          email?: string
          family_id?: string
          family_member_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "onboarding_member_invites_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "onboarding_member_invites_family_member_id_fkey"
            columns: ["family_member_id"]
            isOneToOne: true
            referencedRelation: "family_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "onboarding_member_invites_same_family"
            columns: ["family_member_id", "family_id"]
            isOneToOne: false
            referencedRelation: "family_members"
            referencedColumns: ["id", "family_id"]
          },
        ]
      }
      profiles: {
        Row: {
          avatar_url: string | null
          created_at: string
          display_name: string | null
          id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          avatar_url?: string | null
          created_at?: string
          display_name?: string | null
          id: string
          updated_at?: string
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          display_name?: string | null
          id?: string
          updated_at?: string
        }
        Relationships: []
      }
      schedule_agreement_households: {
        Row: {
          family_id: string
        }
        ComputedFields: never
        Insert: {
          family_id: string
        }
        Update: {
          family_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "schedule_agreement_households_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: true
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      schedule_agreement_log: {
        Row: {
          actor_id: string
          agreement_id: string
          family_id: string
          month: string
          recorded_at: string
          request: NonNullable<Json>
          request_id: string
          seq: number
          state: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          agreement_id: string
          family_id: string
          month: string
          recorded_at?: string
          request: NonNullable<Json>
          request_id: string
          seq: number
          state: NonNullable<Json>
        }
        Update: {
          actor_id?: string
          agreement_id?: string
          family_id?: string
          month?: string
          recorded_at?: string
          request?: NonNullable<Json>
          request_id?: string
          seq?: number
          state?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "schedule_agreement_log_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      schedule_agreement_publications: {
        Row: {
          agreement_id: string
          available_at: string
          calendar_snapshot: Json | null
          family_id: string
          month: string
          run_id: string | null
          seq: number
          status: string
          token: string | null
        }
        ComputedFields: never
        Insert: {
          agreement_id: string
          available_at?: string
          calendar_snapshot?: Json | null
          family_id: string
          month: string
          run_id?: string | null
          seq: number
          status?: string
          token?: string | null
        }
        Update: {
          agreement_id?: string
          available_at?: string
          calendar_snapshot?: Json | null
          family_id?: string
          month?: string
          run_id?: string | null
          seq?: number
          status?: string
          token?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "schedule_agreement_publicatio_family_id_month_agreement_id_fkey"
            columns: ["family_id", "month", "agreement_id", "seq"]
            isOneToOne: false
            referencedRelation: "schedule_agreement_log"
            referencedColumns: ["family_id", "month", "agreement_id", "seq"]
          },
        ]
      }
      schedule_publish_qa_gates: {
        Row: {
          created_at: string
          enabled: boolean
          family_id: string
          note: string | null
          owner_user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          enabled?: boolean
          family_id: string
          note?: string | null
          owner_user_id: string
        }
        Update: {
          created_at?: string
          enabled?: boolean
          family_id?: string
          note?: string | null
          owner_user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "schedule_publish_qa_gates_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      schedule_review_drafts: {
        Row: {
          actor_id: string
          agreement_id: string
          content: NonNullable<Json>
          family_id: string
          month: string
          revision: number
          version: number
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          agreement_id: string
          content: NonNullable<Json>
          family_id: string
          month: string
          revision: number
          version: number
        }
        Update: {
          actor_id?: string
          agreement_id?: string
          content?: NonNullable<Json>
          family_id?: string
          month?: string
          revision?: number
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "schedule_review_drafts_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      scheduler_credentials: {
        Row: {
          name: string
          token: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          name: string
          token: string
          updated_at?: string
        }
        Update: {
          name?: string
          token?: string
          updated_at?: string
        }
        Relationships: []
      }
      scheduler_runs: {
        Row: {
          detail: string | null
          id: string
          job_name: string
          ran_at: string
          status: string
        }
        ComputedFields: never
        Insert: {
          detail?: string | null
          id?: string
          job_name: string
          ran_at?: string
          status: string
        }
        Update: {
          detail?: string | null
          id?: string
          job_name?: string
          ran_at?: string
          status?: string
        }
        Relationships: []
      }
      timesheet_entries: {
        Row: {
          actual_end: string
          actual_start: string
          actual_time_confirmed: boolean
          caregiver_actual_end: string | null
          caregiver_actual_start: string | null
          caregiver_note: string | null
          created_at: string
          event_id: string | null
          family_id: string
          id: string
          is_manual: boolean
          note: string | null
          occurrence_key: string | null
          owner_edited_at: string | null
          owner_edited_by: string | null
          paid_hours: number | null
          paid_note: string | null
          pto_hours: number
          schedule_conflict_at: string | null
          schedule_conflict_reason: string | null
          scheduled_end: string | null
          scheduled_start: string | null
          scheduled_title: string | null
          sick_hours: number
          timesheet_id: string
          updated_at: string
          work_date: string
        }
        ComputedFields: never
        Insert: {
          actual_end: string
          actual_start: string
          actual_time_confirmed?: boolean
          caregiver_actual_end?: string | null
          caregiver_actual_start?: string | null
          caregiver_note?: string | null
          created_at?: string
          event_id?: string | null
          family_id: string
          id?: string
          is_manual?: boolean
          note?: string | null
          occurrence_key?: string | null
          owner_edited_at?: string | null
          owner_edited_by?: string | null
          paid_hours?: number | null
          paid_note?: string | null
          pto_hours?: number
          schedule_conflict_at?: string | null
          schedule_conflict_reason?: string | null
          scheduled_end?: string | null
          scheduled_start?: string | null
          scheduled_title?: string | null
          sick_hours?: number
          timesheet_id: string
          updated_at?: string
          work_date: string
        }
        Update: {
          actual_end?: string
          actual_start?: string
          actual_time_confirmed?: boolean
          caregiver_actual_end?: string | null
          caregiver_actual_start?: string | null
          caregiver_note?: string | null
          created_at?: string
          event_id?: string | null
          family_id?: string
          id?: string
          is_manual?: boolean
          note?: string | null
          occurrence_key?: string | null
          owner_edited_at?: string | null
          owner_edited_by?: string | null
          paid_hours?: number | null
          paid_note?: string | null
          pto_hours?: number
          schedule_conflict_at?: string | null
          schedule_conflict_reason?: string | null
          scheduled_end?: string | null
          scheduled_start?: string | null
          scheduled_title?: string | null
          sick_hours?: number
          timesheet_id?: string
          updated_at?: string
          work_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "timesheet_entries_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: false
            referencedRelation: "events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "timesheet_entries_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "timesheet_entries_timesheet_id_fkey"
            columns: ["timesheet_id"]
            isOneToOne: false
            referencedRelation: "timesheets"
            referencedColumns: ["id"]
          },
        ]
      }
      timesheet_notifications: {
        Row: {
          created_at: string
          detail: string | null
          family_id: string
          family_member_id: string | null
          id: string
          kind: string
          recipient: string
          status: string
          timesheet_id: string | null
          updated_at: string
          version_key: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          detail?: string | null
          family_id: string
          family_member_id?: string | null
          id?: string
          kind: string
          recipient: string
          status?: string
          timesheet_id?: string | null
          updated_at?: string
          version_key: string
        }
        Update: {
          created_at?: string
          detail?: string | null
          family_id?: string
          family_member_id?: string | null
          id?: string
          kind?: string
          recipient?: string
          status?: string
          timesheet_id?: string | null
          updated_at?: string
          version_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "timesheet_notifications_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "timesheet_notifications_family_member_id_fkey"
            columns: ["family_member_id"]
            isOneToOne: false
            referencedRelation: "family_members"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "timesheet_notifications_timesheet_id_fkey"
            columns: ["timesheet_id"]
            isOneToOne: false
            referencedRelation: "timesheets"
            referencedColumns: ["id"]
          },
        ]
      }
      timesheet_reconcile_jobs: {
        Row: {
          attempts: number
          created_at: string
          family_id: string
          id: string
          last_error: string | null
          member_ids: string[]
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          created_at?: string
          family_id: string
          id?: string
          last_error?: string | null
          member_ids?: string[]
          updated_at?: string
        }
        Update: {
          attempts?: number
          created_at?: string
          family_id?: string
          id?: string
          last_error?: string | null
          member_ids?: string[]
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "timesheet_reconcile_jobs_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      timesheet_settings: {
        Row: {
          anchor_date: string
          created_at: string
          family_id: string
          frequency: string
          notify_approved: boolean
          notify_correction: boolean
          notify_owner_submit: boolean
          notify_ready: boolean
          notify_reminder: boolean
          semimonthly_first_end: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          anchor_date?: string
          created_at?: string
          family_id: string
          frequency?: string
          notify_approved?: boolean
          notify_correction?: boolean
          notify_owner_submit?: boolean
          notify_ready?: boolean
          notify_reminder?: boolean
          semimonthly_first_end?: number
          updated_at?: string
        }
        Update: {
          anchor_date?: string
          created_at?: string
          family_id?: string
          frequency?: string
          notify_approved?: boolean
          notify_correction?: boolean
          notify_owner_submit?: boolean
          notify_ready?: boolean
          notify_reminder?: boolean
          semimonthly_first_end?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "timesheet_settings_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: true
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
        ]
      }
      timesheets: {
        Row: {
          caregiver_name: string
          closed_at: string | null
          closed_by: string | null
          created_at: string
          family_id: string
          family_member_id: string
          id: string
          owner_edited_at: string | null
          owner_edited_by: string | null
          owner_managed: boolean
          parent_note: string | null
          period_end: string
          period_start: string
          reviewed_at: string | null
          reviewed_by: string | null
          snapshot: Json | null
          status: string
          submitted_at: string | null
          submitted_snapshot: Json | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          caregiver_name: string
          closed_at?: string | null
          closed_by?: string | null
          created_at?: string
          family_id: string
          family_member_id: string
          id?: string
          owner_edited_at?: string | null
          owner_edited_by?: string | null
          owner_managed?: boolean
          parent_note?: string | null
          period_end: string
          period_start: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          snapshot?: Json | null
          status?: string
          submitted_at?: string | null
          submitted_snapshot?: Json | null
          updated_at?: string
        }
        Update: {
          caregiver_name?: string
          closed_at?: string | null
          closed_by?: string | null
          created_at?: string
          family_id?: string
          family_member_id?: string
          id?: string
          owner_edited_at?: string | null
          owner_edited_by?: string | null
          owner_managed?: boolean
          parent_note?: string | null
          period_end?: string
          period_start?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          snapshot?: Json | null
          status?: string
          submitted_at?: string | null
          submitted_snapshot?: Json | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "timesheets_family_id_fkey"
            columns: ["family_id"]
            isOneToOne: false
            referencedRelation: "families"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "timesheets_family_member_id_fkey"
            columns: ["family_member_id"]
            isOneToOne: false
            referencedRelation: "family_members"
            referencedColumns: ["id"]
          },
        ]
      }
      user_preferences: {
        Row: {
          created_at: string
          default_calendar_view: string
          default_calendar_view_mobile: string | null
          updated_at: string
          user_id: string
          week_start: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          default_calendar_view?: string
          default_calendar_view_mobile?: string | null
          updated_at?: string
          user_id: string
          week_start?: number
        }
        Update: {
          created_at?: string
          default_calendar_view?: string
          default_calendar_view_mobile?: string | null
          updated_at?: string
          user_id?: string
          week_start?: number
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      accept_google_sync_attempt: {
        Args: {
          _attempt_id: string
          _callback_url: string
          _family_id: string
          _initial?: boolean
        }
        Returns: string
      }
      accept_household_invitation: {
        Args: { _invitation_id: string; _user_id: string }
        Returns: Json
      }
      account_deletion_blocked: { Args: { _user_id: string }; Returns: boolean }
      account_needs_remediation: {
        Args: { _user_id: string }
        Returns: boolean
      }
      agreement_calendar_snapshot: {
        Args: { fam: string; src: string }
        Returns: Json
      }
      append_schedule_agreement: {
        Args: {
          _actor: string
          _expected: number
          _request: Json
          _state: Json
        }
        Returns: Json
      }
      apply_schedule_publish_op: {
        Args: {
          _caller: string
          _draft: string
          _family: string
          _op: Json
          _revision: number
          _run: string
          _shift: Json
          _source: string
          _timezone: string
        }
        Returns: Json
      }
      assert_google_inbound_idle: {
        Args: { _event: string; _family: string }
        Returns: undefined
      }
      assert_timesheet_leave: {
        Args: {
          _end: string
          _member: Omit<
            Database["public"]["Tables"]["family_members"]["Row"],
            Database["public"]["Tables"]["family_members"]["ComputedFields"]
          >
          _old_pto: number
          _old_sick: number
          _paid: number
          _pto: number
          _sick: number
          _start: string
        }
        Returns: undefined
      }
      babysitter_membership: { Args: { _family_id: string }; Returns: string }
      can_edit_family: { Args: { _family_id: string }; Returns: boolean }
      can_read_calendar_source: {
        Args: { _family_id: string; _source_id: string }
        Returns: boolean
      }
      can_read_event: {
        Args: {
          _end: string
          _event_id: string
          _family_id: string
          _recurrence: string
          _source_id: string
          _start: string
        }
        Returns: boolean
      }
      caregiver_agreement_scopes: {
        Args: { _family: string; _user: string }
        Returns: {
          agreement_id: string
          month: string
        }[]
      }
      caregiver_calendar_snapshot: {
        Args: { _family: string }
        Returns: string
      }
      change_caregiver_google_calendar: {
        Args: {
          _calendar: string
          _expected: string
          _name: string
          _user: string
        }
        Returns: undefined
      }
      check_caregiver_google_lease: {
        Args: {
          _calendar: string
          _lease: string
          _shift: string
          _user: string
          _version: string
        }
        Returns: boolean
      }
      check_google_delivery_lease: {
        Args: {
          _family: string
          _key: string
          _token: string
          _version: string
        }
        Returns: boolean
      }
      check_schedule_agreement: {
        Args: { _actor: string; _state: Json; fam: string; mon: string }
        Returns: undefined
      }
      claim_caregiver_google_delivery: {
        Args: { _user: string }
        Returns: {
          attempts: number
          calendar_id: string
          desired_action: string
          last_error: string | null
          lease_reconciliation_version: string | null
          lease_token: string | null
          lease_until: string | null
          reconciliation_version: string
          shift_id: string
          status: string
          updated_at: string
          user_id: string
          version: string
        }[]
        SetofOptions: {
          from: "*"
          to: "caregiver_google_deliveries"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      claim_caregiver_google_oauth: {
        Args: { _attempt: string; _challenge: string; _user: string }
        Returns: string
      }
      claim_google_delivery: {
        Args: {
          _event: string
          _family: string
          _key: string
          _payload: Json
          _source: string
          _token: string
        }
        Returns: Json
      }
      claim_google_sync_runner: {
        Args: { _attempt_id?: string; _family_id: string }
        Returns: {
          initial: boolean
          token: string
        }[]
      }
      claim_ios_push_deliveries: {
        Args: { _lease_seconds: number; _limit: number }
        Returns: Json[]
      }
      claim_ios_push_sandbox: { Args: { _policy: Json }; Returns: Json[] }
      claim_schedule_agreement: {
        Args: { _agreement: string; _family: string; _month: string }
        Returns: Json
      }
      claim_schedule_emails: {
        Args: { _agreement?: string; _family?: string }
        Returns: {
          id: string
          kind: string
          lease: string
          recipient: string
          role: string
        }[]
      }
      complete_google_reconciliation: {
        Args: { _family_id: string; _started_at: string; _token: string }
        Returns: boolean
      }
      complete_ios_push_delivery: {
        Args: {
          _apns_id: string
          _error_code: string
          _id: string
          _invalidated_at: string
          _lease: string
          _outcome: string
          _retry_at: string
        }
        Returns: string
      }
      complete_onboarding_invitation: {
        Args: { _actor: string; _family: string; _member: string }
        Returns: Json
      }
      configure_caregiver_calendar_access: {
        Args: {
          _calendar_ids: string[]
          _date_scope: Database["public"]["Enums"]["babysitter_date_scope"]
          _editable: boolean
          _family_member_id: string
          _membership_id: string
        }
        Returns: undefined
      }
      consume_auth_lookup: {
        Args: { _bucket: string; _max: number; _window_seconds: number }
        Returns: boolean
      }
      correct_timesheet_entry_atomic: {
        Args: {
          _actor: string
          _entry: string
          _family: string
          _patch: Json
          _sheet: string
        }
        Returns: undefined
      }
      delete_account_data:
        | {
            Args: {
              _delete_households: string[]
              _email: string
              _transfers: Json
              _user_id: string
            }
            Returns: Json
          }
        | {
            Args: {
              _attempt_id: string
              _delete_households: string[]
              _email: string
              _transfers: Json
              _user_id: string
            }
            Returns: Json
          }
      delete_google_inbound_event: {
        Args: { _event: string; _family: string }
        Returns: undefined
      }
      delete_timesheet_entry_atomic: {
        Args: {
          _actor: string
          _entry: string
          _family: string
          _member: string
          _sheet: string
        }
        Returns: undefined
      }
      enqueue_google_manual_sync: {
        Args: {
          _attempt_id: string
          _callback_url: string
          _family_id: string
          _initial?: boolean
        }
        Returns: number
      }
      enqueue_ios_push: {
        Args: {
          _family: string
          _kind: string
          _recipient: string
          _timesheet: string
          _version_key: string
        }
        Returns: number
      }
      enqueue_ios_push_sandbox: {
        Args: {
          _family: string
          _kind: string
          _policy: Json
          _recipient: string
          _timesheet: string
          _version_key: string
        }
        Returns: number
      }
      family_role_of: {
        Args: { _family_id: string }
        Returns: Database["public"]["Enums"]["family_role"]
      }
      finish_caregiver_google_delivery: {
        Args: {
          _calendar: string
          _error: string
          _lease: string
          _shift: string
          _version: string
        }
        Returns: undefined
      }
      finish_google_branch_deletion: {
        Args: {
          _family: string
          _key: string
          _remote: string
          _token: string
          _version: string
        }
        Returns: boolean
      }
      finish_google_delivery: {
        Args: {
          _error?: string
          _family: string
          _key: string
          _remote: string
          _token: string
          _version: string
        }
        Returns: boolean
      }
      finish_google_sync_runner: {
        Args: {
          _attempt_id?: string
          _error?: string
          _family_id: string
          _token: string
        }
        Returns: boolean
      }
      finish_schedule_agreement: {
        Args: {
          _agreement: string
          _family: string
          _month: string
          _ready: boolean
          _token: string
        }
        Returns: string
      }
      finish_schedule_email: {
        Args: { _id: string; _lease: string; _result: string }
        Returns: undefined
      }
      get_google_sync_request_attempt: {
        Args: { _family_id: string; _request_id: string }
        Returns: {
          error: string
          id: string
          status: string
        }[]
      }
      google_apply_exception_atomic: {
        Args: {
          _day: string
          _event: Json
          _family: string
          _member_ids: Json
          _parent: string
          _source: string
        }
        Returns: string
      }
      has_family_access: { Args: { _family_id: string }; Returns: boolean }
      ios_push_device_deliverable: {
        Args: { d: Database["public"]["CompositeTypes"]["ios_push_devices"] }
        Returns: boolean
      }
      ios_push_lease_live: {
        Args: { _id: string; _lease: string }
        Returns: boolean
      }
      ios_push_retire: {
        Args: { _binding: string; _code: string }
        Returns: undefined
      }
      ios_push_sandbox_lease_live: {
        Args: {
          _binding: string
          _id: string
          _lease: string
          _policy: Json
          _recipient: string
          _revision: number
        }
        Returns: boolean
      }
      is_babysitter: { Args: { _family_id: string }; Returns: boolean }
      is_family_owner: { Args: { _family_id: string }; Returns: boolean }
      keep_caregiver_login_as_viewer: {
        Args: { _member_id: string }
        Returns: number
      }
      lock_caregiver_user: { Args: { _user: string }; Returns: undefined }
      lock_timesheet_household: {
        Args: { _family: string }
        Returns: undefined
      }
      materialize_caregiver_occurrences: {
        Args: { _rows: Json; _series: string; _user: string; _version: string }
        Returns: undefined
      }
      merge_event_exclusions_atomic: {
        Args: {
          _dates: string[]
          _event: string
          _family: string
          _source?: string
        }
        Returns: string[]
      }
      mutate_caregiver_calendar_event: {
        Args: {
          _day: string
          _delete: boolean
          _event: string
          _family: string
          _input: Json
          _scope: string
          _snapshot: string
          _user: string
        }
        Returns: string
      }
      mutate_caregiver_series: {
        Args: {
          _client: string
          _days: string[]
          _delete: boolean
          _end: string
          _notes: string
          _scope: string
          _shift: string
          _start: string
          _until: string
          _user: string
          _version: string
        }
        Returns: string
      }
      my_caregiver_member_id: { Args: { _family_id: string }; Returns: string }
      owner_delete_managed_entry_atomic: {
        Args: {
          _actor: string
          _entry: string
          _family: string
          _sheet: string
        }
        Returns: undefined
      }
      owner_save_managed_entry_atomic: {
        Args: {
          _actor: string
          _end: string
          _entry: string
          _family: string
          _note: string
          _paid_hours: number
          _paid_note: string
          _pto_hours?: number
          _sheet: string
          _sick_hours?: number
          _start: string
          _work_date: string
        }
        Returns: undefined
      }
      prepare_caregiver_google_deletion:
        | { Args: { _user: string }; Returns: undefined }
        | { Args: { _attempt_id: string; _user: string }; Returns: undefined }
      queue_google_event_delivery: {
        Args: { _event: string }
        Returns: undefined
      }
      read_timesheet_notification_prefs: {
        Args: { _family: string; _user: string }
        Returns: Json
      }
      reconcile_shift_timesheets_atomic: {
        Args: {
          _family: string
          _items: Json
          _settings: Json
          _timezone: string
          _today: string
        }
        Returns: number
      }
      recover_stale_account_deletion: {
        Args: { _user_id: string }
        Returns: string
      }
      refresh_review_pushes: {
        Args: {
          _badges: boolean
          _binding?: string
          _family: string
          _qa_users: string[]
          _schedule: boolean
        }
        Returns: number
      }
      refresh_timesheet_atomic: {
        Args: {
          _end: string
          _family: string
          _member: string
          _settings: Json
          _shifts: Json
          _start: string
          _timezone: string
          _today: string
        }
        Returns: Json
      }
      register_ios_push_device: {
        Args: {
          _binding: string
          _ciphertext: string
          _environment: string
          _family: string
          _hmac: string
          _session: string
          _user: string
        }
        Returns: Json
      }
      register_review_device: {
        Args: {
          _alerts: boolean
          _badges: boolean
          _binding: string
          _capable: boolean
          _ciphertext: string
          _environment: string
          _family: string
          _hmac: string
          _session: string
          _user: string
        }
        Returns: Json
      }
      remove_caregiver_app_access: {
        Args: { _member_id: string }
        Returns: number
      }
      remove_google_inbound_branch: {
        Args: { _event: string; _family: string; _link: string }
        Returns: undefined
      }
      remove_independent_timesheet_shift_atomic: {
        Args: { _shift: string; _user: string; _version: string }
        Returns: undefined
      }
      remove_owner_timesheet_shift_atomic: {
        Args: {
          _actor: string
          _day: string
          _entry: string
          _event: string
          _family: string
          _sheet: string
        }
        Returns: undefined
      }
      remove_timesheet_entry_atomic: {
        Args: {
          _actor: string
          _entry: string
          _family: string
          _member: string
          _sheet: string
        }
        Returns: undefined
      }
      renew_google_sync_runner: {
        Args: { _family_id: string; _token: string }
        Returns: boolean
      }
      renew_ios_push_sandbox: {
        Args: {
          _binding: string
          _environment: string
          _family: string
          _hmac: string
          _policy: Json
          _session: string
          _user: string
        }
        Returns: Json
      }
      resolve_timesheet_conflict_atomic: {
        Args: {
          _action: string
          _actor: string
          _entry: string
          _family: string
          _member: string
          _sheet: string
        }
        Returns: undefined
      }
      restore_account_deletion_ban: {
        Args: {
          _expected_expires_at: string
          _legacy?: boolean
          _user_id: string
        }
        Returns: string
      }
      restore_auto_flagged_timesheet: {
        Args: { _sheet: string }
        Returns: boolean
      }
      retire_undeliverable_ios_push_devices: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      review_badge_count: { Args: { _user: string }; Returns: number }
      review_push_live: { Args: { _id: string; _lease: string }; Returns: Json }
      revoke_ios_push_device: {
        Args: { _binding: string; _session: string; _user: string }
        Returns: undefined
      }
      save_caregiver_google_oauth: {
        Args: {
          _attempt: string
          _ciphertext: string
          _email: string
          _user: string
        }
        Returns: undefined
      }
      save_household_google_credentials: {
        Args: {
          _ciphertext: string
          _email: string
          _family: string
          _user: string
        }
        Returns: undefined
      }
      save_schedule_review_draft: {
        Args: { _actor: string; _input: Json }
        Returns: number
      }
      save_timesheet_entry_atomic: {
        Args: {
          _actor: string
          _end: string
          _entry: string
          _family: string
          _member: string
          _note: string
          _paid_hours: number
          _paid_note: string
          _pto_hours?: number
          _sheet: string
          _sick_hours?: number
          _start: string
          _work_date: string
        }
        Returns: undefined
      }
      save_timesheet_notification_pref: {
        Args: {
          _channel: string
          _enabled: boolean
          _event: string
          _family: string
          _seed: Json
          _user: string
        }
        Returns: boolean
      }
      save_timesheet_schedule_atomic: {
        Args: { _family: string; _settings: Json; _validated_periods: Json }
        Returns: undefined
      }
      schedule_email_live: {
        Args: { _id: string; _lease: string }
        Returns: boolean
      }
      schedule_management: {
        Args: { _actor: string; _change?: Json; _family: string }
        Returns: Json
      }
      schedule_month_index: {
        Args: { _actor: string; _caregiver: boolean; _family: string }
        Returns: Json
      }
      schedule_notice_inbox: {
        Args: {
          _families: string[]
          _notice?: string
          _role: string
          _user: string
        }
        Returns: {
          agreement_id: string
          family_id: string
          id: string
          kind: string
          month: string
          version: number
        }[]
      }
      schedule_notice_prefs: {
        Args: {
          _enabled?: boolean
          _family: string
          _kind?: string
          _user: string
        }
        Returns: Json
      }
      schedule_notice_seen: {
        Args: { _notice: string; _user: string }
        Returns: undefined
      }
      schedule_push_prefs: {
        Args: {
          _enabled: boolean
          _family: string
          _kind: string
          _user: string
        }
        Returns: Json
      }
      schedule_push_wanted: {
        Args: { _family: string; _user: string }
        Returns: boolean
      }
      select_caregiver_google_calendar: {
        Args: { _calendar: string; _name: string; _user: string }
        Returns: undefined
      }
      session_trusted: { Args: Record<PropertyKey, never>; Returns: boolean }
      session_trusted_for: {
        Args: { _session_id: string; _user_id: string }
        Returns: string
      }
      set_active_household: { Args: { _family_id: string }; Returns: undefined }
      set_caregiver_access: {
        Args: {
          _calendar_ids: string[]
          _date_scope: Database["public"]["Enums"]["babysitter_date_scope"]
          _family_member_id: string
          _membership_id: string
        }
        Returns: undefined
      }
      split_calendar_event_atomic: {
        Args: { _day: string; _event: string; _input: Json; _scope: string }
        Returns: string
      }
      timesheet_entry_duplicate_classification: {
        Args: { _entry: string; _tz: string }
        Returns: string
      }
      timesheet_entry_duplicates_finalized: {
        Args: { _entry: string; _tz: string }
        Returns: boolean
      }
      timesheet_lineage_keys: {
        Args: { _event: string; _tz: string; _work_date: string }
        Returns: string[]
      }
      timesheet_payable_hours: {
        Args: { _end: string; _pto: number; _sick: number; _start: string }
        Returns: number
      }
      transition_timesheet_atomic: {
        Args: {
          _action: string
          _actor: string
          _family: string
          _member?: string
          _note?: string
          _sheet: string
        }
        Returns: undefined
      }
      try_start_google_manual_sync: {
        Args: { _family_id: string; _stale_before: string }
        Returns: {
          accepted: boolean
          attempt_id: string
        }[]
      }
    }
    Enums: {
      babysitter_date_scope: "all_permitted" | "shift_days_only"
      calendar_display_mode: "events" | "coverage_background"
      calendar_provider: "local" | "google" | "ics"
      email_summary_frequency: "daily" | "weekly" | "monthly"
      event_type:
        | "school"
        | "activity"
        | "work"
        | "childcare"
        | "appointment"
        | "family"
        | "other"
        | "travel"
        | "birthday"
      family_role: "owner" | "editor" | "viewer"
      invitation_status: "pending" | "accepted" | "expired" | "revoked"
      member_access: "full" | "view_only"
      member_role: "parent" | "child" | "caregiver" | "other"
    }
    CompositeTypes: {
      ios_push_devices: {
        binding_id: string | null
        user_id: string | null
        session_id: string | null
        family_id: string | null
        environment: string | null
        topic: string | null
        token_ciphertext: string | null
        token_hmac: string | null
        revision: number | null
        registered_at: string | null
        last_seen_at: string | null
        revoked_at: string | null
        last_error_code: string | null
      }
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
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
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      babysitter_date_scope: ["all_permitted", "shift_days_only"],
      calendar_display_mode: ["events", "coverage_background"],
      calendar_provider: ["local", "google", "ics"],
      email_summary_frequency: ["daily", "weekly", "monthly"],
      event_type: [
        "school",
        "activity",
        "work",
        "childcare",
        "appointment",
        "family",
        "other",
        "travel",
        "birthday",
      ],
      family_role: ["owner", "editor", "viewer"],
      invitation_status: ["pending", "accepted", "expired", "revoked"],
      member_access: ["full", "view_only"],
      member_role: ["parent", "child", "caregiver", "other"],
    },
  },
} as const
