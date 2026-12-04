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
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      action_limits: {
        Row: {
          actor_hash: string
          hits: number
          surface: string
          window_start: string
          workspace_id: string
        }
        Insert: {
          actor_hash: string
          hits?: number
          surface: string
          window_start?: string
          workspace_id: string
        }
        Update: {
          actor_hash?: string
          hits?: number
          surface?: string
          window_start?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "action_limits_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_moderation_usage: {
        Row: { count: number; day: string; workspace_id: string }
        Insert: { count: number; day: string; workspace_id: string }
        Update: { count?: number; day?: string; workspace_id?: string }
        Relationships: [
          {
            foreignKeyName: "ai_moderation_usage_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      api_tokens: {
        Row: {
          created_at: string
          hash: string
          id: string
          kid: string
          last_used_at: string | null
          name: string
          revoked_at: string | null
          scopes: string[]
          workspace_id: string
        }
        Insert: {
          created_at?: string
          hash: string
          id?: string
          kid: string
          last_used_at?: string | null
          name: string
          revoked_at?: string | null
          scopes: string[]
          workspace_id: string
        }
        Update: {
          created_at?: string
          hash?: string
          id?: string
          kid?: string
          last_used_at?: string | null
          name?: string
          revoked_at?: string | null
          scopes?: string[]
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "api_tokens_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      close_emails: {
        Row: {
          closed_at: string
          first_attempt_at: string | null
          id: string
          lease_until: string | null
          payload_hash: string | null
          provider_id: string | null
          questions: Json
          recipient_hash: string
          room_id: string
          room_name: string
          status: string
        }
        Insert: {
          closed_at: string
          first_attempt_at?: string | null
          id?: string
          lease_until?: string | null
          payload_hash?: string | null
          provider_id?: string | null
          questions: Json
          recipient_hash: string
          room_id: string
          room_name: string
          status?: string
        }
        Update: {
          closed_at?: string
          first_attempt_at?: string | null
          id?: string
          lease_until?: string | null
          payload_hash?: string | null
          provider_id?: string | null
          questions?: Json
          recipient_hash?: string
          room_id?: string
          room_name?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "close_emails_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "room_stats"
            referencedColumns: ["room_id"]
          },
          {
            foreignKeyName: "close_emails_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      demo_room_resets: {
        Row: {
          last_reset_at: string
          reset_count: number
          room_id: string
        }
        Insert: {
          last_reset_at: string
          reset_count?: number
          room_id: string
        }
        Update: {
          last_reset_at?: string
          reset_count?: number
          room_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "demo_room_resets_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: true
            referencedRelation: "room_stats"
            referencedColumns: ["room_id"]
          },
          {
            foreignKeyName: "demo_room_resets_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: true
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      mcp_calls: {
        Row: { actor: string | null; auth: string; called_at: string; clerk_org_id: string | null; clerk_user_id: string | null; client: string | null; duration_ms: number; id: number; method: string; outcome: string; source: string; status: number; tool_name: string | null; workspace_id: string | null }
        Insert: { actor?: string | null; auth: string; called_at?: string; clerk_org_id?: string | null; clerk_user_id?: string | null; client?: string | null; duration_ms: number; id?: never; method: string; outcome: string; source: string; status: number; tool_name?: string | null; workspace_id?: string | null }
        Update: { actor?: string | null; auth?: string; called_at?: string; clerk_org_id?: string | null; clerk_user_id?: string | null; client?: string | null; duration_ms?: number; id?: never; method?: string; outcome?: string; source?: string; status?: number; tool_name?: string | null; workspace_id?: string | null }
        Relationships: []
      }
      meet_sign_ins: {
        Row: { created_at: string; expires_at: string; ip_hash: string | null; request_hash: string; user_hash: string | null }
        Insert: { created_at?: string; expires_at: string; ip_hash?: string | null; request_hash: string; user_hash?: string | null }
        Update: { created_at?: string; expires_at?: string; ip_hash?: string | null; request_hash?: string; user_hash?: string | null }
        Relationships: []
      }
      participant_bans: {
        Row: {
          banned_at: string
          banned_by: string
          expires_at: string
          token_hash: string
          workspace_id: string
        }
        Insert: {
          banned_at?: string
          banned_by: string
          expires_at: string
          token_hash: string
          workspace_id: string
        }
        Update: {
          banned_at?: string
          banned_by?: string
          expires_at?: string
          token_hash?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "participant_bans_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      participant_name_blocks: {
        Row: {
          blocked_at: string
          expires_at: string
          model: string
          token_hash: string
          workspace_id: string
        }
        Insert: {
          blocked_at: string
          expires_at: string
          model: string
          token_hash: string
          workspace_id: string
        }
        Update: {
          blocked_at?: string
          expires_at?: string
          model?: string
          token_hash?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "participant_name_blocks_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      participants: {
        Row: {
          created_at: string
          display_name: string | null
          id: string
          last_seen_at: string
          room_id: string
          token_hash: string
        }
        Insert: {
          created_at?: string
          display_name?: string | null
          id?: string
          last_seen_at?: string
          room_id: string
          token_hash: string
        }
        Update: {
          created_at?: string
          display_name?: string | null
          id?: string
          last_seen_at?: string
          room_id?: string
          token_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "participants_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "room_stats"
            referencedColumns: ["room_id"]
          },
          {
            foreignKeyName: "participants_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      questions: {
        Row: {
          ai_decided_at: string | null
          ai_model: string | null
          ai_probability: number | null
          ai_usage_day: string | null
          answer_body: string | null
          answered_at: string | null
          body: string
          created_at: string
          id: string
          moderation_source: string
          participant_id: string | null
          pinned: boolean
          request_id: string | null
          room_id: string
          status: string
          vote_count: number
        }
        Insert: {
          ai_decided_at?: string | null
          ai_model?: string | null
          ai_probability?: number | null
          ai_usage_day?: string | null
          answer_body?: string | null
          answered_at?: string | null
          body: string
          created_at?: string
          id?: string
          moderation_source?: string
          participant_id?: string | null
          pinned?: boolean
          request_id?: string | null
          room_id: string
          status?: string
          vote_count?: number
        }
        Update: {
          ai_decided_at?: string | null
          ai_model?: string | null
          ai_probability?: number | null
          ai_usage_day?: string | null
          answer_body?: string | null
          answered_at?: string | null
          body?: string
          created_at?: string
          id?: string
          moderation_source?: string
          participant_id?: string | null
          pinned?: boolean
          request_id?: string | null
          room_id?: string
          status?: string
          vote_count?: number
        }
        Relationships: [
          {
            foreignKeyName: "questions_participant_id_fkey"
            columns: ["participant_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "questions_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "room_stats"
            referencedColumns: ["room_id"]
          },
          {
            foreignKeyName: "questions_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      rooms: {
        Row: {
          ai_question_allowance: number | null
          api_creation_payload: Json | null
          branding_enabled: boolean
          closed_at: string | null
          code: string
          created_at: string
          description: string | null
          duplicated_from: string | null
          id: string
          moderation: string
          moderated: boolean
          name: string
          opened_at: string | null
          participant_cap: number
          purge_after: string | null
          request_id: string | null
          starts_at: string | null
          starts_tz: string | null
          status: string
          workspace_id: string
        }
        Insert: {
          ai_question_allowance?: number | null
          api_creation_payload?: Json | null
          branding_enabled?: boolean
          closed_at?: string | null
          code: string
          created_at?: string
          description?: string | null
          duplicated_from?: string | null
          id?: string
          moderation?: string
          moderated?: boolean
          name: string
          opened_at?: string | null
          participant_cap?: number
          purge_after?: string | null
          request_id?: string | null
          starts_at?: string | null
          starts_tz?: string | null
          status?: string
          workspace_id: string
        }
        Update: {
          ai_question_allowance?: number | null
          api_creation_payload?: Json | null
          branding_enabled?: boolean
          closed_at?: string | null
          code?: string
          created_at?: string
          description?: string | null
          duplicated_from?: string | null
          id?: string
          moderation?: string
          moderated?: boolean
          name?: string
          opened_at?: string | null
          participant_cap?: number
          purge_after?: string | null
          request_id?: string | null
          starts_at?: string | null
          starts_tz?: string | null
          status?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "rooms_duplicated_from_fkey"
            columns: ["duplicated_from"]
            isOneToOne: false
            referencedRelation: "room_stats"
            referencedColumns: ["room_id"]
          },
          {
            foreignKeyName: "rooms_duplicated_from_fkey"
            columns: ["duplicated_from"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "rooms_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      survey_answers: {
        Row: {
          created_at: string
          mode: string
          option_id: string
          participant_id: string
          room_id: string
          survey_id: string
        }
        Insert: {
          created_at?: string
          mode: string
          option_id: string
          participant_id: string
          room_id: string
          survey_id: string
        }
        Update: {
          created_at?: string
          mode?: string
          option_id?: string
          participant_id?: string
          room_id?: string
          survey_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "survey_answers_option_survey_fkey"
            columns: ["option_id", "survey_id"]
            isOneToOne: false
            referencedRelation: "survey_options"
            referencedColumns: ["id", "survey_id"]
          },
          {
            foreignKeyName: "survey_answers_participant_room_fkey"
            columns: ["participant_id", "room_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id", "room_id"]
          },
          {
            foreignKeyName: "survey_answers_survey_mode_fkey"
            columns: ["survey_id", "mode"]
            isOneToOne: false
            referencedRelation: "surveys"
            referencedColumns: ["id", "mode"]
          },
          {
            foreignKeyName: "survey_answers_survey_room_fkey"
            columns: ["survey_id", "room_id"]
            isOneToOne: false
            referencedRelation: "surveys"
            referencedColumns: ["id", "room_id"]
          },
        ]
      }
      survey_options: {
        Row: {
          id: string
          label: string
          position: number
          score: number | null
          survey_id: string
        }
        Insert: {
          id?: string
          label: string
          position: number
          score?: number | null
          survey_id: string
        }
        Update: {
          id?: string
          label?: string
          position?: number
          score?: number | null
          survey_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "survey_options_survey_id_fkey"
            columns: ["survey_id"]
            isOneToOne: false
            referencedRelation: "surveys"
            referencedColumns: ["id"]
          },
        ]
      }
      survey_text_answers: {
        Row: {
          body: string
          created_at: string
          kind: string
          participant_id: string
          room_id: string
          status: string
          survey_id: string
        }
        Insert: {
          body: string
          created_at?: string
          kind?: string
          participant_id: string
          room_id: string
          status?: string
          survey_id: string
        }
        Update: {
          body?: string
          created_at?: string
          kind?: string
          participant_id?: string
          room_id?: string
          status?: string
          survey_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "survey_text_answers_participant_room_fkey"
            columns: ["participant_id", "room_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id", "room_id"]
          },
          {
            foreignKeyName: "survey_text_answers_survey_room_kind_fkey"
            columns: ["survey_id", "room_id", "kind"]
            isOneToOne: false
            referencedRelation: "surveys"
            referencedColumns: ["id", "room_id", "kind"]
          },
        ]
      }
      surveys: {
        Row: {
          closed_at: string | null
          correct_option_id: string | null
          created_at: string
          id: string
          kind: string
          launched_at: string | null
          mode: string | null
          position: number
          question: string
          rating_max_label: string | null
          rating_min_label: string | null
          request_id: string | null
          results_public: boolean
          room_id: string
          status: string
        }
        Insert: {
          closed_at?: string | null
          correct_option_id?: string | null
          created_at?: string
          id?: string
          kind?: string
          launched_at?: string | null
          mode?: string | null
          position: number
          question: string
          rating_max_label?: string | null
          rating_min_label?: string | null
          request_id?: string | null
          results_public?: boolean
          room_id: string
          status?: string
        }
        Update: {
          closed_at?: string | null
          correct_option_id?: string | null
          created_at?: string
          id?: string
          kind?: string
          launched_at?: string | null
          mode?: string | null
          position?: number
          question?: string
          rating_max_label?: string | null
          rating_min_label?: string | null
          request_id?: string | null
          results_public?: boolean
          room_id?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "surveys_correct_option_fkey"
            columns: ["correct_option_id", "id"]
            isOneToOne: false
            referencedRelation: "survey_options"
            referencedColumns: ["id", "survey_id"]
          },
          {
            foreignKeyName: "surveys_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "room_stats"
            referencedColumns: ["room_id"]
          },
          {
            foreignKeyName: "surveys_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      votes: {
        Row: {
          created_at: string
          participant_id: string
          question_id: string
        }
        Insert: {
          created_at?: string
          participant_id: string
          question_id: string
        }
        Update: {
          created_at?: string
          participant_id?: string
          question_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "votes_participant_id_fkey"
            columns: ["participant_id"]
            isOneToOne: false
            referencedRelation: "participants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "votes_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
        ]
      }
      workspace_logos: {
        Row: {
          bytes: string
          content_type: string
          key: string
          updated_at: string
          workspace_id: string
        }
        Insert: {
          bytes: string
          content_type: string
          key?: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          bytes?: string
          content_type?: string
          key?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "workspace_logos_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: true
            referencedRelation: "workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      workspaces: {
        Row: {
          clerk_org_id: string | null
          clerk_user_id: string | null
          created_at: string
          id: string
          kind: string
          zoom_user_hash: string | null
        }
        Insert: {
          clerk_org_id?: string | null
          clerk_user_id?: string | null
          created_at?: string
          id?: string
          kind: string
          zoom_user_hash?: string | null
        }
        Update: {
          clerk_org_id?: string | null
          clerk_user_id?: string | null
          created_at?: string
          id?: string
          kind?: string
          zoom_user_hash?: string | null
        }
        Relationships: []
      }
      zoom_start_usage: {
        Row: { request_id: string; workspace_id: string | null; day: string; user_day_hash: string; ip_day_hash: string; created_at: string }
        Insert: { request_id: string; workspace_id?: string | null; day: string; user_day_hash: string; ip_day_hash: string; created_at?: string }
        Update: { request_id?: string; workspace_id?: string | null; day?: string; user_day_hash?: string; ip_day_hash?: string; created_at?: string }
        Relationships: [{ foreignKeyName: "zoom_start_usage_workspace_id_fkey"; columns: ["workspace_id"]; isOneToOne: false; referencedRelation: "workspaces"; referencedColumns: ["id"] }]
      }
      zoom_keep_tickets: {
        Row: { token_hash: string; workspace_id: string; created_at: string; expires_at: string }
        Insert: { token_hash: string; workspace_id: string; created_at?: string; expires_at: string }
        Update: { token_hash?: string; workspace_id?: string; created_at?: string; expires_at?: string }
        Relationships: [{ foreignKeyName: "zoom_keep_tickets_workspace_id_fkey"; columns: ["workspace_id"]; isOneToOne: true; referencedRelation: "workspaces"; referencedColumns: ["id"] }]
      }
      zoom_host_handoffs: {
        Row: { token_hash: string; workspace_id: string; created_at: string; expires_at: string }
        Insert: { token_hash: string; workspace_id: string; created_at?: string; expires_at: string }
        Update: { token_hash?: string; workspace_id?: string; created_at?: string; expires_at?: string }
        Relationships: [{ foreignKeyName: "zoom_host_handoffs_workspace_id_fkey"; columns: ["workspace_id"]; isOneToOne: true; referencedRelation: "workspaces"; referencedColumns: ["id"] }]
      }
      job_runs: {
        Row: { job: string; slot: string }
        Insert: { job: string; slot: string }
        Update: { job?: string; slot?: string }
        Relationships: []
      }
    }
    Views: {
      room_stats: {
        Row: {
          answered_count: number | null
          here_now: number | null
          joined_total: number | null
          question_count: number | null
          room_id: string | null
          waiting_count: number | null
        }
        Insert: {
          answered_count?: never
          here_now?: never
          joined_total?: never
          question_count?: never
          room_id?: string | null
          waiting_count?: never
        }
        Update: {
          answered_count?: never
          here_now?: never
          joined_total?: never
          question_count?: never
          room_id?: string | null
          waiting_count?: never
        }
        Relationships: []
      }
    }
    Functions: {
      api_close_survey: {
        Args: { p_workspace_id: string; p_room_id: string; p_survey_id: string; p_public?: boolean }
        Returns: Database["public"]["Tables"]["surveys"]["Row"]
      }
      api_moderate_question: {
        Args: { p_workspace_id: string; p_room_id: string; p_question_id: string; p_action: string }
        Returns: Database["public"]["Tables"]["questions"]["Row"]
      }
      api_answer_question: {
        Args: { p_workspace_id: string; p_room_id: string; p_question_id: string; p_answer?: string }
        Returns: Database["public"]["Tables"]["questions"]["Row"]
      }
      api_open_room: {
        Args: { p_workspace_id: string; p_room_id: string; p_open_limit: number; p_participant_cap: number; p_branding: boolean }
        Returns: Database["public"]["Tables"]["rooms"]["Row"]
      }
      api_create_room: {
        Args: {
          p_workspace_id: string; p_code: string; p_name: string; p_description?: string;
          p_moderation: string; p_open: boolean; p_open_limit: number; p_prepared_limit: number;
          p_participant_cap: number; p_branding: boolean; p_ai_allowance: number; p_request_id: string;
        }
        Returns: Database["public"]["Tables"]["rooms"]["Row"]
      }
      api_create_survey: {
        Args: {
          p_workspace_id: string; p_room_id: string; p_question: string; p_mode: string;
          p_results_public: boolean; p_options: string[]; p_request_id: string; p_launch: boolean;
          p_kind?: string; p_scores?: number[]; p_correct_position?: number;
          p_rating_min_label?: string; p_rating_max_label?: string;
        }
        Returns: Database["public"]["Tables"]["surveys"]["Row"]
      }
      start_zoom_room: {
        Args: { p_user_hash: string; p_user_day_hash: string; p_ip_day_hash: string; p_day: string; p_code: string; p_local_time: string; p_request_id: string; p_confirm_room_id?: string }
        Returns: Json
      }
      close_zoom_room: { Args: { p_user_hash: string; p_room_id: string }; Returns: Database["public"]["Tables"]["rooms"]["Row"] }
      zoom_host_panel: { Args: { p_user_hash: string; p_code?: string }; Returns: Json }
      moderate_zoom_question: { Args: { p_user_hash: string; p_room_id: string; p_question_id: string; p_approve: boolean }; Returns: Database["public"]["Tables"]["questions"]["Row"] }
      issue_zoom_keep_ticket: { Args: { p_user_hash: string; p_room_id: string; p_ticket_hash: string }; Returns: Database["public"]["Tables"]["zoom_keep_tickets"]["Row"] }
      issue_zoom_host_handoff: { Args: { p_user_hash: string; p_ticket_hash: string }; Returns: Database["public"]["Tables"]["zoom_host_handoffs"]["Row"] }
      redeem_zoom_host_handoff: { Args: { p_ticket_hash: string }; Returns: Json }
      keep_zoom_rooms: { Args: { p_ticket_hash: string; p_workspace_id: string; p_open_limit: number }; Returns: Json }
      expire_zoom_rooms: { Args: { p_workspace_id?: string }; Returns: Json }
      run_zoom_expiry: { Args: Record<string, never>; Returns: Json }
      log_mcp_call: { Args: { p_source: string; p_auth: string; p_method: string; p_status: number; p_outcome: string; p_duration_ms: number; p_tool_name?: string; p_workspace_id?: string; p_actor?: string; p_clerk_user_id?: string; p_clerk_org_id?: string; p_client?: string; p_owner_hash?: string }; Returns: undefined }
      answer_survey: {
        Args: {
          p_option_ids: string[]
          p_participant_id: string
          p_survey_id: string
        }
        Returns: undefined
      }
      answer_word_cloud: {
        Args: { p_participant_id: string; p_survey_id: string; p_text: string }
        Returns: undefined
      }
      ask_question: {
        Args: {
          p_ai_allowance?: number
          p_body: string
          p_participant_id: string
          p_request_id?: string
          p_room_id: string
        }
        Returns: {
          ai_decided_at: string | null
          ai_model: string | null
          ai_probability: number | null
          ai_usage_day: string | null
          answer_body: string | null
          answered_at: string | null
          body: string
          created_at: string
          id: string
          moderation_source: string
          participant_id: string | null
          pinned: boolean
          request_id: string | null
          room_id: string
          status: string
          vote_count: number
        }
        SetofOptions: {
          from: "*"
          to: "questions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      complete_ai_moderation: {
        Args: {
          p_model?: string
          p_probability?: number
          p_question_id: string
          p_room_id: string
          p_status: string
        }
        Returns: Database["public"]["Tables"]["questions"]["Row"]
        SetofOptions: { from: "*"; to: "questions"; isOneToOne: true; isSetofReturn: false }
      }
      ban_participant: {
        Args: {
          p_banned_by: string
          p_participant_id: string
          p_room_id: string
        }
        Returns: string
      }
      cast_vote: {
        Args: { p_participant_id: string; p_question_id: string }
        Returns: number
      }
      claim_close_email: {
        Args: {
          p_email_id: string
          p_payload_hash: string
          p_recipient_hash: string
        }
        Returns: {
          closed_at: string
          first_attempt_at: string | null
          id: string
          lease_until: string | null
          payload_hash: string | null
          provider_id: string | null
          questions: Json
          recipient_hash: string
          room_id: string
          room_name: string
          status: string
        }
        SetofOptions: {
          from: "*"
          to: "close_emails"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      close_room: {
        Args: { p_recipient_hash: string; p_room_id: string }
        Returns: {
          closed_at: string
          first_attempt_at: string | null
          id: string
          lease_until: string | null
          payload_hash: string | null
          provider_id: string | null
          questions: Json
          recipient_hash: string
          room_id: string
          room_name: string
          status: string
        }
        SetofOptions: {
          from: "*"
          to: "close_emails"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      close_survey: {
        Args: { p_room_id: string; p_survey_id: string }
        Returns: {
          closed_at: string | null
          correct_option_id: string | null
          created_at: string
          id: string
          kind: string
          launched_at: string | null
          mode: string | null
          position: number
          question: string
          rating_max_label: string | null
          rating_min_label: string | null
          request_id: string | null
          results_public: boolean
          room_id: string
          status: string
        }
        SetofOptions: {
          from: "*"
          to: "surveys"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      consume_action_limit: {
        Args: {
          p_actor_hash: string
          p_limit: number
          p_surface: string
          p_workspace_id: string
        }
        Returns: number
      }
      create_survey: {
        Args: {
          p_correct_position?: number
          p_kind?: string
          p_mode: string
          p_options: string[]
          p_question: string
          p_rating_max_label?: string
          p_rating_min_label?: string
          p_request_id?: string
          p_results_public: boolean
          p_room_id: string
          p_scores?: number[]
        }
        Returns: {
          closed_at: string | null
          correct_option_id: string | null
          created_at: string
          id: string
          kind: string
          launched_at: string | null
          mode: string | null
          position: number
          question: string
          rating_max_label: string | null
          rating_min_label: string | null
          request_id: string | null
          results_public: boolean
          room_id: string
          status: string
        }
        SetofOptions: {
          from: "*"
          to: "surveys"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      delete_prepared_room: { Args: { p_room_id: string }; Returns: undefined }
      delete_survey: {
        Args: { p_room_id: string; p_survey_id: string }
        Returns: undefined
      }
      duplicate_room: {
        Args: {
          p_ai_allowance?: number
          p_code: string
          p_prepared_limit: number
          p_request_id: string
          p_source_room_id: string
          p_workspace_id: string
        }
        Returns: {
          ai_question_allowance: number | null
          branding_enabled: boolean
          closed_at: string | null
          code: string
          created_at: string
          description: string | null
          duplicated_from: string | null
          id: string
          moderation: string
          moderated: boolean
          name: string
          opened_at: string | null
          participant_cap: number
          purge_after: string | null
          request_id: string | null
          starts_at: string | null
          starts_tz: string | null
          status: string
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "rooms"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      hide_survey_text: {
        Args: {
          p_participant_id: string
          p_room_id: string
          p_survey_id: string
        }
        Returns: undefined
      }
      join_room: {
        Args: { p_room_id: string; p_token_hash: string }
        Returns: {
          created_at: string
          display_name: string | null
          id: string
          last_seen_at: string
          room_id: string
          token_hash: string
        }
        SetofOptions: {
          from: "*"
          to: "participants"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      launch_survey: {
        Args: { p_room_id: string; p_survey_id: string }
        Returns: {
          closed_at: string | null
          correct_option_id: string | null
          created_at: string
          id: string
          kind: string
          launched_at: string | null
          mode: string | null
          position: number
          question: string
          rating_max_label: string | null
          rating_min_label: string | null
          request_id: string | null
          results_public: boolean
          room_id: string
          status: string
        }
        SetofOptions: {
          from: "*"
          to: "surveys"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      lock_participant: {
        Args: { p_participant_id: string; p_room_id: string }
        Returns: {
          created_at: string
          display_name: string | null
          id: string
          last_seen_at: string
          room_id: string
          token_hash: string
        }
        SetofOptions: {
          from: "*"
          to: "participants"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      normalize_survey_text: { Args: { p_text: string }; Returns: string }
      open_prepared_room: {
        Args: {
          p_branding?: boolean
          p_open_limit: number
          p_participant_cap: number
          p_room_id: string
        }
        Returns: {
          ai_question_allowance: number | null
          branding_enabled: boolean
          closed_at: string | null
          code: string
          created_at: string
          description: string | null
          duplicated_from: string | null
          id: string
          moderation: string
          moderated: boolean
          name: string
          opened_at: string | null
          participant_cap: number
          purge_after: string | null
          request_id: string | null
          starts_at: string | null
          starts_tz: string | null
          status: string
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "rooms"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      open_room: {
        Args: {
          p_ai_allowance?: number
          p_branding?: boolean
          p_code: string
          p_moderated: boolean
          p_moderation?: string
          p_name: string
          p_open_limit: number
          p_participant_cap: number
          p_request_id?: string
          p_workspace_id: string
        }
        Returns: {
          ai_question_allowance: number | null
          branding_enabled: boolean
          closed_at: string | null
          code: string
          created_at: string
          description: string | null
          duplicated_from: string | null
          id: string
          moderation: string
          moderated: boolean
          name: string
          opened_at: string | null
          participant_cap: number
          purge_after: string | null
          request_id: string | null
          starts_at: string | null
          starts_tz: string | null
          status: string
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "rooms"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      prepare_room: {
        Args: {
          p_ai_allowance?: number
          p_code: string
          p_moderated: boolean
          p_moderation?: string
          p_name: string
          p_prepared_limit?: number
          p_request_id?: string
          p_starts_at?: string
          p_starts_tz?: string
          p_workspace_id: string
        }
        Returns: {
          ai_question_allowance: number | null
          branding_enabled: boolean
          closed_at: string | null
          code: string
          created_at: string
          description: string | null
          duplicated_from: string | null
          id: string
          moderation: string
          moderated: boolean
          name: string
          opened_at: string | null
          participant_cap: number
          purge_after: string | null
          request_id: string | null
          starts_at: string | null
          starts_tz: string | null
          status: string
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "rooms"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      participant_name_block_expiry: {
        Args: { p_token_hash: string; p_workspace_id: string }
        Returns: string | null
      }
      public_room_snapshot: {
        Args: {
          p_after?: Json
          p_code: string
          p_limit?: number
          p_sort?: string
          p_token_hash?: string
          p_view?: string
        }
        Returns: Json
      }
      question_feed: {
        Args: {
          p_after?: Json
          p_limit?: number
          p_moderator?: boolean
          p_participant_id?: string
          p_room_id: string
          p_sort?: string
          p_view?: string
        }
        Returns: Json
      }
      release_ai_moderation: {
        Args: { p_question_id: string; p_room_id: string }
        Returns: Database["public"]["Tables"]["questions"]["Row"]
        SetofOptions: { from: "*"; to: "questions"; isOneToOne: true; isSetofReturn: false }
      }
      reopen_room: {
        Args: {
          p_branding?: boolean
          p_open_limit: number
          p_participant_cap?: number
          p_room_id: string
        }
        Returns: {
          ai_question_allowance: number | null
          branding_enabled: boolean
          closed_at: string | null
          code: string
          created_at: string
          description: string | null
          duplicated_from: string | null
          id: string
          moderation: string
          moderated: boolean
          name: string
          opened_at: string | null
          participant_cap: number
          purge_after: string | null
          request_id: string | null
          starts_at: string | null
          starts_tz: string | null
          status: string
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "rooms"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      reset_demo_room: {
        Args: { p_code: string; p_demo_code: string }
        Returns: boolean
      }
      room_moderation_state: { Args: { p_room_id: string }; Returns: Json }
      room_report: { Args: { p_room_id: string }; Returns: Json }
      save_question_answer: {
        Args: {
          p_answer: string | null
          p_mark_answered?: boolean
          p_question_id: string
          p_room_id: string
        }
        Returns: {
          answer_body: string | null
          answered_at: string | null
          body: string
          created_at: string
          id: string
          participant_id: string | null
          pinned: boolean
          request_id: string | null
          room_id: string
          status: string
          vote_count: number
        }
        SetofOptions: {
          from: "*"
          to: "questions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      sanction_participant_name: {
        Args: { p_model: string; p_participant_id: string; p_room_id: string }
        Returns: string
      }
      schema_catalog: { Args: never; Returns: Json }
      set_participant_name: {
        Args: { p_name: string; p_participant_id: string; p_room_id: string }
        Returns: undefined
      }
      set_question_pinned: {
        Args: { p_pinned: boolean; p_question_id: string; p_room_id: string }
        Returns: {
          answer_body: string | null
          answered_at: string | null
          body: string
          created_at: string
          id: string
          participant_id: string | null
          pinned: boolean
          request_id: string | null
          room_id: string
          status: string
          vote_count: number
        }
        SetofOptions: {
          from: "*"
          to: "questions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      set_question_status: {
        Args: {
          p_from: string[]
          p_question_id: string
          p_room_id: string
          p_to: string
        }
        Returns: {
          answer_body: string | null
          answered_at: string | null
          body: string
          created_at: string
          id: string
          participant_id: string | null
          pinned: boolean
          request_id: string | null
          room_id: string
          status: string
          vote_count: number
        }
        SetofOptions: {
          from: "*"
          to: "questions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      set_room_moderation: {
        Args: {
          p_ai_allowance?: number
          p_moderated: boolean
          p_moderation?: string
          p_pending_token: string
          p_room_id: string
        }
        Returns: Json
      }
      set_survey_results_public: {
        Args: { p_public: boolean; p_room_id: string; p_survey_id: string }
        Returns: {
          closed_at: string | null
          correct_option_id: string | null
          created_at: string
          id: string
          kind: string
          launched_at: string | null
          mode: string | null
          position: number
          question: string
          rating_max_label: string | null
          rating_min_label: string | null
          request_id: string | null
          results_public: boolean
          room_id: string
          status: string
        }
        SetofOptions: {
          from: "*"
          to: "surveys"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      set_vote: {
        Args: {
          p_participant_id: string
          p_question_id: string
          p_voted: boolean
        }
        Returns: {
          voted: boolean
          votes: number
        }[]
      }
      survey_results: {
        Args: { p_room_id: string; p_survey_id: string }
        Returns: Json
      }
      toggle_vote: {
        Args: { p_participant_id: string; p_question_id: string }
        Returns: {
          voted: boolean
          votes: number
        }[]
      }
      update_prepared_room: {
        Args: {
          p_name: string
          p_room_id: string
          p_starts_at?: string
          p_starts_tz?: string
        }
        Returns: {
          ai_question_allowance: number | null
          branding_enabled: boolean
          closed_at: string | null
          code: string
          created_at: string
          description: string | null
          duplicated_from: string | null
          id: string
          moderation: string
          moderated: boolean
          name: string
          opened_at: string | null
          participant_cap: number
          purge_after: string | null
          request_id: string | null
          starts_at: string | null
          starts_tz: string | null
          status: string
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "rooms"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      update_room_name: {
        Args: { p_name: string; p_room_id: string }
        Returns: {
          ai_question_allowance: number | null
          branding_enabled: boolean
          closed_at: string | null
          code: string
          created_at: string
          description: string | null
          duplicated_from: string | null
          id: string
          moderation: string
          moderated: boolean
          name: string
          opened_at: string | null
          participant_cap: number
          purge_after: string | null
          request_id: string | null
          starts_at: string | null
          starts_tz: string | null
          status: string
          workspace_id: string
        }
        SetofOptions: {
          from: "*"
          to: "rooms"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      update_survey: {
        Args: {
          p_correct_position?: number
          p_kind?: string
          p_mode: string
          p_options: string[]
          p_question: string
          p_rating_max_label?: string
          p_rating_min_label?: string
          p_results_public: boolean
          p_room_id: string
          p_scores?: number[]
          p_survey_id: string
        }
        Returns: {
          closed_at: string | null
          correct_option_id: string | null
          created_at: string
          id: string
          kind: string
          launched_at: string | null
          mode: string | null
          position: number
          question: string
          rating_max_label: string | null
          rating_min_label: string | null
          request_id: string | null
          results_public: boolean
          room_id: string
          status: string
        }
        SetofOptions: {
          from: "*"
          to: "surveys"
          isOneToOne: true
          isSetofReturn: false
        }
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
    Enums: {},
  },
} as const
