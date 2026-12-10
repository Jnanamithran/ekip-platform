/**
 * @typedef {object} Workspace
 * @property {string} id
 * @property {string} name
 */

/**
 * @typedef {object} Department
 * @property {string} id
 * @property {string} name
 * @property {string | null} [description]
 * @property {Workspace | null} [workspace]
 * @property {boolean} [is_default]
 * @property {{ users?: number, documents?: number, authorized_users?: number }} [_count]
 */

/**
 * @typedef {object} OrganizationRole
 * @property {string} id
 * @property {string} name
 * @property {string[]} permissions
 * @property {string} [scope]
 * @property {string | null} [department_id]
 * @property {{ name: string } | null} [department]
 * @property {boolean} [scope_review_required]
 * @property {boolean} [is_owner]
 * @property {number} member_count
 * @property {number} document_count
 */

export {};
