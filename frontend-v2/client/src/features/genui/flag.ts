// No dependencies on purpose: the chat imports only this, and loads the
// CopilotKit renderer and the AG-UI client on demand when it's on.
/** Off unless the web build sets VITE_GENUI_ENABLED=1; the old text-only stream stays the default. */
export const GENUI_WEB_ENABLED = (import.meta.env as { VITE_GENUI_ENABLED?: string }).VITE_GENUI_ENABLED === '1';

export interface SurfaceActivity { messageId: string; surfaceId: string; cardId: string; openForm: boolean; operations: Record<string, unknown>[] }
export interface A2uiUserAction { name: string; surfaceId: string; sourceComponentId: string; context?: Record<string, unknown>; timestamp?: string }
