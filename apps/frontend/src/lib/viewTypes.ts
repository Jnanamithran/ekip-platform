export interface Workspace {
  id: string;
  name: string;
}

export interface Department {
  id: string;
  name: string;
  description?: string | null;
  workspace?: Workspace | null;
  is_default?: boolean;
  _count?: {
    users?: number;
    documents?: number;
    authorized_users?: number;
  };
}

export interface OrganizationRole {
  id: string;
  name: string;
  permissions: string[];
  scope?: string;
  department_id?: string | null;
  department?: Pick<Department, "name"> | null;
  scope_review_required?: boolean;
  is_owner?: boolean;
  member_count: number;
  document_count: number;
}
