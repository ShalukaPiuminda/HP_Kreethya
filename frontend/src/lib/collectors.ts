export interface Collector {
  id: number;
  name: string;
  phone: string | null;
  is_active: boolean;
  left_at: string | null;
  left_reason?: string | null;
  replaced_by_collector_id: number | null;
  replaced_by?: { id: number; name: string } | null;
  /** Count of HP agreements currently exception-assigned to this collector (not completed/returned). */
  agreements_count?: number;
  /** Total outstanding_amount of those same agreements — matches what CollectorOffboardingService actually transfers. */
  agreements_outstanding_total?: number | string;
  user?: {
    id: number;
    username: string;
    email: string;
    role_id: number;
    role?: { id: number; name: string };
  } | null;
}
