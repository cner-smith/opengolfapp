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
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      course_submissions: {
        Row: {
          created_at: string
          id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          user_id?: string
        }
        Relationships: []
      }
      course_tees: {
        Row: {
          course_id: string
          course_rating: number | null
          created_at: string
          created_by: string | null
          id: string
          is_primary: boolean
          par: number | null
          slope_rating: number | null
          tee_color: string
          tee_name: string | null
          total_yards: number | null
        }
        Insert: {
          course_id: string
          course_rating?: number | null
          created_at?: string
          created_by?: string | null
          id?: string
          is_primary?: boolean
          par?: number | null
          slope_rating?: number | null
          tee_color: string
          tee_name?: string | null
          total_yards?: number | null
        }
        Update: {
          course_id?: string
          course_rating?: number | null
          created_at?: string
          created_by?: string | null
          id?: string
          is_primary?: boolean
          par?: number | null
          slope_rating?: number | null
          tee_color?: string
          tee_name?: string | null
          total_yards?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "course_tees_course_id_fkey"
            columns: ["course_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "course_tees_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      courses: {
        Row: {
          address: string | null
          approved_at: string | null
          city: string | null
          closed_hides_greens: boolean
          closed_reason: string | null
          country: string | null
          created_at: string
          created_by: string | null
          external_id: string | null
          facility_id: string | null
          hole_count: number | null
          id: string
          lat: number | null
          lng: number | null
          merged_into: string | null
          name: string
          needs_remap: boolean
          state: string | null
          total_par: number | null
          total_yards: number | null
          unit_name: string | null
          unit_order: number | null
          website: string | null
        }
        Insert: {
          address?: string | null
          approved_at?: string | null
          city?: string | null
          closed_hides_greens?: boolean
          closed_reason?: string | null
          country?: string | null
          created_at?: string
          created_by?: string | null
          external_id?: string | null
          facility_id?: string | null
          hole_count?: number | null
          id?: string
          lat?: number | null
          lng?: number | null
          merged_into?: string | null
          name: string
          needs_remap?: boolean
          state?: string | null
          total_par?: number | null
          total_yards?: number | null
          unit_name?: string | null
          unit_order?: number | null
          website?: string | null
        }
        Update: {
          address?: string | null
          approved_at?: string | null
          city?: string | null
          closed_hides_greens?: boolean
          closed_reason?: string | null
          country?: string | null
          created_at?: string
          created_by?: string | null
          external_id?: string | null
          facility_id?: string | null
          hole_count?: number | null
          id?: string
          lat?: number | null
          lng?: number | null
          merged_into?: string | null
          name?: string
          needs_remap?: boolean
          state?: string | null
          total_par?: number | null
          total_yards?: number | null
          unit_name?: string | null
          unit_order?: number | null
          website?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "courses_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "courses_facility_id_fkey"
            columns: ["facility_id"]
            isOneToOne: false
            referencedRelation: "facilities"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "courses_merged_into_fkey"
            columns: ["merged_into"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id"]
          },
        ]
      }
      crawl_state: {
        Row: {
          error_message: string | null
          id: string
          items_processed: number
          last_crawled_at: string | null
          status: string
          updated_at: string
        }
        Insert: {
          error_message?: string | null
          id: string
          items_processed?: number
          last_crawled_at?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          error_message?: string | null
          id?: string
          items_processed?: number
          last_crawled_at?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      drills: {
        Row: {
          category: string | null
          contributor: string | null
          created_at: string
          description: string | null
          drill_type: string
          duration_min: number | null
          facility: string[] | null
          goals: string[]
          id: string
          instructions: string | null
          name: string
          skill_levels: string[] | null
          source: string | null
          source_url: string | null
          target_template: Json | null
          targets: string[]
          verified: boolean
        }
        Insert: {
          category?: string | null
          contributor?: string | null
          created_at?: string
          description?: string | null
          drill_type?: string
          duration_min?: number | null
          facility?: string[] | null
          goals?: string[]
          id?: string
          instructions?: string | null
          name: string
          skill_levels?: string[] | null
          source?: string | null
          source_url?: string | null
          target_template?: Json | null
          targets?: string[]
          verified?: boolean
        }
        Update: {
          category?: string | null
          contributor?: string | null
          created_at?: string
          description?: string | null
          drill_type?: string
          duration_min?: number | null
          facility?: string[] | null
          goals?: string[]
          id?: string
          instructions?: string | null
          name?: string
          skill_levels?: string[] | null
          source?: string | null
          source_url?: string | null
          target_template?: Json | null
          targets?: string[]
          verified?: boolean
        }
        Relationships: []
      }
      facilities: {
        Row: {
          address: string | null
          city: string | null
          country: string | null
          created_at: string
          id: string
          lat: number | null
          lng: number | null
          name: string
          state: string | null
          website: string | null
        }
        Insert: {
          address?: string | null
          city?: string | null
          country?: string | null
          created_at?: string
          id?: string
          lat?: number | null
          lng?: number | null
          name: string
          state?: string | null
          website?: string | null
        }
        Update: {
          address?: string | null
          city?: string | null
          country?: string | null
          created_at?: string
          id?: string
          lat?: number | null
          lng?: number | null
          name?: string
          state?: string | null
          website?: string | null
        }
        Relationships: []
      }
      green_maps: {
        Row: {
          area_m2: number
          bunkers: string[] | null
          grid: string | null
          grid_flag_reason: string | null
          grid_flagged: boolean
          grid_flown_on: string | null
          grid_lat0: number | null
          grid_lng0: number | null
          grid_source: string | null
          hole_id: string
          outline: string
          outline_flag_reason: string | null
          outline_flagged: boolean
          outline_score: number | null
          outline_source: string
          updated_at: string
        }
        Insert: {
          area_m2: number
          bunkers?: string[] | null
          grid?: string | null
          grid_flag_reason?: string | null
          grid_flagged?: boolean
          grid_flown_on?: string | null
          grid_lat0?: number | null
          grid_lng0?: number | null
          grid_source?: string | null
          hole_id: string
          outline: string
          outline_flag_reason?: string | null
          outline_flagged?: boolean
          outline_score?: number | null
          outline_source: string
          updated_at?: string
        }
        Update: {
          area_m2?: number
          bunkers?: string[] | null
          grid?: string | null
          grid_flag_reason?: string | null
          grid_flagged?: boolean
          grid_flown_on?: string | null
          grid_lat0?: number | null
          grid_lng0?: number | null
          grid_source?: string | null
          hole_id?: string
          outline?: string
          outline_flag_reason?: string | null
          outline_flagged?: boolean
          outline_score?: number | null
          outline_source?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "green_maps_hole_id_fkey"
            columns: ["hole_id"]
            isOneToOne: true
            referencedRelation: "holes"
            referencedColumns: ["id"]
          },
        ]
      }
      green_reports: {
        Row: {
          created_at: string
          hole_id: string
          reason: string
          user_id: string
        }
        Insert: {
          created_at?: string
          hole_id: string
          reason: string
          user_id?: string
        }
        Update: {
          created_at?: string
          hole_id?: string
          reason?: string
          user_id?: string
        }
        Relationships: []
      }
      hole_scores: {
        Row: {
          fairway_hit: boolean | null
          finished_at: string | null
          gir: boolean | null
          green_stimp: number | null
          hole_id: string
          id: string
          par: number | null
          penalties: number
          pin_lat: number | null
          pin_lng: number | null
          putts: number | null
          round_id: string
          score: number
          sg_approach: number | null
          sg_around_green: number | null
          sg_off_tee: number | null
          sg_putting: number | null
          stroke_index: number | null
        }
        Insert: {
          fairway_hit?: boolean | null
          finished_at?: string | null
          gir?: boolean | null
          green_stimp?: number | null
          hole_id: string
          id?: string
          par?: number | null
          penalties?: number
          pin_lat?: number | null
          pin_lng?: number | null
          putts?: number | null
          round_id: string
          score: number
          sg_approach?: number | null
          sg_around_green?: number | null
          sg_off_tee?: number | null
          sg_putting?: number | null
          stroke_index?: number | null
        }
        Update: {
          fairway_hit?: boolean | null
          finished_at?: string | null
          gir?: boolean | null
          green_stimp?: number | null
          hole_id?: string
          id?: string
          par?: number | null
          penalties?: number
          pin_lat?: number | null
          pin_lng?: number | null
          putts?: number | null
          round_id?: string
          score?: number
          sg_approach?: number | null
          sg_around_green?: number | null
          sg_off_tee?: number | null
          sg_putting?: number | null
          stroke_index?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "hole_scores_hole_id_fkey"
            columns: ["hole_id"]
            isOneToOne: false
            referencedRelation: "holes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "hole_scores_round_id_fkey"
            columns: ["round_id"]
            isOneToOne: false
            referencedRelation: "rounds"
            referencedColumns: ["id"]
          },
        ]
      }
      holes: {
        Row: {
          course_id: string
          id: string
          loop_of: string | null
          number: number
          par: number
          par_source: string | null
          pin_lat: number | null
          pin_lng: number | null
          stroke_index: number | null
          tee_lat: number | null
          tee_lng: number | null
          yards: number | null
        }
        Insert: {
          course_id: string
          id?: string
          loop_of?: string | null
          number: number
          par: number
          par_source?: string | null
          pin_lat?: number | null
          pin_lng?: number | null
          stroke_index?: number | null
          tee_lat?: number | null
          tee_lng?: number | null
          yards?: number | null
        }
        Update: {
          course_id?: string
          id?: string
          loop_of?: string | null
          number?: number
          par?: number
          par_source?: string | null
          pin_lat?: number | null
          pin_lng?: number | null
          stroke_index?: number | null
          tee_lat?: number | null
          tee_lng?: number | null
          yards?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "holes_course_id_fkey"
            columns: ["course_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "holes_loop_of_fkey"
            columns: ["loop_of"]
            isOneToOne: false
            referencedRelation: "holes"
            referencedColumns: ["id"]
          },
        ]
      }
      hole_tees: {
        Row: {
          course_tee_id: string
          hole_id: string
          id: string
          par: number | null
          stroke_index: number | null
          tee_lat: number | null
          tee_lng: number | null
          yards: number | null
        }
        Insert: {
          course_tee_id: string
          hole_id: string
          id?: string
          par?: number | null
          stroke_index?: number | null
          tee_lat?: number | null
          tee_lng?: number | null
          yards?: number | null
        }
        Update: {
          course_tee_id?: string
          hole_id?: string
          id?: string
          par?: number | null
          stroke_index?: number | null
          tee_lat?: number | null
          tee_lng?: number | null
          yards?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "hole_tees_course_tee_id_fkey"
            columns: ["course_tee_id"]
            isOneToOne: false
            referencedRelation: "course_tees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "hole_tees_hole_id_fkey"
            columns: ["hole_id"]
            isOneToOne: false
            referencedRelation: "holes"
            referencedColumns: ["id"]
          },
        ]
      }
      player_green_outlines: {
        Row: {
          created_at: string
          hole_id: string
          outline: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          hole_id: string
          outline: string
          updated_at?: string
          user_id?: string
        }
        Update: {
          created_at?: string
          hole_id?: string
          outline?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      practice_plans: {
        Row: {
          ai_insight: string | null
          based_on_rounds: number | null
          coach_note: string | null
          completed_drill_ids: string[]
          drills: Json | null
          feedback: string | null
          focus_areas: Json | null
          generated_at: string
          id: string
          raw_model_output: Json | null
          user_id: string
          valid_until: string | null
        }
        Insert: {
          ai_insight?: string | null
          based_on_rounds?: number | null
          coach_note?: string | null
          completed_drill_ids?: string[]
          drills?: Json | null
          feedback?: string | null
          focus_areas?: Json | null
          generated_at?: string
          id?: string
          raw_model_output?: Json | null
          user_id: string
          valid_until?: string | null
        }
        Update: {
          ai_insight?: string | null
          based_on_rounds?: number | null
          coach_note?: string | null
          completed_drill_ids?: string[]
          drills?: Json | null
          feedback?: string | null
          focus_areas?: Json | null
          generated_at?: string
          id?: string
          raw_model_output?: Json | null
          user_id?: string
          valid_until?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "practice_plans_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          distance_unit: string
          plays_left_handed: boolean
          email_round_summaries_enabled: boolean
          facilities: string[] | null
          goal: string | null
          handicap_index: number | null
          id: string
          onboarding_completed: boolean
          play_frequency: string | null
          play_style: string | null
          skill_level: string | null
          updated_at: string
          username: string | null
        }
        Insert: {
          created_at?: string
          distance_unit?: string
          plays_left_handed?: boolean
          email_round_summaries_enabled?: boolean
          facilities?: string[] | null
          goal?: string | null
          handicap_index?: number | null
          id: string
          onboarding_completed?: boolean
          play_frequency?: string | null
          play_style?: string | null
          skill_level?: string | null
          updated_at?: string
          username?: string | null
        }
        Update: {
          created_at?: string
          distance_unit?: string
          plays_left_handed?: boolean
          email_round_summaries_enabled?: boolean
          facilities?: string[] | null
          goal?: string | null
          handicap_index?: number | null
          id?: string
          onboarding_completed?: boolean
          play_frequency?: string | null
          play_style?: string | null
          skill_level?: string | null
          updated_at?: string
          username?: string | null
        }
        Relationships: []
      }
      rounds: {
        Row: {
          capture_mode: string
          completed_at: string | null
          course_id: string
          course_tee_id: string | null
          created_at: string
          fairways_hit: number | null
          fairways_total: number | null
          gir: number | null
          green_stimp: number | null
          hole_count: number | null
          id: string
          import_id: string | null
          notes: string | null
          played_at: string
          score_differential: number | null
          sg_approach: number | null
          sg_around_green: number | null
          sg_off_tee: number | null
          sg_putting: number | null
          sg_total: number | null
          summary_email_sent_at: string | null
          tee_color: string | null
          total_putts: number | null
          total_score: number | null
          user_id: string
        }
        Insert: {
          capture_mode?: string
          completed_at?: string | null
          course_id: string
          course_tee_id?: string | null
          created_at?: string
          fairways_hit?: number | null
          fairways_total?: number | null
          gir?: number | null
          green_stimp?: number | null
          hole_count?: number | null
          id?: string
          import_id?: string | null
          notes?: string | null
          played_at: string
          score_differential?: number | null
          sg_approach?: number | null
          sg_around_green?: number | null
          sg_off_tee?: number | null
          sg_putting?: number | null
          sg_total?: number | null
          summary_email_sent_at?: string | null
          tee_color?: string | null
          total_putts?: number | null
          total_score?: number | null
          user_id: string
        }
        Update: {
          capture_mode?: string
          completed_at?: string | null
          course_id?: string
          course_tee_id?: string | null
          created_at?: string
          fairways_hit?: number | null
          fairways_total?: number | null
          gir?: number | null
          green_stimp?: number | null
          hole_count?: number | null
          id?: string
          import_id?: string | null
          notes?: string | null
          played_at?: string
          score_differential?: number | null
          sg_approach?: number | null
          sg_around_green?: number | null
          sg_off_tee?: number | null
          sg_putting?: number | null
          sg_total?: number | null
          summary_email_sent_at?: string | null
          tee_color?: string | null
          total_putts?: number | null
          total_score?: number | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "rounds_course_id_fkey"
            columns: ["course_id"]
            isOneToOne: false
            referencedRelation: "courses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "rounds_course_tee_id_fkey"
            columns: ["course_tee_id"]
            isOneToOne: false
            referencedRelation: "course_tees"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "rounds_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      shared_green_outlines: {
        Row: {
          hole_id: string
          outline: string
          players: number
          updated_at: string
        }
        Insert: {
          hole_id: string
          outline: string
          players: number
          updated_at?: string
        }
        Update: {
          hole_id?: string
          outline?: string
          players?: number
          updated_at?: string
        }
        Relationships: []
      }
      shots: {
        Row: {
          aim_lat: number | null
          aim_lng: number | null
          aim_offset_yards: number | null
          break_direction: string | null
          break_direction_horizontal: string | null
          break_direction_vertical: string | null
          club: string | null
          created_at: string
          distance_to_target: number | null
          end_lat: number | null
          end_lng: number | null
          green_speed: string | null
          hole_score_id: string
          id: string
          lie_slope: string | null
          lie_slope_forward: string | null
          lie_slope_side: string | null
          lie_type: string | null
          notes: string | null
          ob: boolean
          penalty: boolean
          putt_direction_result: string | null
          putt_distance_ft: number | null
          putt_distance_result: string | null
          putt_result: string | null
          putt_slope_pct: number | null
          shot_number: number
          shot_result: string | null
          contact: string | null
          shape: string | null
          start_line: string | null
          start_lat: number | null
          start_lng: number | null
          start_source: string | null
          user_id: string
        }
        Insert: {
          aim_lat?: number | null
          aim_lng?: number | null
          aim_offset_yards?: number | null
          break_direction?: string | null
          break_direction_horizontal?: string | null
          break_direction_vertical?: string | null
          club?: string | null
          created_at?: string
          distance_to_target?: number | null
          end_lat?: number | null
          end_lng?: number | null
          green_speed?: string | null
          hole_score_id: string
          id?: string
          lie_slope?: string | null
          lie_slope_forward?: string | null
          lie_slope_side?: string | null
          lie_type?: string | null
          notes?: string | null
          ob?: boolean
          penalty?: boolean
          putt_direction_result?: string | null
          putt_distance_ft?: number | null
          putt_distance_result?: string | null
          putt_result?: string | null
          putt_slope_pct?: number | null
          shot_number: number
          shot_result?: string | null
          contact?: string | null
          shape?: string | null
          start_line?: string | null
          start_lat?: number | null
          start_lng?: number | null
          start_source?: string | null
          user_id: string
        }
        Update: {
          aim_lat?: number | null
          aim_lng?: number | null
          aim_offset_yards?: number | null
          break_direction?: string | null
          break_direction_horizontal?: string | null
          break_direction_vertical?: string | null
          club?: string | null
          created_at?: string
          distance_to_target?: number | null
          end_lat?: number | null
          end_lng?: number | null
          green_speed?: string | null
          hole_score_id?: string
          id?: string
          lie_slope?: string | null
          lie_slope_forward?: string | null
          lie_slope_side?: string | null
          lie_type?: string | null
          notes?: string | null
          ob?: boolean
          penalty?: boolean
          putt_direction_result?: string | null
          putt_distance_ft?: number | null
          putt_distance_result?: string | null
          putt_result?: string | null
          putt_slope_pct?: number | null
          shot_number?: number
          shot_result?: string | null
          contact?: string | null
          shape?: string | null
          start_line?: string | null
          start_lat?: number | null
          start_lng?: number | null
          start_source?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "shots_hole_score_id_fkey"
            columns: ["hole_score_id"]
            isOneToOne: false
            referencedRelation: "hole_scores"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shots_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      user_clubs: {
        Row: {
          club_type: string
          created_at: string
          id: string
          in_bag: boolean
          loft: number | null
          name: string
          sort_order: number
          typical_distance_yards: number | null
          user_id: string
        }
        Insert: {
          club_type: string
          created_at?: string
          id?: string
          in_bag?: boolean
          loft?: number | null
          name: string
          sort_order?: number
          typical_distance_yards?: number | null
          user_id: string
        }
        Update: {
          club_type?: string
          created_at?: string
          id?: string
          in_bag?: boolean
          loft?: number | null
          name?: string
          sort_order?: number
          typical_distance_yards?: number | null
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      admin_odd_hole_course_count: { Args: never; Returns: number }
      delete_my_account: { Args: never; Returns: undefined }
      delete_shot: { Args: { p_shot_id: string }; Returns: boolean }
      fill_course_stroke_index: {
        Args: { p_round_id: string }
        Returns: number
      }
      insert_shot: {
        Args: {
          p_id: string
          p_after_shot_id: string
          p_start_lat: number
          p_start_lng: number
          p_distance_to_target: number | null
        }
        Returns: boolean
      }
      insert_synthetic_hole: {
        Args: {
          p_course_id: string
          p_number: number
          p_par: number
          p_round_id: string
        }
        Returns: string
      }
      merge_duplicate_courses: { Args: { p_plan: Json }; Returns: Json }
      plan_generations_this_month: { Args: never; Returns: number }
      search_courses: {
        Args: {
          result_limit?: number
          search_query: string
          user_lat?: number
          user_lng?: number
        }
        Returns: {
          address: string | null
          city: string | null
          closed_hides_greens: boolean
          closed_reason: string | null
          country: string | null
          created_at: string
          created_by: string | null
          external_id: string | null
          facility_id: string | null
          hole_count: number | null
          id: string
          lat: number | null
          lng: number | null
          merged_into: string | null
          name: string
          needs_remap: boolean
          state: string | null
          total_par: number | null
          total_yards: number | null
          unit_name: string | null
          unit_order: number | null
          website: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "courses"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      show_limit: { Args: never; Returns: number }
      show_trgm: { Args: { "": string }; Returns: string[] }
      update_club_order: {
        Args: { p_club_ids: string[]; p_orders: number[]; p_user_id: string }
        Returns: undefined
      }
      update_hole_tee: {
        Args: {
          p_hole_id: string
          p_round_id: string
          p_tee_lat: number
          p_tee_lng: number
        }
        Returns: undefined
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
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
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {},
  },
} as const
