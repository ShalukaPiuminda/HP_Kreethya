/**
 * Shared between the login page (which checks/sets this to skip a repeat
 * play within the same browser session) and auth-context's logout (which
 * clears it, so signing out always replays the intro on the way back to
 * /login instead of treating it as "already seen this session").
 */
export const LOGIN_INTRO_SESSION_KEY = 'hp_login_intro_played';
