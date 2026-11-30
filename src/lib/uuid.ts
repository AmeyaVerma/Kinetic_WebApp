/** True for a real database id. Older seeded or typed ids (v4, ap-3k2) are not, and asking the database about them returns HTTP 400 (C18). */
export const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
