export const SESSION_STATES = Object.freeze({
  IDLE: "idle",
  CLARIFYING: "clarifying",
  SELECTING_SITE: "selecting_site",
  PLANNING: "planning",
  CONFIRMING_PLAN: "confirming_plan",
  GUIDING: "guiding",
  OFF_TRACK_ON_SITE: "off_track_on_site",
  AWAY_FROM_SITE: "away_from_site",
  COMPLETED: "completed",
  ERROR: "error"
});

export const UI_MODES = Object.freeze({
  CURRENT_SITE: "current_site",
  SEARCH_SITE: "search_site"
});

export const UI_ACTIONS = Object.freeze({
  GET_STATE: "pw:ui:get_state",
  SET_ENABLED: "pw:ui:set_enabled",
  SET_MODE: "pw:ui:set_mode",
  SUBMIT_QUERY: "pw:ui:submit_query",
  ANSWER_CLARIFICATION: "pw:ui:answer_clarification",
  SELECT_SITE: "pw:ui:select_site",
  CONFIRM_PLAN: "pw:ui:confirm_plan",
  CANCEL_PLAN: "pw:ui:cancel_plan",
  ADVANCE_STEP: "pw:ui:advance_step",
  RETURN_TO_TASK: "pw:ui:return_to_task",
  RESET_TASK: "pw:ui:reset_task",
  CLOSE_EXTENSION: "pw:ui:close_extension",
  UPDATE_SETTINGS: "pw:ui:update_settings"
});

export const CORE_EVENTS = Object.freeze({
  STATE_UPDATED: "pw:core:state_updated"
});

export const CONTENT_ACTIONS = Object.freeze({
  PING: "pw:content:ping",
  SCAN_DOM: "pw:content:scan_dom",
  HIGHLIGHT_TARGET: "pw:content:highlight_target",
  CLEAR_HIGHLIGHT: "pw:content:clear_highlight"
});

export const CONTENT_EVENTS = Object.freeze({
  USER_INTERACTION: "pw:content:user_interaction",
  PAGE_MUTATED: "pw:content:page_mutated"
});

export const UI_PORT_NAME = "pointwise-ui-channel";
