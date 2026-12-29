// Pause new social invitations in production, without destroying existing
// grants, records, queues or the original authenticated dual-user transport.
export const SIMPLE_SHARING_UI = import.meta.env?.VITE_EASY_SIMPLE_SHARING_UI === 'true'
