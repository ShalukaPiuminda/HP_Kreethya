export interface Collector {
  id: number;
  name: string;
  phone: string | null;
  user?: {
    id: number;
    username: string;
    email: string;
    role_id: number;
    role?: { id: number; name: string };
  } | null;
}
