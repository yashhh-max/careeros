import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CopilotOutcomeRegion } from '../src/pages/CopilotPage';

describe('Copilot outcome status region', () => {
  it('renders only the server-owned outcome and saved snapshot', () => {
    const html = renderToStaticMarkup(<CopilotOutcomeRegion outcome={{ kind: 'none' }} snapshot={{ revision: 3, generation: 'synthetic', studyMinutesPerDay: 90 }} />);
    expect(html).toContain('role="status"');
    expect(html).toContain('No plan change applied');
    expect(html).toContain('90 minutes');
    expect(html).not.toContain('30-minute routine is in effect');
  });
  it('does not claim success or failure when the result is unconfirmed', () => {
    const html = renderToStaticMarkup(<CopilotOutcomeRegion outcome={{ kind: 'apply_unconfirmed', proposalId: 'synthetic', message: 'The result could not be confirmed. Refresh the saved plan.' }} snapshot={null} />);
    expect(html).toContain('role="status"');
    expect(html).toContain('could not be confirmed');
    expect(html).not.toContain('applied');
    expect(html).not.toContain('unchanged');
  });
});
