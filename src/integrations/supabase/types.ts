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
      audit_logs: {
        Row: {
          action: string
          actor_user_id: string | null
          actor_username: string | null
          after_json: Json | null
          before_json: Json | null
          created_at: string
          id: string
          target_id: string | null
          target_type: string | null
        }
        Insert: {
          action: string
          actor_user_id?: string | null
          actor_username?: string | null
          after_json?: Json | null
          before_json?: Json | null
          created_at?: string
          id?: string
          target_id?: string | null
          target_type?: string | null
        }
        Update: {
          action?: string
          actor_user_id?: string | null
          actor_username?: string | null
          after_json?: Json | null
          before_json?: Json | null
          created_at?: string
          id?: string
          target_id?: string | null
          target_type?: string | null
        }
        Relationships: []
      }
      canonical_provider_state: {
        Row: {
          balances_json: Json
          block_reason: string | null
          connection_state: string
          created_at: string
          drift_pct: number
          free_balance_usd: number
          gross_balance_usd: number
          id: string
          internal_balance_usd: number
          last_error: string | null
          last_sync_at: string | null
          latency_ms: number
          locked_balance_usd: number
          open_exposure_usd: number
          orders_json: Json
          positions_json: Json
          provider_code: string
          quote_currency: string
          resync_count: number
          rules_json: Json
          singleton: boolean
          trading_blocked: boolean
          updated_at: string
        }
        Insert: {
          balances_json?: Json
          block_reason?: string | null
          connection_state?: string
          created_at?: string
          drift_pct?: number
          free_balance_usd?: number
          gross_balance_usd?: number
          id?: string
          internal_balance_usd?: number
          last_error?: string | null
          last_sync_at?: string | null
          latency_ms?: number
          locked_balance_usd?: number
          open_exposure_usd?: number
          orders_json?: Json
          positions_json?: Json
          provider_code?: string
          quote_currency?: string
          resync_count?: number
          rules_json?: Json
          singleton?: boolean
          trading_blocked?: boolean
          updated_at?: string
        }
        Update: {
          balances_json?: Json
          block_reason?: string | null
          connection_state?: string
          created_at?: string
          drift_pct?: number
          free_balance_usd?: number
          gross_balance_usd?: number
          id?: string
          internal_balance_usd?: number
          last_error?: string | null
          last_sync_at?: string | null
          latency_ms?: number
          locked_balance_usd?: number
          open_exposure_usd?: number
          orders_json?: Json
          positions_json?: Json
          provider_code?: string
          quote_currency?: string
          resync_count?: number
          rules_json?: Json
          singleton?: boolean
          trading_blocked?: boolean
          updated_at?: string
        }
        Relationships: []
      }
      copilot_offers: {
        Row: {
          auto_mode_evaluation: Json
          confidence: number
          copilot_reason: string | null
          created_at: string
          cycle_id: string | null
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          decision_payload: Json
          entry_price: number
          environment_code: string
          expected_net_pnl_usd: number
          expires_at: string
          id: string
          notional_usd: number
          pair: string
          position_id: string | null
          regime: string | null
          required_confidence: number
          size_reduction_factor: number
          soft_passed: string[]
          status: string
          strategy_id: string
          updated_at: string
        }
        Insert: {
          auto_mode_evaluation?: Json
          confidence?: number
          copilot_reason?: string | null
          created_at?: string
          cycle_id?: string | null
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          decision_payload?: Json
          entry_price?: number
          environment_code?: string
          expected_net_pnl_usd?: number
          expires_at?: string
          id?: string
          notional_usd?: number
          pair: string
          position_id?: string | null
          regime?: string | null
          required_confidence?: number
          size_reduction_factor?: number
          soft_passed?: string[]
          status?: string
          strategy_id: string
          updated_at?: string
        }
        Update: {
          auto_mode_evaluation?: Json
          confidence?: number
          copilot_reason?: string | null
          created_at?: string
          cycle_id?: string | null
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          decision_payload?: Json
          entry_price?: number
          environment_code?: string
          expected_net_pnl_usd?: number
          expires_at?: string
          id?: string
          notional_usd?: number
          pair?: string
          position_id?: string | null
          regime?: string | null
          required_confidence?: number
          size_reduction_factor?: number
          soft_passed?: string[]
          status?: string
          strategy_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "copilot_offers_position_id_fkey"
            columns: ["position_id"]
            isOneToOne: false
            referencedRelation: "positions"
            referencedColumns: ["id"]
          },
        ]
      }
      engine_control: {
        Row: {
          auto_stop_hours: number
          created_at: string
          daily_loss_limit_usd: number
          default_cooldown_minutes: number
          detection_enabled: boolean
          emergency_stopped: boolean
          frozen_since: string | null
          guard_reason: string | null
          heartbeat_at: string | null
          id: string
          last_capacity: number | null
          last_cycle_at: string | null
          orders_enabled: boolean
          paused_at: string | null
          run_state: string
          singleton: boolean
          state_reason: string | null
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          auto_stop_hours?: number
          created_at?: string
          daily_loss_limit_usd?: number
          default_cooldown_minutes?: number
          detection_enabled?: boolean
          emergency_stopped?: boolean
          frozen_since?: string | null
          guard_reason?: string | null
          heartbeat_at?: string | null
          id?: string
          last_capacity?: number | null
          last_cycle_at?: string | null
          orders_enabled?: boolean
          paused_at?: string | null
          run_state?: string
          singleton?: boolean
          state_reason?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          auto_stop_hours?: number
          created_at?: string
          daily_loss_limit_usd?: number
          default_cooldown_minutes?: number
          detection_enabled?: boolean
          emergency_stopped?: boolean
          frozen_since?: string | null
          guard_reason?: string | null
          heartbeat_at?: string | null
          id?: string
          last_capacity?: number | null
          last_cycle_at?: string | null
          orders_enabled?: boolean
          paused_at?: string | null
          run_state?: string
          singleton?: boolean
          state_reason?: string | null
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      engine_cooldowns: {
        Row: {
          created_at: string
          id: string
          pair: string
          reason: string | null
          strategy_id: string
          until_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          pair: string
          reason?: string | null
          strategy_id: string
          until_at: string
        }
        Update: {
          created_at?: string
          id?: string
          pair?: string
          reason?: string | null
          strategy_id?: string
          until_at?: string
        }
        Relationships: []
      }
      environment_config: {
        Row: {
          alerts_enabled: boolean
          created_at: string
          environment_code: string
          id: string
          label: string
          logs_level: string
          order_submission_allowed: boolean
          read_only_mode: boolean
          simulation_enabled: boolean
          trading_enabled: boolean
          updated_at: string
        }
        Insert: {
          alerts_enabled?: boolean
          created_at?: string
          environment_code: string
          id?: string
          label: string
          logs_level?: string
          order_submission_allowed?: boolean
          read_only_mode?: boolean
          simulation_enabled?: boolean
          trading_enabled?: boolean
          updated_at?: string
        }
        Update: {
          alerts_enabled?: boolean
          created_at?: string
          environment_code?: string
          id?: string
          label?: string
          logs_level?: string
          order_submission_allowed?: boolean
          read_only_mode?: boolean
          simulation_enabled?: boolean
          trading_enabled?: boolean
          updated_at?: string
        }
        Relationships: []
      }
      market_candles_cache: {
        Row: {
          candle_count: number
          candles_json: Json
          created_at: string
          fetched_at: string
          id: string
          last_candle_at: string | null
          pair: string
          timeframe: string
          updated_at: string
        }
        Insert: {
          candle_count?: number
          candles_json?: Json
          created_at?: string
          fetched_at?: string
          id?: string
          last_candle_at?: string | null
          pair: string
          timeframe: string
          updated_at?: string
        }
        Update: {
          candle_count?: number
          candles_json?: Json
          created_at?: string
          fetched_at?: string
          id?: string
          last_candle_at?: string | null
          pair?: string
          timeframe?: string
          updated_at?: string
        }
        Relationships: []
      }
      market_indicators_cache: {
        Row: {
          computed_at: string
          constants_json: Json
          created_at: string
          id: string
          indicators_json: Json
          pair: string
          updated_at: string
        }
        Insert: {
          computed_at?: string
          constants_json?: Json
          created_at?: string
          id?: string
          indicators_json?: Json
          pair: string
          updated_at?: string
        }
        Update: {
          computed_at?: string
          constants_json?: Json
          created_at?: string
          id?: string
          indicators_json?: Json
          pair?: string
          updated_at?: string
        }
        Relationships: []
      }
      market_orderbook_cache: {
        Row: {
          ask_depth_top_n: number
          best_ask: number
          best_bid: number
          bid_depth_top_n: number
          created_at: string
          fetched_at: string
          id: string
          imbalance_ratio: number
          levels_json: Json
          pair: string
          spread_absolute: number
          spread_percent: number
          updated_at: string
        }
        Insert: {
          ask_depth_top_n?: number
          best_ask?: number
          best_bid?: number
          bid_depth_top_n?: number
          created_at?: string
          fetched_at?: string
          id?: string
          imbalance_ratio?: number
          levels_json?: Json
          pair: string
          spread_absolute?: number
          spread_percent?: number
          updated_at?: string
        }
        Update: {
          ask_depth_top_n?: number
          best_ask?: number
          best_bid?: number
          bid_depth_top_n?: number
          created_at?: string
          fetched_at?: string
          id?: string
          imbalance_ratio?: number
          levels_json?: Json
          pair?: string
          spread_absolute?: number
          spread_percent?: number
          updated_at?: string
        }
        Relationships: []
      }
      market_pairs_cache: {
        Row: {
          active: boolean
          amount_increment: number
          base_asset: string
          created_at: string
          fetched_at: string
          id: string
          max_order_amount: number
          min_order_amount: number
          pair: string
          quote_asset: string
          raw_json: Json
          size_increment: number
          tick_size: number
          updated_at: string
        }
        Insert: {
          active?: boolean
          amount_increment?: number
          base_asset: string
          created_at?: string
          fetched_at?: string
          id?: string
          max_order_amount?: number
          min_order_amount?: number
          pair: string
          quote_asset?: string
          raw_json?: Json
          size_increment?: number
          tick_size?: number
          updated_at?: string
        }
        Update: {
          active?: boolean
          amount_increment?: number
          base_asset?: string
          created_at?: string
          fetched_at?: string
          id?: string
          max_order_amount?: number
          min_order_amount?: number
          pair?: string
          quote_asset?: string
          raw_json?: Json
          size_increment?: number
          tick_size?: number
          updated_at?: string
        }
        Relationships: []
      }
      market_regime_cache: {
        Row: {
          bias: string
          computed_at: string
          created_at: string
          details_json: Json
          id: string
          pair: string
          regime: string
          scope: string
          score: number
          updated_at: string
        }
        Insert: {
          bias?: string
          computed_at?: string
          created_at?: string
          details_json?: Json
          id?: string
          pair?: string
          regime?: string
          scope: string
          score?: number
          updated_at?: string
        }
        Update: {
          bias?: string
          computed_at?: string
          created_at?: string
          details_json?: Json
          id?: string
          pair?: string
          regime?: string
          scope?: string
          score?: number
          updated_at?: string
        }
        Relationships: []
      }
      market_tickers_cache: {
        Row: {
          created_at: string
          fetched_at: string
          high_24h: number
          id: string
          last_price: number
          low_24h: number
          pair: string
          price_change_24h: number
          updated_at: string
          volume_24h: number
        }
        Insert: {
          created_at?: string
          fetched_at?: string
          high_24h?: number
          id?: string
          last_price?: number
          low_24h?: number
          pair: string
          price_change_24h?: number
          updated_at?: string
          volume_24h?: number
        }
        Update: {
          created_at?: string
          fetched_at?: string
          high_24h?: number
          id?: string
          last_price?: number
          low_24h?: number
          pair?: string
          price_change_24h?: number
          updated_at?: string
          volume_24h?: number
        }
        Relationships: []
      }
      notifications: {
        Row: {
          aggregate_key: string | null
          archived_at: string | null
          category: string
          created_at: string
          id: string
          last_occurrence_at: string
          message: string
          occurrence_count: number
          pair: string | null
          payload_json: Json
          priority: string
          read_at: string | null
          strategy_id: string | null
          title: string
          updated_at: string
        }
        Insert: {
          aggregate_key?: string | null
          archived_at?: string | null
          category: string
          created_at?: string
          id?: string
          last_occurrence_at?: string
          message?: string
          occurrence_count?: number
          pair?: string | null
          payload_json?: Json
          priority?: string
          read_at?: string | null
          strategy_id?: string | null
          title: string
          updated_at?: string
        }
        Update: {
          aggregate_key?: string | null
          archived_at?: string | null
          category?: string
          created_at?: string
          id?: string
          last_occurrence_at?: string
          message?: string
          occurrence_count?: number
          pair?: string | null
          payload_json?: Json
          priority?: string
          read_at?: string | null
          strategy_id?: string | null
          title?: string
          updated_at?: string
        }
        Relationships: []
      }
      order_events: {
        Row: {
          confidence: number | null
          created_at: string
          cycle_id: string | null
          entry_price: number | null
          environment_code: string
          event_key: string
          expected_net_pnl_usd: number | null
          first_seen_at: string
          id: string
          last_seen_at: string
          notional_usd: number | null
          occurrence_count: number
          pair: string
          payload_json: Json
          position_id: string | null
          reason_detail: string | null
          regime: string | null
          rejection_reason: string | null
          side: string
          simulated: boolean
          stage: string
          status: string
          stop_loss: number | null
          strategy_id: string
          take_profit: number | null
          updated_at: string
        }
        Insert: {
          confidence?: number | null
          created_at?: string
          cycle_id?: string | null
          entry_price?: number | null
          environment_code?: string
          event_key: string
          expected_net_pnl_usd?: number | null
          first_seen_at?: string
          id?: string
          last_seen_at?: string
          notional_usd?: number | null
          occurrence_count?: number
          pair: string
          payload_json?: Json
          position_id?: string | null
          reason_detail?: string | null
          regime?: string | null
          rejection_reason?: string | null
          side?: string
          simulated?: boolean
          stage?: string
          status: string
          stop_loss?: number | null
          strategy_id: string
          take_profit?: number | null
          updated_at?: string
        }
        Update: {
          confidence?: number | null
          created_at?: string
          cycle_id?: string | null
          entry_price?: number | null
          environment_code?: string
          event_key?: string
          expected_net_pnl_usd?: number | null
          first_seen_at?: string
          id?: string
          last_seen_at?: string
          notional_usd?: number | null
          occurrence_count?: number
          pair?: string
          payload_json?: Json
          position_id?: string | null
          reason_detail?: string | null
          regime?: string | null
          rejection_reason?: string | null
          side?: string
          simulated?: boolean
          stage?: string
          status?: string
          stop_loss?: number | null
          strategy_id?: string
          take_profit?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "order_events_position_id_fkey"
            columns: ["position_id"]
            isOneToOne: false
            referencedRelation: "positions"
            referencedColumns: ["id"]
          },
        ]
      }
      pair_strategy_config: {
        Row: {
          created_at: string
          enabled: boolean
          id: string
          pair_code: string
          params_json: Json
          priority_rank: number
          status: string
          strategy_id: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          created_at?: string
          enabled?: boolean
          id?: string
          pair_code: string
          params_json?: Json
          priority_rank?: number
          status?: string
          strategy_id: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          created_at?: string
          enabled?: boolean
          id?: string
          pair_code?: string
          params_json?: Json
          priority_rank?: number
          status?: string
          strategy_id?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      permissions: {
        Row: {
          code: string
          created_at: string
          id: string
          label: string
          updated_at: string
        }
        Insert: {
          code: string
          created_at?: string
          id?: string
          label: string
          updated_at?: string
        }
        Update: {
          code?: string
          created_at?: string
          id?: string
          label?: string
          updated_at?: string
        }
        Relationships: []
      }
      position_events: {
        Row: {
          created_at: string
          event_type: string
          id: string
          message: string
          payload_json: Json
          position_id: string
        }
        Insert: {
          created_at?: string
          event_type: string
          id?: string
          message?: string
          payload_json?: Json
          position_id: string
        }
        Update: {
          created_at?: string
          event_type?: string
          id?: string
          message?: string
          payload_json?: Json
          position_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "position_events_position_id_fkey"
            columns: ["position_id"]
            isOneToOne: false
            referencedRelation: "positions"
            referencedColumns: ["id"]
          },
        ]
      }
      positions: {
        Row: {
          close_reason: string | null
          closed_at: string | null
          confidence: number
          cost_basis: string | null
          created_at: string
          current_price: number
          cycle_id: string | null
          delta_expected_vs_realized_usd: number | null
          direction: string
          entry_price: number
          entry_reason: string
          environment_code: string
          estimated_fees_usd: number
          estimated_slippage_usd: number
          exit_price: number | null
          expected_net_pnl_usd: number | null
          fee_rate: number
          id: string
          initial_stop_loss: number
          initial_take_profit: number
          notional_usd: number
          opened_at: string
          pair: string
          peak_price: number
          protection_phase: string
          provider_code: string | null
          realized_fees_usd: number | null
          realized_gross_pnl_usd: number | null
          realized_pnl_usd: number | null
          realized_slippage_usd: number | null
          regime_at_entry: string
          simulated: boolean
          status: string
          stop_loss: number
          strategy_decision_key: string | null
          strategy_id: string
          take_profit: number
          trough_price: number
          unrealized_pnl_usd: number
          updated_at: string
        }
        Insert: {
          close_reason?: string | null
          closed_at?: string | null
          confidence?: number
          cost_basis?: string | null
          created_at?: string
          current_price?: number
          cycle_id?: string | null
          delta_expected_vs_realized_usd?: number | null
          direction?: string
          entry_price: number
          entry_reason?: string
          environment_code?: string
          estimated_fees_usd?: number
          estimated_slippage_usd?: number
          exit_price?: number | null
          expected_net_pnl_usd?: number | null
          fee_rate?: number
          id?: string
          initial_stop_loss: number
          initial_take_profit: number
          notional_usd?: number
          opened_at?: string
          pair: string
          peak_price?: number
          protection_phase?: string
          provider_code?: string | null
          realized_fees_usd?: number | null
          realized_gross_pnl_usd?: number | null
          realized_pnl_usd?: number | null
          realized_slippage_usd?: number | null
          regime_at_entry?: string
          simulated?: boolean
          status?: string
          stop_loss: number
          strategy_decision_key?: string | null
          strategy_id: string
          take_profit: number
          trough_price?: number
          unrealized_pnl_usd?: number
          updated_at?: string
        }
        Update: {
          close_reason?: string | null
          closed_at?: string | null
          confidence?: number
          cost_basis?: string | null
          created_at?: string
          current_price?: number
          cycle_id?: string | null
          delta_expected_vs_realized_usd?: number | null
          direction?: string
          entry_price?: number
          entry_reason?: string
          environment_code?: string
          estimated_fees_usd?: number
          estimated_slippage_usd?: number
          exit_price?: number | null
          expected_net_pnl_usd?: number | null
          fee_rate?: number
          id?: string
          initial_stop_loss?: number
          initial_take_profit?: number
          notional_usd?: number
          opened_at?: string
          pair?: string
          peak_price?: number
          protection_phase?: string
          provider_code?: string | null
          realized_fees_usd?: number | null
          realized_gross_pnl_usd?: number | null
          realized_pnl_usd?: number | null
          realized_slippage_usd?: number | null
          regime_at_entry?: string
          simulated?: boolean
          status?: string
          stop_loss?: number
          strategy_decision_key?: string | null
          strategy_id?: string
          take_profit?: number
          trough_price?: number
          unrealized_pnl_usd?: number
          updated_at?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          created_at: string
          display_name: string | null
          force_password_change: boolean
          id: string
          status: Database["public"]["Enums"]["user_status"]
          updated_at: string
          username: string
        }
        Insert: {
          created_at?: string
          display_name?: string | null
          force_password_change?: boolean
          id: string
          status?: Database["public"]["Enums"]["user_status"]
          updated_at?: string
          username: string
        }
        Update: {
          created_at?: string
          display_name?: string | null
          force_password_change?: boolean
          id?: string
          status?: Database["public"]["Enums"]["user_status"]
          updated_at?: string
          username?: string
        }
        Relationships: []
      }
      provider_config_metadata: {
        Row: {
          account_reference: string | null
          active_environment: string
          api_base_url: string
          connection_mode: string
          connection_status: string
          created_at: string
          id: string
          key_label: string | null
          key_scopes: string
          last_connection_error_summary: string | null
          last_connection_test_at: string | null
          last_connection_test_by: string | null
          provider_name: string
          quote_currency: string
          secret_configured: boolean
          secret_last_updated_at: string | null
          secret_last_updated_by: string | null
          updated_at: string
        }
        Insert: {
          account_reference?: string | null
          active_environment?: string
          api_base_url?: string
          connection_mode?: string
          connection_status?: string
          created_at?: string
          id?: string
          key_label?: string | null
          key_scopes?: string
          last_connection_error_summary?: string | null
          last_connection_test_at?: string | null
          last_connection_test_by?: string | null
          provider_name: string
          quote_currency?: string
          secret_configured?: boolean
          secret_last_updated_at?: string | null
          secret_last_updated_by?: string | null
          updated_at?: string
        }
        Update: {
          account_reference?: string | null
          active_environment?: string
          api_base_url?: string
          connection_mode?: string
          connection_status?: string
          created_at?: string
          id?: string
          key_label?: string | null
          key_scopes?: string
          last_connection_error_summary?: string | null
          last_connection_test_at?: string | null
          last_connection_test_by?: string | null
          provider_name?: string
          quote_currency?: string
          secret_configured?: boolean
          secret_last_updated_at?: string | null
          secret_last_updated_by?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      provider_registry: {
        Row: {
          api_base_url: string
          connection_mode: string
          connection_status: string
          created_at: string
          enabled: boolean
          id: string
          is_active: boolean
          label: string
          last_connection_test_at: string | null
          last_error: string | null
          provider_code: string
          quote_currency: string
          updated_at: string
        }
        Insert: {
          api_base_url: string
          connection_mode?: string
          connection_status?: string
          created_at?: string
          enabled?: boolean
          id?: string
          is_active?: boolean
          label: string
          last_connection_test_at?: string | null
          last_error?: string | null
          provider_code: string
          quote_currency?: string
          updated_at?: string
        }
        Update: {
          api_base_url?: string
          connection_mode?: string
          connection_status?: string
          created_at?: string
          enabled?: boolean
          id?: string
          is_active?: boolean
          label?: string
          last_connection_test_at?: string | null
          last_error?: string | null
          provider_code?: string
          quote_currency?: string
          updated_at?: string
        }
        Relationships: []
      }
      provider_secrets: {
        Row: {
          cipher_text: string
          created_at: string
          id: string
          iv: string
          provider_name: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          cipher_text: string
          created_at?: string
          id?: string
          iv: string
          provider_name: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          cipher_text?: string
          created_at?: string
          id?: string
          iv?: string
          provider_name?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      role_permissions: {
        Row: {
          created_at: string
          id: string
          permission_id: string
          role_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          permission_id: string
          role_id: string
        }
        Update: {
          created_at?: string
          id?: string
          permission_id?: string
          role_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "role_permissions_permission_id_fkey"
            columns: ["permission_id"]
            isOneToOne: false
            referencedRelation: "permissions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "role_permissions_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "roles"
            referencedColumns: ["id"]
          },
        ]
      }
      roles: {
        Row: {
          code: Database["public"]["Enums"]["app_role"]
          created_at: string
          id: string
          label: string
          updated_at: string
        }
        Insert: {
          code: Database["public"]["Enums"]["app_role"]
          created_at?: string
          id?: string
          label: string
          updated_at?: string
        }
        Update: {
          code?: Database["public"]["Enums"]["app_role"]
          created_at?: string
          id?: string
          label?: string
          updated_at?: string
        }
        Relationships: []
      }
      runtime_logs: {
        Row: {
          category: string
          created_at: string
          event_code: string
          id: string
          level: string
          message: string
          payload_json: Json | null
        }
        Insert: {
          category?: string
          created_at?: string
          event_code: string
          id?: string
          level?: string
          message: string
          payload_json?: Json | null
        }
        Update: {
          category?: string
          created_at?: string
          event_code?: string
          id?: string
          level?: string
          message?: string
          payload_json?: Json | null
        }
        Relationships: []
      }
      simulation_runs: {
        Row: {
          created_at: string
          environment_code: string
          id: string
          input_json: Json
          pair_code: string
          result_json: Json
          strategy_code: string
          triggered_by: string | null
        }
        Insert: {
          created_at?: string
          environment_code: string
          id?: string
          input_json?: Json
          pair_code: string
          result_json?: Json
          strategy_code: string
          triggered_by?: string | null
        }
        Update: {
          created_at?: string
          environment_code?: string
          id?: string
          input_json?: Json
          pair_code?: string
          result_json?: Json
          strategy_code?: string
          triggered_by?: string | null
        }
        Relationships: []
      }
      strategies_config: {
        Row: {
          created_at: string
          description: string | null
          enabled: boolean
          id: string
          label: string
          params_json: Json
          sensitivity_level: Database["public"]["Enums"]["sensitivity_level"]
          strategy_code: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          created_at?: string
          description?: string | null
          enabled?: boolean
          id?: string
          label: string
          params_json?: Json
          sensitivity_level?: Database["public"]["Enums"]["sensitivity_level"]
          strategy_code: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          created_at?: string
          description?: string | null
          enabled?: boolean
          id?: string
          label?: string
          params_json?: Json
          sensitivity_level?: Database["public"]["Enums"]["sensitivity_level"]
          strategy_code?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: []
      }
      strategy_confidence_stats: {
        Row: {
          avg_pnl_usd: number
          created_at: string
          current_threshold: number
          id: string
          last_trade_at: string | null
          pair: string
          strategy: string
          total_pnl_usd: number
          trades_count: number
          updated_at: string
          win_rate: number
          wins_count: number
        }
        Insert: {
          avg_pnl_usd?: number
          created_at?: string
          current_threshold?: number
          id?: string
          last_trade_at?: string | null
          pair: string
          strategy: string
          total_pnl_usd?: number
          trades_count?: number
          updated_at?: string
          win_rate?: number
          wins_count?: number
        }
        Update: {
          avg_pnl_usd?: number
          created_at?: string
          current_threshold?: number
          id?: string
          last_trade_at?: string | null
          pair?: string
          strategy?: string
          total_pnl_usd?: number
          trades_count?: number
          updated_at?: string
          win_rate?: number
          wins_count?: number
        }
        Relationships: []
      }
      test_sessions: {
        Row: {
          created_at: string
          created_by: string | null
          ended_at: string | null
          environment_code: string
          id: string
          label: string
          notes: string | null
          snapshot_json: Json
          started_at: string
          status: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          ended_at?: string | null
          environment_code?: string
          id?: string
          label: string
          notes?: string | null
          snapshot_json?: Json
          started_at?: string
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          ended_at?: string | null
          environment_code?: string
          id?: string
          label?: string
          notes?: string | null
          snapshot_json?: Json
          started_at?: string
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      [_ in never]: never
    }
    Enums: {
      app_role: "super-admin" | "admin" | "modo" | "viewer"
      sensitivity_level: "normal" | "sensitive"
      user_status: "active" | "disabled" | "locked"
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
  public: {
    Enums: {
      app_role: ["super-admin", "admin", "modo", "viewer"],
      sensitivity_level: ["normal", "sensitive"],
      user_status: ["active", "disabled", "locked"],
    },
  },
} as const
