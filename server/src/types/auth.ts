export type UserRole = 'ops_manager' | 'pod_lead' | 'viewer';

export interface AppUser {
  id: string;
  employeeId: string | null;
  email: string;
  fullName: string;
  role: UserRole;
  podId: string | null;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AuthenticatedUser {
  userId: string;
  email: string;
  fullName: string;
  role: UserRole;
  podId: string | null;
  employeeId: string | null;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      requestId?: string;
    }
  }
}
