import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { matchRequirements } from './matcher.js';
import './styles.css';

const example = `Asha Mehta
Email: asha.mehta@example.test
Skills: React, JavaScript, accessibility, REST APIs
Availability: Can start in two weeks
Portfolio: https://example.test/asha
GitHub: https://github.com/example/asha

I built a responsive volunteer scheduling tool in React and worked with a small team to improve keyboard navigation. I am interested in building useful software and learning from code reviews.`;
const defaultRequirements = 'React\nJavaScript\nCan start in two weeks';
const textLimit = 30_000;

function readSavedRequirements() {
  try {
    return window.localStorage.getItem('sortwise-role-requirements') ?? defaultRequirements;
  } catch {
    return defaultRequirements;
  }
}

function App() {
  const [applications, setApplications] = useState([]);
  const [rawText, setRawText] = useState('');
  const [requirements, setRequirements] = useState(readSavedRequirements);
  const [activeId, setActiveId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [decisionBusy, setDecisionBusy] = useState(false);
  const [analysisBusy, setAnalysisBusy] = useState(false);
  const [compareBusy, setCompareBusy] = useState(false);
  const [aiComparison, setAiComparison] = useState(null);
  const [compareNotice, setCompareNotice] = useState('');
  const compareRequestId = useRef(0);
  const [loading, setLoading] = useState(true);
  const [aiConfigured, setAiConfigured] = useState(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [loadFailed, setLoadFailed] = useState(false);

  async function refresh(preferredId) {
    setLoading(true);
    try {
      const response = await fetch('/api/applications');
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || 'Could not load applications.');
      if (!Array.isArray(data) || data.some((item) => !item || typeof item.id !== 'string')) {
        throw new Error('The API returned an unexpected application list.');
      }
      setApplications(data);
      setLoadFailed(false);
      const warning = response.headers.get('x-data-warning');
      if (warning) setError(warning);
      setActiveId((current) => preferredId || (data.some((item) => item.id === current) ? current : data[0]?.id || null));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refresh().catch((err) => {
      setApplications([]);
      setActiveId(null);
      setLoadFailed(true);
      setError(`${err.message} The page is still available; retry after the API is back.`);
    });
    fetch('/api/health').then((response) => response.json()).then((health) => setAiConfigured(Boolean(health.aiConfigured))).catch(() => setAiConfigured(null));
  }, []);

  const active = applications.find((item) => item.id === activeId) || applications[0];
  const aiChecks = aiComparison?.applicationId === active?.id && aiComparison?.requirements === requirements
    ? aiComparison.matches
    : null;
  const localChecks = useMemo(() => active ? matchRequirements(active.rawText, requirements) : [], [active, requirements]);
  const checks = aiChecks || localChecks;

  useEffect(() => {
    compareRequestId.current += 1;
    setAiComparison(null);
    setCompareNotice('');
    setCompareBusy(false);
  }, [activeId, requirements]);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/applications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText })
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || 'Could not save application.');
      if (!payload || typeof payload.id !== 'string') throw new Error('The API returned an unexpected save response.');
      setRawText('');
      setApplications((current) => [payload, ...current.map((item) => item.email && item.email === payload.email ? { ...item, isRepeat: true, repeatStatus: 'repeat' } : item)]);
      setActiveId(payload.id);
      refresh(payload.id).catch(() => setError('Application was saved, but the inbox could not refresh. Retry the list load.'));
      setNotice(payload.analysisStatus === 'failed'
        ? 'Saved. AI analysis failed, so review the original application manually.'
        : payload.sameTextDuplicateOf
          ? 'Saved. This text matches an earlier application.'
          : payload.repeatStatus === 'repeat'
            ? 'Saved. All applications with this email are flagged as repeats.'
            : payload.repeatStatus === 'unknown'
              ? 'Saved. No email was found, so repeat status is unknown.'
              : 'Application saved and ready for review.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function decide(decision) {
    if (!active || decisionBusy) return;
    setDecisionBusy(true);
    try {
      const response = await fetch(`/api/applications/${active.id}/decision`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision })
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || 'Could not save the review status.');
      if (!data || typeof data.id !== 'string') throw new Error('The API returned an unexpected review response.');
      setApplications((current) => current.map((item) => item.id === data.id ? data : item));
      setNotice(decision ? `Review status saved: ${decision}.` : 'Review status cleared.');
      setError('');
    } catch (err) {
      setError(`${err.message || 'Could not reach the API.'} Your review status was not saved.`);
    } finally {
      setDecisionBusy(false);
    }
  }

  async function reanalyze() {
    if (!active || analysisBusy) return;
    setAnalysisBusy(true);
    setError('');
    try {
      const response = await fetch(`/api/applications/${active.id}/analyze`, { method: 'POST' });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || 'Could not analyze this application.');
      setApplications((current) => current.map((item) => item.id === data.id ? data : item));
      setNotice('Analysis updated. Check the original application before using the extracted details.');
    } catch (err) {
      setError(err.message);
    } finally {
      setAnalysisBusy(false);
    }
  }

  async function compareWithAI() {
    if (!active || compareBusy || !requirements.trim()) return;
    const requestId = ++compareRequestId.current;
    const requestedId = active.id;
    setCompareBusy(true);
    setCompareNotice('');
    try {
      const response = await fetch(`/api/applications/${requestedId}/compare`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requirements })
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) throw new Error(payload?.error || 'AI comparison failed.');
      if (requestId !== compareRequestId.current) return;
      if (!Array.isArray(payload?.matches) || payload.matches.some((item) => typeof item.requirement !== 'string' || (item.found !== null && typeof item.found !== 'string'))) {
        throw new Error('AI comparison returned an invalid result.');
      }
      if (payload.promptInjectionDetected) {
        setApplications((current) => current.map((item) => item.id === requestedId ? { ...item, promptInjectionDetected: true } : item));
      }
      setAiComparison({ applicationId: requestedId, requirements, matches: payload.matches });
      setCompareNotice('Groq suggestions loaded. Verify each quoted line in the original application.');
    } catch (err) {
      if (requestId === compareRequestId.current) setCompareNotice(`${err.message} Showing local matches instead.`);
    } finally {
      if (requestId === compareRequestId.current) setCompareBusy(false);
    }
  }

  function updateRequirements(value) {
    setRequirements(value);
    try {
      window.localStorage.setItem('sortwise-role-requirements', value);
    } catch {
      // Browser storage can be unavailable.
    }
  }

  function chooseApplication(id) {
    setActiveId(id);
    setNotice('');
    setError('');
  }

  function pasteText(event) {
    const pasted = event.clipboardData.getData('text');
    if (rawText.length + pasted.length > textLimit) {
      event.preventDefault();
      setError('Paste stopped: application text must be 30,000 characters or fewer.');
    }
  }

  return <main className="shell">
    <header className="topbar">
      <div className="brand"><span className="brand-mark">S</span><div><strong>Sortwise</strong><small>Application review workspace</small></div></div>
      <span className="human-pill"><i /> Human review required</span>
    </header>

    <section className="intro">
      <div><p className="eyebrow">A calm, evidence-led first pass</p><h1>Applications, made easier to review.</h1><p className="subhead">Paste an application, compare it with role requirements, then choose the next human step.</p></div>
      <div className="privacy-card"><span className="privacy-icon">◇</span><div><b>People make the decision</b><small>AI can organize information. It never rejects anyone.</small></div></div>
    </section>

    {notice && <div className="notice success" role="status">✓ {notice}<button onClick={() => setNotice('')} aria-label="Dismiss notice">×</button></div>}
    {error && <div className="notice error" role="alert">! {error}{loadFailed && <button className="retry-button" onClick={() => refresh().then(() => setError('')).catch((err) => setError(err.message))}>Retry</button>}<button onClick={() => setError('')} aria-label="Dismiss error">×</button></div>}

    <section className="workspace">
      <aside className="panel inbox">
        <div className="panel-heading">
          <div><p className="eyebrow">Inbox</p><h2>Applications <span className="count">{applications.length}</span></h2></div>
          <button className="refresh-button" onClick={() => refresh().catch((err) => { setLoadFailed(true); setError(err.message); })} disabled={loading} aria-label="Refresh applications">↻ Refresh</button>
        </div>
        {loading ? <div className="empty-inbox">Loading applications…</div> : applications.length
          ? <div className="app-list">{applications.map((item) => <button className={`app-row ${active?.id === item.id ? 'selected' : ''} ${item.decision ? `decision-${item.decision.toLowerCase().replaceAll(' ', '-')}` : ''}`} key={item.id} onClick={() => chooseApplication(item.id)} aria-current={active?.id === item.id ? 'true' : undefined}>
            <span className="avatar">{(item.name || item.email || '?')[0].toUpperCase()}</span>
            <span className="app-row-copy"><b>{item.name || 'Name not found'}</b><small>{item.email || 'No email found'}</small>{item.decision && <span className={`decision-mini ${item.decision.toLowerCase().replaceAll(' ', '-')}`}>{item.decision}</span>}</span>
            {item.isRepeat && <span className="repeat-mini" title="Repeat email" aria-label="Repeat application">↻ <span>Repeat</span></span>}
            <span className={`status-dot ${item.analysisStatus}`} title={item.analysisStatus === 'failed' ? 'Analysis failed' : 'Analysis available'} aria-label={item.analysisStatus === 'failed' ? 'Analysis failed' : 'Analysis available'} />
          </button>)}</div>
          : loadFailed ? <div className="empty-inbox load-error">Application list unavailable.<br /><button onClick={() => refresh().then(() => setError('')).catch((err) => setError(err.message))}>Try loading again</button></div>
            : <div className="empty-inbox">No applications yet.<br />Paste one to get started.</div>}
        {!loading && applications.length > 0 && <div className="status-legend"><span className="status-dot complete" /> Analysis available <span className="status-dot failed" /> Manual review</div>}
        <div className={`inbox-foot ${loadFailed ? 'unavailable' : ''}`}><span className={`status-dot ${loadFailed ? 'failed' : 'complete'}`} />{loadFailed ? 'API unavailable' : 'Saved locally in this demo'}</div>
      </aside>

      <section className="panel main-panel">
        <div className="panel-heading section-head"><div><p className="eyebrow">01 / Add application</p><h2>Paste application text</h2></div></div>
        <form onSubmit={submit}>
          <label className="sr-only" htmlFor="application-text">Application text</label>
          <textarea id="application-text" value={rawText} onChange={(event) => setRawText(event.target.value)} onPaste={pasteText} placeholder="Paste the candidate's application here…" disabled={busy} />
          <div className="form-foot"><span>{rawText.length.toLocaleString()} / 30,000 characters</span><div>
            {rawText && <button type="button" className="text-button" disabled={busy} onClick={() => setRawText('')}>Clear</button>}
            <button type="button" className="text-button" disabled={busy} onClick={() => { if (!rawText.trim() || window.confirm('Replace the current text with the made-up sample?')) setRawText(example); }}>Load sample</button>
            <button className="primary-button" disabled={busy || !rawText.trim()}>{busy ? 'Saving…' : 'Save application'} <span>→</span></button>
          </div></div>
        </form>

        {active && <>
          <div className="divider" />
          <div className="panel-heading section-head">
            <div><p className="eyebrow">02 / Review evidence</p><h2>{active.name || 'Application details'} <span className="email-inline">{active.email || 'Email not found'}</span></h2></div>
            <span className={`analysis-badge ${active.analysisStatus}`}>{active.analysisStatus === 'complete' ? (active.summarySource === 'local' ? '● AI analyzed · source summary' : '● AI analyzed') : active.analysisStatus === 'demo' ? '● Demo parser' : '● Needs manual review'}</span>
          </div>
          {active.isRepeat && <div className="duplicate-note">↻ Repeat application: all applications with this email are flagged.</div>}
          {active.sameTextDuplicateOf && <div className="duplicate-note">This text matches an earlier application in the inbox.</div>}
          {active.promptInjectionDetected && <div className="duplicate-note injection-warning" role="alert">Possible instructions aimed at the AI/reviewer were detected and excluded from extraction and evidence checks. Detection is pattern-based and may miss other wording; review the original text.</div>}
          {active.repeatStatus === 'unknown' && <div className="duplicate-note">Email not found; the repeat check could not run for this application.</div>}
          {active.analysisStatus === 'failed' && <div className="duplicate-note">
            Analysis failed. The application text is saved; please review it manually.
            <button className="retry-button" disabled={analysisBusy} onClick={reanalyze}>{analysisBusy ? 'Analyzing…' : 'Try analysis again'}</button>
          </div>}
          <div className="summary-box"><span className="summary-icon">✦</span><div><b>{active.summarySource === 'ai' ? 'AI summary, verify · up to 2 lines' : 'Source summary · verify · up to 2 lines'}</b><p>{active.summary || 'No summary available. Review the original text below.'}</p></div></div>
          <details className="original-application"><summary>View original application text</summary><pre>{active.rawText || 'Original text is unavailable.'}</pre></details>
          <div className="detail-grid">
            <div className="detail-card"><span className="detail-label">SKILLS FOUND</span><div className="chips">{active.skills?.length ? active.skills.map((skill, index) => <span className="chip" key={`${skill}-${index}`}>{skill}</span>) : <span className="muted">None detected</span>}</div></div>
            <div className="detail-card"><span className="detail-label">AVAILABILITY</span><p>{active.availability || 'Not stated'}</p></div>
            <div className="detail-card links-card"><span className="detail-label">LINKS</span>{active.links?.length ? active.links.map((link) => <a href={link} key={link} target="_blank" rel="noopener noreferrer">{link.replace(/^https?:\/\//, '')} ↗</a>) : <span className="muted">None detected</span>}</div>
          </div>
          <div className="requirements">
            <div className="requirements-title">
              <div><p className="eyebrow">03 / Compare</p><h3>Role requirements</h3></div>
              <div className="compare-actions">
                <span className="evidence-label">{aiChecks ? 'Groq suggestions · verify' : 'Evidence from application'}</span>
                <button type="button" className="text-button compare-button" onClick={compareWithAI} disabled={compareBusy || !requirements.trim()}>
                  {compareBusy ? 'Checking with Groq…' : 'Check with Groq'}
                </button>
              </div>
            </div>
            <label htmlFor="requirements">One requirement per line · saved in this browser</label>
            <textarea id="requirements" className="requirements-input" value={requirements} onChange={(event) => updateRequirements(event.target.value)} />
            {compareNotice && <p className="compare-notice" role="status">{compareNotice}</p>}
            <div className="evidence-list">{checks.length ? checks.map((check, index) => <div className="evidence-row" key={`${check.requirement}-${index}`}>
              <span className={`match-icon ${check.found ? 'yes' : 'no'}`}>{check.found ? '✓' : '—'}</span>
              <div><b>{check.requirement}</b><p>{check.found ? `“${check.found}”` : 'No supporting line found. Check the full application.'}</p></div>
              <span className={`match-label ${check.found ? 'yes' : 'no'}`}>{check.found ? (check.source === 'ai' ? 'AI suggested · verify' : 'Found') : 'Not found'}</span>
            </div>) : <p className="muted">Add role requirements above to compare.</p>}</div>
          </div>
          <div className="application-date">Submitted {active.createdAt ? new Date(active.createdAt).toLocaleString() : 'date unavailable'}</div>
          <div className="review-bar"><div><p className="eyebrow">04 / Human decision</p><b>What should happen next?</b><small>Choose a review status. No automatic rejection.</small></div>
            <div className="decision-buttons">
              <button type="button" disabled={decisionBusy} aria-pressed={active.decision === 'Take forward'} className={`decision forward ${active.decision === 'Take forward' ? 'chosen' : ''}`} onClick={() => decide('Take forward')}>↗ Take forward</button>
              <button type="button" disabled={decisionBusy} aria-pressed={active.decision === 'Ask first'} className={`decision ask ${active.decision === 'Ask first' ? 'chosen' : ''}`} onClick={() => decide('Ask first')}>? Ask first</button>
              <button type="button" disabled={decisionBusy} aria-pressed={active.decision === 'Hold'} className={`decision hold ${active.decision === 'Hold' ? 'chosen' : ''}`} onClick={() => decide('Hold')}>Ⅱ Hold</button>
              {active.decision && <button type="button" disabled={decisionBusy} className="decision reset-decision" onClick={() => decide(null)}>Reset</button>}
            </div>
          </div>
        </>}
      </section>

      <aside className="panel guidance">
        <div className="guide-symbol">✳</div><p className="eyebrow">Review principles</p><h3>Keep the human in the loop.</h3>
        <ul><li><span>01</span>Check the original application before deciding.</li><li><span>02</span>Every match includes a line of evidence.</li><li><span>03</span>AI output may be incomplete or wrong.</li><li><span>04</span>Only a person chooses the next step.</li></ul>
        <div className="demo-note"><b>AI connection</b><p>{aiConfigured === null ? 'Connection status unavailable.' : aiConfigured ? 'Groq extraction is configured on the server.' : 'Groq is not configured; the local demo parser is active.'} No API key is shown in the page.</p></div>
      </aside>
    </section>
    <footer>Sortwise <span>•</span> Assessment prototype <span>•</span> Made-up sample data only</footer>
  </main>;
}

createRoot(document.getElementById('root')).render(<App />);
