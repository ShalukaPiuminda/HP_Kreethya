export interface Collector {
  id: number;
  name: string;
  phone: string | null;
  is_active: boolean;
  left_at: string | null;
  replaced_by_collector_id: number | null;
  replaced_by?: { id: number; name: string } | null;
  /** Count of HP agreements currently exception-assigned to this collector (not completed/returned). */
  agreements_count?: number;
  user?: {
    id: number;
    username: string;
    email: string;
    role_id: number;
    role?: { id: number; name: string };
  } | null;
}
