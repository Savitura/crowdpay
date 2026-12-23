import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../../services/api';

// Beneficiary outcome survey — the creator/manager view (#960).
//
// draft   build the question set, save, then publish
// open    close early, or read the running aggregate
// closed  read the final aggregate and the lifecycle trail
//
// A survey is a research instrument, so the editor stays deliberately small:
// rating / single choice / free text, at most ten questions.

const QUESTION_TYPES = ['rating', 'single_choice', 'text'];
const MAX_QUESTIONS = 10;
const MAX_OPTIONS = 10;

function emptyQuestion() {
  return { prompt: '', type: 'rating', required: true, options: ['', ''] };
}

function toEditorQuestions(questions = []) {
  return questions.map((question) => ({
    ...question,
    options: question.options && question.options.length ? [...question.options] : ['', ''],
  }));
}

function ResultsBlock({ results, responseCount }) {
  const { t } = useTranslation();
  if (!results.length) {
    return <p style={{ color: 'var(--color-text-hint)' }}>{t('outcomeSurvey.noResults')}</p>;
  }
  return (
    <div style={{ display: 'grid', gap: '1.1rem' }}>
      {results.map((result) => {
        const entries = Object.entries(result.distribution || {});
        return (
          <div key={result.question_id}>
            <strong style={{ display: 'block' }}>{result.prompt}</strong>
            <p style={{ color: 'var(--color-text-hint)', fontSize: '0.8rem', margin: '0.15rem 0' }}>
              {t('outcomeSurvey.answeredCount', {
                answered: result.answered,
                skipped: result.skipped,
                total: responseCount,
              })}
              {result.average_rating !== null &&
                result.average_rating !== undefined &&
                ` · ${t('outcomeSurvey.averageRating', {
                  rating: result.average_rating,
                })}`}
            </p>
            {result.type === 'text' ? (
              (result.sample_responses || []).length ? (
                <ul style={{ margin: '0.35rem 0 0', paddingLeft: '1.1rem' }}>
                  {result.sample_responses.map((sample, index) => (
                    // eslint-disable-next-line react/no-array-index-key -- samples are free text and may repeat
                    <li key={`${sample}-${index}`} style={{ fontSize: '0.9rem' }}>
                      {sample}
                    </li>
                  ))}
                </ul>
              ) : (
                <p style={{ color: 'var(--color-text-hint)', fontSize: '0.85rem' }}>
                  {t('outcomeSurvey.noTextAnswers')}
                </p>
              )
            ) : (
              <ul style={{ margin: '0.35rem 0 0', paddingLeft: '1.1rem' }}>
                {entries.map(([label, count]) => (
                  <li key={label} style={{ fontSize: '0.9rem' }}>
                    {label}: {count}
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

export default function OutcomeSurveyEditor({ campaignId }) {
  const { t } = useTranslation();
  // Deliberately excluded from the `load`/`loadResults` dependencies:
  // react-i18next hands back a new translator identity on every render, which
  // would restart the fetches in a loop.
  const tRef = useRef(t);
  tRef.current = t;

  const [survey, setSurvey] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [title, setTitle] = useState('');
  const [intro, setIntro] = useState('');
  const [questions, setQuestions] = useState([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState('');
  const [busyAction, setBusyAction] = useState('');
  const [notice, setNotice] = useState('');
  const [results, setResults] = useState(null);
  const [resultsLoading, setResultsLoading] = useState(false);
  const [resultsError, setResultsError] = useState('');
  const [events, setEvents] = useState([]);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [eventsLoaded, setEventsLoaded] = useState(false);
  const [eventsError, setEventsError] = useState('');

  const campaignIdRef = useRef(campaignId);
  campaignIdRef.current = campaignId;
  const editRevisionRef = useRef(0);
  const actionGenerationRef = useRef(0);
  const resultsReqIdRef = useRef(0);
  const eventsReqIdRef = useRef(0);

  const hydrate = useCallback((data) => {
    setSurvey(data?.survey || null);
    setTitle(data?.survey?.title || '');
    setIntro(data?.survey?.intro || '');
    setQuestions(toEditorQuestions(data?.survey?.questions));
    setDirty(false);
  }, []);

  const load = useCallback(() => {
    let active = true;
    resultsReqIdRef.current += 1;
    eventsReqIdRef.current += 1;
    editRevisionRef.current = 0;
    actionGenerationRef.current += 1;
    setSaving(false);
    setBusyAction('');

    setLoading(true);
    setLoadError('');
    setSurvey(null);
    setTitle('');
    setIntro('');
    setQuestions([]);
    setDirty(false);
    setActionError('');
    setNotice('');
    setResults(null);
    setResultsLoading(false);
    setResultsError('');
    setEvents([]);
    setEventsLoading(false);
    setEventsLoaded(false);
    setEventsError('');

    api
      .getOutcomeSurvey(campaignId)
      .then((data) => {
        if (active) hydrate(data);
      })
      .catch((err) => {
        if (active) setLoadError(err.message || tRef.current('outcomeSurvey.loadError'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      actionGenerationRef.current += 1;
      resultsReqIdRef.current += 1;
      eventsReqIdRef.current += 1;
    };
  }, [campaignId, hydrate]);

  useEffect(load, [load]);

  const loadResultsData = useCallback(async () => {
    const reqId = ++resultsReqIdRef.current;
    const reqCampaignId = campaignId;
    setResultsLoading(true);
    setResultsError('');
    try {
      const aggregates = await api.getOutcomeSurveyResults(reqCampaignId);
      if (reqId !== resultsReqIdRef.current || campaignIdRef.current !== reqCampaignId) return;
      setResults(aggregates);
    } catch (err) {
      if (reqId !== resultsReqIdRef.current || campaignIdRef.current !== reqCampaignId) return;
      setResultsError(err.message || tRef.current('outcomeSurvey.resultsLoadError'));
    } finally {
      if (reqId === resultsReqIdRef.current && campaignIdRef.current === reqCampaignId) {
        setResultsLoading(false);
      }
    }
  }, [campaignId]);

  const loadEventsData = useCallback(async () => {
    const reqId = ++eventsReqIdRef.current;
    const reqCampaignId = campaignId;
    setEventsLoading(true);
    setEventsError('');
    try {
      const trail = await api.getOutcomeSurveyEvents(reqCampaignId);
      if (reqId !== eventsReqIdRef.current || campaignIdRef.current !== reqCampaignId) return;
      setEvents(trail?.events || []);
      setEventsLoaded(true);
    } catch (err) {
      if (reqId !== eventsReqIdRef.current || campaignIdRef.current !== reqCampaignId) return;
      setEventsError(err.message || tRef.current('outcomeSurvey.historyLoadError'));
    } finally {
      if (reqId === eventsReqIdRef.current && campaignIdRef.current === reqCampaignId) {
        setEventsLoading(false);
      }
    }
  }, [campaignId]);

  const loadResults = useCallback(() => {
    loadResultsData();
    loadEventsData();
  }, [loadResultsData, loadEventsData]);

  useEffect(() => {
    if (survey && survey.status !== 'draft' && survey.campaign_id === campaignId) {
      loadResults();
    } else if (survey && survey.status !== 'draft' && !survey.campaign_id) {
      loadResults();
    }
  }, [survey, campaignId, loadResults]);

  const markEdited = () => {
    editRevisionRef.current += 1;
    setDirty(true);
    setNotice('');
  };

  const updateQuestion = (index, patch) => {
    setQuestions((prev) => prev.map((q, i) => (i === index ? { ...q, ...patch } : q)));
    markEdited();
  };

  const removeQuestion = (index) => {
    setQuestions((prev) => prev.filter((_q, i) => i !== index));
    markEdited();
  };

  const addQuestion = () => {
    setQuestions((prev) => (prev.length >= MAX_QUESTIONS ? prev : [...prev, emptyQuestion()]));
    markEdited();
  };

  async function saveDraft() {
    setSaving(true);
    setActionError('');
    setNotice('');
    const reqCampaignId = campaignId;
    const actionGeneration = actionGenerationRef.current;
    const isCurrent = () =>
      actionGenerationRef.current === actionGeneration && campaignIdRef.current === reqCampaignId;
    const revisionAtSaveStart = editRevisionRef.current;
    const payload = {
      title,
      intro: intro || null,
      questions: questions
        .filter((question) => question.prompt.trim())
        .map((question) => ({
          prompt: question.prompt,
          type: question.type,
          required: question.required !== false,
          ...(question.type === 'single_choice'
            ? { options: question.options.map((option) => option.trim()).filter(Boolean) }
            : {}),
        })),
    };
    try {
      const saved = survey
        ? await api.updateOutcomeSurvey(reqCampaignId, payload)
        : await api.createOutcomeSurvey(reqCampaignId, payload);
      if (!isCurrent()) return;

      if (editRevisionRef.current === revisionAtSaveStart) {
        hydrate({ survey: saved });
        setNotice(t('outcomeSurvey.saved'));
      } else {
        setSurvey(saved);
        setDirty(true);
        setNotice(t('outcomeSurvey.savedWithPendingEdits'));
      }
    } catch (err) {
      if (!isCurrent()) return;
      setActionError(err.message || t('outcomeSurvey.actionError'));
    } finally {
      if (isCurrent()) {
        setSaving(false);
      }
    }
  }

  async function open() {
    setBusyAction('open');
    setActionError('');
    setNotice('');
    const actionGeneration = actionGenerationRef.current;
    const isCurrent = () =>
      actionGenerationRef.current === actionGeneration && campaignIdRef.current === campaignId;
    try {
      const result = await api.openOutcomeSurvey(campaignId, {});
      if (!isCurrent()) return;
      setSurvey(result.survey);
      setNotice(t('outcomeSurvey.opened', { count: result.invited }));
      loadResults();
    } catch (err) {
      if (isCurrent()) setActionError(err.message || t('outcomeSurvey.actionError'));
    } finally {
      if (isCurrent()) setBusyAction('');
    }
  }

  async function close() {
    setBusyAction('close');
    setActionError('');
    setNotice('');
    const actionGeneration = actionGenerationRef.current;
    const isCurrent = () =>
      actionGenerationRef.current === actionGeneration && campaignIdRef.current === campaignId;
    try {
      const result = await api.closeOutcomeSurvey(campaignId);
      if (!isCurrent()) return;
      setSurvey(result.survey);
      setNotice(t('outcomeSurvey.closedNotice'));
      loadResults();
    } catch (err) {
      if (isCurrent()) setActionError(err.message || t('outcomeSurvey.actionError'));
    } finally {
      if (isCurrent()) setBusyAction('');
    }
  }

  if (loading) {
    return (
      <section className="campaign-card" aria-labelledby="outcome-survey-editor-heading">
        <h2 id="outcome-survey-editor-heading" style={{ fontSize: '1.15rem' }}>
          {t('outcomeSurvey.manageTitle')}
        </h2>
        <p role="status" style={{ color: 'var(--color-text-hint)' }}>
          {t('outcomeSurvey.loading')}
        </p>
      </section>
    );
  }

  if (loadError) {
    return (
      <section className="campaign-card" aria-labelledby="outcome-survey-editor-heading">
        <h2 id="outcome-survey-editor-heading" style={{ fontSize: '1.15rem' }}>
          {t('outcomeSurvey.manageTitle')}
        </h2>
        <p role="alert" style={{ color: 'var(--color-status-error)' }}>
          {loadError}
        </p>
      </section>
    );
  }

  const isDraft = !survey || survey.status === 'draft';

  return (
    <section className="campaign-card" aria-labelledby="outcome-survey-editor-heading">
      <h2 id="outcome-survey-editor-heading" style={{ fontSize: '1.15rem' }}>
        {t('outcomeSurvey.manageTitle')}
      </h2>

      {isDraft ? (
        <div style={{ marginTop: '0.75rem' }}>
          <p style={{ color: 'var(--color-text-hint)', fontSize: '0.875rem' }}>
            {t('outcomeSurvey.manageSubtitle')}
          </p>

          {(survey?.version !== undefined && survey?.version !== null) || dirty ? (
            <div
              style={{
                display: 'flex',
                gap: '0.75rem',
                alignItems: 'center',
                flexWrap: 'wrap',
                fontSize: '0.8rem',
                marginBottom: '0.75rem',
              }}
            >
              {survey?.version !== undefined && survey?.version !== null && (
                <span style={{ color: 'var(--color-text-hint)' }}>
                  {t('outcomeSurvey.versionLabel', { version: survey.version })}
                </span>
              )}
              {dirty && (
                <span role="status" style={{ color: 'var(--color-status-warning, #b45309)' }}>
                  {t('outcomeSurvey.unsavedChanges')}
                </span>
              )}
            </div>
          ) : null}

          <label htmlFor="outcome-survey-title" style={{ fontWeight: 600, display: 'block' }}>
            {t('outcomeSurvey.fieldTitle')}
          </label>
          <input
            id="outcome-survey-title"
            type="text"
            maxLength={200}
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              markEdited();
            }}
            style={{ width: '100%', marginTop: '0.25rem' }}
          />

          <label
            htmlFor="outcome-survey-intro"
            style={{ fontWeight: 600, display: 'block', marginTop: '0.75rem' }}
          >
            {t('outcomeSurvey.fieldIntro')}
          </label>
          <textarea
            id="outcome-survey-intro"
            rows={3}
            maxLength={2000}
            value={intro}
            onChange={(event) => {
              setIntro(event.target.value);
              markEdited();
            }}
            style={{ width: '100%', marginTop: '0.25rem' }}
          />

          <h3 style={{ fontSize: '1rem', marginTop: '1.1rem' }}>{t('outcomeSurvey.questions')}</h3>
          {questions.length === 0 && (
            <p style={{ color: 'var(--color-text-hint)' }}>{t('outcomeSurvey.noQuestions')}</p>
          )}

          {questions.map((question, index) => (
            <fieldset
              key={`question-${index}`}
              style={{
                border: '1px solid var(--color-border-lighter)',
                borderRadius: '8px',
                marginBottom: '0.75rem',
                padding: '0.75rem',
              }}
            >
              <legend style={{ fontSize: '0.8rem', color: 'var(--color-text-hint)' }}>
                {t('outcomeSurvey.questionNumber', { number: index + 1 })}
              </legend>

              <label htmlFor={`question-prompt-${index}`} style={{ fontWeight: 600 }}>
                {t('outcomeSurvey.fieldPrompt')}
              </label>
              <input
                id={`question-prompt-${index}`}
                type="text"
                maxLength={500}
                value={question.prompt}
                onChange={(event) => updateQuestion(index, { prompt: event.target.value })}
                style={{ width: '100%', marginTop: '0.25rem' }}
              />

              <label
                htmlFor={`question-type-${index}`}
                style={{ display: 'block', marginTop: '0.6rem' }}
              >
                {t('outcomeSurvey.fieldType')}
              </label>
              <select
                id={`question-type-${index}`}
                value={question.type}
                onChange={(event) => updateQuestion(index, { type: event.target.value })}
                style={{ marginTop: '0.25rem' }}
              >
                {QUESTION_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {t(`outcomeSurvey.types.${type}`)}
                  </option>
                ))}
              </select>

              {question.type === 'single_choice' && (
                <div style={{ marginTop: '0.6rem' }}>
                  <span style={{ fontWeight: 600 }}>{t('outcomeSurvey.fieldOptions')}</span>
                  {question.options.map((option, optionIndex) => (
                    <input
                      // eslint-disable-next-line react/no-array-index-key -- options are positional inputs, not identities
                      key={`option-${index}-${optionIndex}`}
                      type="text"
                      maxLength={200}
                      aria-label={t('outcomeSurvey.optionLabel', { number: optionIndex + 1 })}
                      value={option}
                      onChange={(event) => {
                        const next = [...question.options];
                        next[optionIndex] = event.target.value;
                        updateQuestion(index, { options: next });
                      }}
                      style={{ display: 'block', width: '100%', marginTop: '0.25rem' }}
                    />
                  ))}
                  {question.options.length < MAX_OPTIONS && (
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => updateQuestion(index, { options: [...question.options, ''] })}
                      style={{ marginTop: '0.5rem', fontSize: '0.8rem' }}
                    >
                      {t('outcomeSurvey.addOption')}
                    </button>
                  )}
                </div>
              )}

              <label
                style={{
                  display: 'flex',
                  gap: '0.4rem',
                  alignItems: 'center',
                  marginTop: '0.6rem',
                }}
              >
                <input
                  type="checkbox"
                  checked={question.required !== false}
                  onChange={(event) => updateQuestion(index, { required: event.target.checked })}
                  style={{ width: 'auto' }}
                />
                {t('outcomeSurvey.fieldRequired')}
              </label>

              <button
                type="button"
                className="btn-secondary"
                onClick={() => removeQuestion(index)}
                style={{ marginTop: '0.6rem', fontSize: '0.8rem' }}
              >
                {t('outcomeSurvey.removeQuestion')}
              </button>
            </fieldset>
          ))}

          <button
            type="button"
            className="btn-secondary"
            onClick={addQuestion}
            disabled={questions.length >= MAX_QUESTIONS}
            style={{ marginTop: '0.35rem' }}
          >
            {t('outcomeSurvey.addQuestion')}
          </button>

          {actionError && (
            <p role="alert" style={{ color: 'var(--color-status-error)', marginTop: '0.75rem' }}>
              {actionError}
            </p>
          )}
          {notice && (
            <p role="status" style={{ marginTop: '0.75rem' }}>
              {notice}
            </p>
          )}

          <div style={{ display: 'flex', gap: '0.75rem', marginTop: '1rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn-primary"
              onClick={saveDraft}
              disabled={saving || !title.trim()}
            >
              {saving ? t('outcomeSurvey.saving') : t('outcomeSurvey.saveDraft')}
            </button>
            <button
              type="button"
              className="btn-primary"
              onClick={open}
              disabled={busyAction === 'open' || !survey || !questions.length}
            >
              {busyAction === 'open'
                ? t('outcomeSurvey.publishing')
                : t('outcomeSurvey.openSurvey')}
            </button>
          </div>
          {!survey && (
            <p style={{ color: 'var(--color-text-hint)', fontSize: '0.8rem', marginTop: '0.5rem' }}>
              {t('outcomeSurvey.saveBeforeOpen')}
            </p>
          )}
        </div>
      ) : (
        <div style={{ marginTop: '0.75rem' }}>
          <p style={{ fontWeight: 600 }}>{survey.title}</p>
          <p style={{ color: 'var(--color-text-hint)', fontSize: '0.85rem' }}>
            {survey.status === 'open' ? t('outcomeSurvey.open') : t('outcomeSurvey.closed')}
            {results
              ? ` · ${t('outcomeSurvey.responseCount', { count: results.response_count })}`
              : ''}
          </p>

          {actionError && (
            <p role="alert" style={{ color: 'var(--color-status-error)' }}>
              {actionError}
            </p>
          )}
          {notice && <p role="status">{notice}</p>}

          <h3 style={{ fontSize: '1rem', marginTop: '1rem' }}>{t('outcomeSurvey.results')}</h3>
          {resultsError ? (
            <div
              style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}
            >
              <p role="alert" style={{ color: 'var(--color-status-error)', margin: 0 }}>
                {resultsError}
              </p>
              <button
                type="button"
                className="btn-secondary"
                onClick={loadResultsData}
                disabled={resultsLoading}
              >
                {t('outcomeSurvey.retry')}
              </button>
            </div>
          ) : results ? (
            <ResultsBlock results={results.results} responseCount={results.response_count} />
          ) : (
            <p role="status" style={{ color: 'var(--color-text-hint)' }}>
              {t('outcomeSurvey.loading')}
            </p>
          )}

          <h3 style={{ fontSize: '1rem', marginTop: '1.25rem' }}>{t('outcomeSurvey.history')}</h3>
          {eventsError ? (
            <div
              style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}
            >
              <p role="alert" style={{ color: 'var(--color-status-error)', margin: 0 }}>
                {eventsError}
              </p>
              <button
                type="button"
                className="btn-secondary"
                onClick={loadEventsData}
                disabled={eventsLoading}
              >
                {t('outcomeSurvey.retry')}
              </button>
            </div>
          ) : eventsLoading && !eventsLoaded ? (
            <p role="status" style={{ color: 'var(--color-text-hint)' }}>
              {t('outcomeSurvey.loading')}
            </p>
          ) : events.length === 0 ? (
            <p style={{ color: 'var(--color-text-hint)' }}>{t('outcomeSurvey.noHistory')}</p>
          ) : (
            <ol style={{ paddingLeft: '1.1rem' }}>
              {events.map((event) => (
                <li key={event.id} style={{ fontSize: '0.85rem' }}>
                  {t(`outcomeSurvey.status.${event.to_status}`)}{' '}
                  <span style={{ color: 'var(--color-text-hint)' }}>
                    {new Date(event.created_at).toLocaleString()}
                  </span>
                </li>
              ))}
            </ol>
          )}

          {survey.status === 'open' && (
            <button
              type="button"
              className="btn-secondary"
              onClick={close}
              disabled={busyAction === 'close'}
              style={{ marginTop: '1rem' }}
            >
              {busyAction === 'close' ? t('outcomeSurvey.closing') : t('outcomeSurvey.closeSurvey')}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
