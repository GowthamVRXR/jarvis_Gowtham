/**
 * Maps tool names and categories to ActionCategory for authority checks.
 */

import type { ActionCategory } from '../roles/authority.ts';

/**
 * Explicit mapping from tool name -> ActionCategory
 */
export const TOOL_ACTION_MAP: Record<string, ActionCategory> = {
  // Terminal
  run_command: 'execute_command',

  // File ops
  read_file: 'read_data',
  write_file: 'write_data',
  list_directory: 'read_data',

  // Browser
  browser_navigate: 'access_browser',
  browser_snapshot: 'access_browser',
  browser_click: 'access_browser',
  browser_type: 'access_browser',
  browser_scroll: 'access_browser',
  browser_evaluate: 'access_browser',
  browser_screenshot: 'access_browser',

  // Desktop
  desktop_list_windows: 'control_app',
  desktop_focus_window: 'control_app',
  desktop_snapshot: 'control_app',
  desktop_click: 'control_app',
  desktop_type: 'control_app',
  desktop_press_keys: 'control_app',
  desktop_launch_app: 'control_app',
  desktop_screenshot: 'control_app',

  // Delegation
  delegate_task: 'spawn_agent',
  manage_agents: 'spawn_agent',

  // Content / tasks
  content_pipeline: 'write_data',
  commitments: 'write_data',
  research_queue: 'read_data',

  // Project / Antigravity engineering suite.
  // All project tools are sandboxed to the configured projects_dir. `install_dependencies`
  // is classified as execute_command (not install_software) because it's a project-local
  // package-manager call inside the sandbox, not a system-wide installer — an L5 role
  // can run it, consistent with being able to run shell commands in a project folder.
  git_clone: 'write_data',
  read_repo: 'read_data',
  detect_project_type: 'read_data',
  install_dependencies: 'execute_command',
  run_project: 'execute_command',
  run_project_logs: 'read_data',
  stop_project: 'execute_command',
  create_plan: 'write_data',
  search_code: 'read_data',
  execute_plan: 'execute_command',
};

/**
 * Fallback mapping from tool category -> ActionCategory
 */
export const CATEGORY_ACTION_MAP: Record<string, ActionCategory> = {
  terminal: 'execute_command',
  'file-ops': 'write_data',
  browser: 'access_browser',
  desktop: 'control_app',
  delegation: 'spawn_agent',
  content: 'write_data',
  tasks: 'write_data',
  productivity: 'read_data',
  project: 'execute_command',
};

/**
 * Resolve the ActionCategory for a given tool.
 * Checks explicit tool name map first, then falls back to category map, then defaults to read_data.
 */
export function getActionForTool(toolName: string, toolCategory: string): ActionCategory {
  if (TOOL_ACTION_MAP[toolName]) {
    return TOOL_ACTION_MAP[toolName];
  }
  if (CATEGORY_ACTION_MAP[toolCategory]) {
    return CATEGORY_ACTION_MAP[toolCategory];
  }
  return 'read_data';
}
