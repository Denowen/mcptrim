// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { mountApp } from '../src/web/main';

describe('mcptrim web app', () => {
  it('mounts cleanly, renders KPI summary, and switches presets, tabs, and tokenizers', () => {
    document.body.innerHTML = '<div id="app"></div>';
    const root = document.getElementById('app')!;
    mountApp(root);

    expect(root.textContent).toContain('mcptrim');
    expect(root.textContent).toContain('Health Grade');
    expect(root.textContent).toContain('search_issues_and_prs');

    // Switch to Bloat Rules tab
    const rulesTabBtn = root.querySelector<HTMLButtonElement>('[data-tab="rules"]')!;
    rulesTabBtn.click();
    expect(root.textContent).toContain('MCP001');
    expect(root.textContent).toContain('MCP006');

    // Switch to Trimmed Preview tab and toggle advisory transform
    const trimTabBtn = root.querySelector<HTMLButtonElement>('[data-tab="trim"]')!;
    trimTabBtn.click();
    expect(root.textContent).toContain('Safe Lossless Transforms');
    const enumToggle = root.querySelector<HTMLInputElement>('[data-trim-opt="extractProseEnums"]')!;
    enumToggle.checked = true;
    enumToggle.dispatchEvent(new Event('change'));
    expect(root.textContent).toContain('Extracted structured enum arrays for');

    // Switch to Cost Simulator tab
    const costTabBtn = root.querySelector<HTMLButtonElement>('[data-tab="cost"]')!;
    costTabBtn.click();
    expect(root.textContent).toContain('Claude Sonnet 4');
    expect(root.textContent).toContain('GPT-4o');

    // Switch tokenizer to Claude Approx and verify badge updates
    const sel = root.querySelector<HTMLSelectElement>('#tokenizer-select')!;
    sel.value = 'claude_approx';
    sel.dispatchEvent(new Event('change'));
    expect(root.querySelector('#tokenizer-badge')?.textContent).toContain('approx');

    // Switch to Clean Minimal preset
    const cleanBtn = root.querySelector<HTMLButtonElement>('[data-preset="clean-minimal"]')!;
    cleanBtn.click();
    expect(root.querySelector('.grade-pill')?.textContent?.trim()).toBe('A');
  });
});
