/**
 * Supabase CLI-compatible database types for the checked-in sync migration.
 * Regenerate with `supabase gen types typescript --local` when Docker is available.
 */
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

/** Supabase schema shape consumed by the typed desktop client. */
export interface Database {
  public: {
    Tables: {
      sync_vaults: {
        Row: {
          id: string
          user_id: string
          head_revision: number
          head_generation: number
          head_snapshot_id: string | null
          head_metadata_hash: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          head_revision?: number
          head_generation?: number
          head_snapshot_id?: string | null
          head_metadata_hash?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: Partial<Database['public']['Tables']['sync_vaults']['Insert']>
        Relationships: []
      }
      sync_devices: {
        Row: {
          id: string
          vault_id: string
          user_id: string
          session_id: string
          installation_id: string | null
          reauth_verifier: string | null
          name: string
          platform: string
          encryption_public_key: string
          signing_public_key: string
          status: Database['public']['Enums']['sync_device_status']
          created_at: string
          approved_at: string | null
          revoked_at: string | null
          last_seen_at: string | null
        }
        Insert: {
          id?: string
          vault_id: string
          user_id: string
          session_id: string
          installation_id?: string | null
          reauth_verifier?: string | null
          name: string
          platform: string
          encryption_public_key: string
          signing_public_key: string
          status?: Database['public']['Enums']['sync_device_status']
          created_at?: string
          approved_at?: string | null
          revoked_at?: string | null
          last_seen_at?: string | null
        }
        Update: Partial<Database['public']['Tables']['sync_devices']['Insert']>
        Relationships: []
      }
      sync_device_envelopes: {
        Row: { vault_id: string; device_id: string; envelope: Json; created_at: string }
        Insert: { vault_id: string; device_id: string; envelope: Json; created_at?: string }
        Update: Partial<Database['public']['Tables']['sync_device_envelopes']['Insert']>
        Relationships: []
      }
      sync_recovery: {
        Row: {
          vault_id: string
          verifier: string
          envelope: Json
          version: number
          created_at: string
          rotated_at: string
        }
        Insert: {
          vault_id: string
          verifier: string
          envelope: Json
          version?: number
          created_at?: string
          rotated_at?: string
        }
        Update: Partial<Database['public']['Tables']['sync_recovery']['Insert']>
        Relationships: []
      }
      sync_snapshots: {
        Row: {
          id: string
          vault_id: string
          user_id: string
          revision: number
          generation: number
          parent_snapshot_id: string | null
          parent_metadata_hash: string | null
          metadata_hash: string
          ciphertext_hash: string
          author_device_id: string
          blob_path: string
          signed_metadata: Json
          signature: string
          created_at: string
        }
        Insert: Omit<Database['public']['Tables']['sync_snapshots']['Row'], 'created_at'> & { created_at?: string }
        Update: never
        Relationships: []
      }
    }
    Views: Record<string, never>
    Functions: {
      initialize_sync_vault: {
        Args: {
          p_device_name: string
          p_platform: string
          p_encryption_public_key: string
          p_signing_public_key: string
          p_device_envelope: Json
          p_recovery_verifier: string
          p_recovery_envelope: Json
        }
        Returns: { vault_id: string; device_id: string }[]
      }
      enroll_sync_device: {
        Args: {
          p_device_name: string
          p_platform: string
          p_encryption_public_key: string
          p_signing_public_key: string
        }
        Returns: string
      }
      sync_enrollment_state: { Args: Record<PropertyKey, never>; Returns: Json }
      register_sync_device_installation: {
        Args: { p_device_id: string; p_installation_id: string; p_reauth_verifier: string }
        Returns: undefined
      }
      rebind_sync_device: {
        Args: { p_installation_id: string; p_reauth_token: string }
        Returns: { device_id: string; device_status: Database['public']['Enums']['sync_device_status'] }[]
      }
      approve_sync_device: { Args: { p_device_id: string; p_envelope: Json }; Returns: undefined }
      get_sync_recovery: { Args: { p_recovery_key: string }; Returns: Json }
      recover_sync_device: {
        Args: { p_device_id: string; p_recovery_key: string; p_envelope: Json }
        Returns: undefined
      }
      revoke_sync_device: { Args: { p_device_id: string }; Returns: undefined }
      rotate_sync_recovery: { Args: { p_verifier: string; p_envelope: Json }; Returns: undefined }
      delete_sync_cloud_data: { Args: Record<PropertyKey, never>; Returns: undefined }
      commit_sync_snapshot: {
        Args: {
          p_expected_revision: number
          p_snapshot_id: string
          p_generation: number
          p_parent_snapshot_id: string | null
          p_parent_metadata_hash: string | null
          p_metadata_hash: string
          p_ciphertext_hash: string
          p_author_device_id: string
          p_blob_path: string
          p_signed_metadata: Json
          p_signature: string
        }
        Returns: Database['public']['Tables']['sync_snapshots']['Row']
      }
    }
    Enums: { sync_device_status: 'pending' | 'active' | 'revoked' }
    CompositeTypes: Record<string, never>
  }
}
