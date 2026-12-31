import githubBloated from '../../benchmarks/samples/github-bloated.json';
import jiraEnterprise from '../../benchmarks/samples/jira-enterprise.json';
import browserAutomation from '../../benchmarks/samples/browser-automation.json';
import cleanMinimal from '../../benchmarks/samples/clean-minimal.json';

export interface SamplePreset {
  id: string;
  label: string;
  shortLabel: string;
  description: string;
  payload: unknown;
}

export const SAMPLE_PRESETS: readonly SamplePreset[] = [
  {
    id: 'github-bloated',
    label: 'GitHub-style (Bloated)',
    shortLabel: 'GitHub Bloated',
    description: '8 tools triggering all 6 bloat rules: long descriptions, duplicate params, prose enums, deep nesting, metadata waste, and 25 optional params.',
    payload: githubBloated,
  },
  {
    id: 'jira-enterprise',
    label: 'Jira & Confluence',
    shortLabel: 'Jira Enterprise',
    description: '4 enterprise tools with deeply nested filter trees, prose enums, repeated cloudId descriptions, and OpenAPI metadata.',
    payload: jiraEnterprise,
  },
  {
    id: 'browser-automation',
    label: 'Browser Automation',
    shortLabel: 'Browser MCP',
    description: '4 Playwright-style tools with repeated selector/timeout descriptions and prose wait/format enums.',
    payload: browserAutomation,
  },
  {
    id: 'clean-minimal',
    label: 'SQLite / Postgres (Clean)',
    shortLabel: 'Clean Minimal',
    description: '4 concise best-practice tools using native JSON Schema enums and zero redundant metadata.',
    payload: cleanMinimal,
  },
];
