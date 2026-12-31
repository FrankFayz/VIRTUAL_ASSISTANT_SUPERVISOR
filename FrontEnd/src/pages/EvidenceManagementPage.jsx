import { useEffect, useMemo, useState } from 'react'
import './EvidenceManagementPage.css'
import { formatDetectionLabel } from '../utils/detectionLabels.js'

const API_BASE = '/api'

function firstValue(record, keys, fallback = '') {
  for (const key of keys) {
    if (record?.[key] !== undefined && record[key] !== null && record[key] !== '') {
      return record[key]
    }
  }
  return fallback
}

function displayBehaviour(value) {
  if (!value) return '—'
  return formatDetectionLabel(value)
}

function resolveMediaUrl(value) {
  if (!value) return ''
  const url = String(value)
  if (/^https?:\/\//i.test(url) || url.startsWith('/')) return url
  return `/${url}`
}

function formatTime(value) {
  if (!value) return '—'
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return String(value)
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(parsed)
}

function formatConfidence(value) {
  if (value === undefined || value === null || value === '') return '—'
  const numericValue = Number(value)
  if (Number.isNaN(numericValue)) return String(value)
  return `${(numericValue <= 1 ? numericValue * 100 : numericValue).toFixed(1)}%`
}

function normalizeHistory(value) {
  if (!Array.isArray(value)) return []
  return value.map((entry) => {
    if (typeof entry === 'string') return entry
    return `${displayBehaviour(firstValue(entry, ['behaviour', 'behavior', 'label'], 'Detection'))} · ${formatConfidence(firstValue(entry, ['confidence', 'score']))}`
  })
}

function normalizeEvidenceRecord(record) {
  const incidentId = firstValue(record, ['incident_id', 'incidentId', 'id'], '—')
  const originalVideo = firstValue(record, ['original_video_url', 'originalVideoUrl', 'original_video'])
  return {
    id: String(incidentId),
    camera: firstValue(record, ['camera', 'camera_name', 'cameraName'], '—'),
    behaviour: displayBehaviour(firstValue(record, ['detected_behaviour', 'detected_behavior', 'behaviour', 'behavior', 'label'])),
    time: formatTime(firstValue(record, ['time', 'timestamp', 'detected_at', 'detectedAt'])),
    confidence: formatConfidence(firstValue(record, ['confidence', 'score'])),
    reviewStatus: firstValue(record, ['review_status', 'reviewStatus', 'status'], '—'),
    originalVideo: resolveMediaUrl(originalVideo),
    summary: firstValue(record, ['summary', 'detection_summary', 'detectionSummary'], ''),
    history: normalizeHistory(firstValue(record, ['detection_history', 'detectionHistory', 'history'], [])),
    reviewUrl: firstValue(record, ['review_url', 'reviewUrl', 'review_endpoint', 'reviewEndpoint'], ''),
  }
}

function normalizeEvidencePayload(payload) {
  const records = Array.isArray(payload)
    ? payload
    : payload?.results || payload?.evidence || payload?.records || []
  return Array.isArray(records) ? records.map(normalizeEvidenceRecord) : []
}

export default function EvidenceManagementPage() {
  const [evidence, setEvidence] = useState([])
  const [selectedEvidence, setSelectedEvidence] = useState(null)
  const [comment, setComment] = useState('')
  const [connectionState, setConnectionState] = useState('loading')
  const [error, setError] = useState('')
  const [actionMessage, setActionMessage] = useState('')
  const [savingAction, setSavingAction] = useState('')
  const [clearingEvidence, setClearingEvidence] = useState(false)
  const [clearMessage, setClearMessage] = useState('')
  const [clearMessageIsError, setClearMessageIsError] = useState(false)

  useEffect(() => {
    let active = true
    fetch(`${API_BASE}/evidence/`)
      .then(async (response) => {
        if (response.status === 404) {
          const unavailableError = new Error('The Django evidence endpoint is not available yet.')
          unavailableError.code = 'EVIDENCE_ENDPOINT_UNAVAILABLE'
          throw unavailableError
        }
        if (!response.ok) throw new Error('Could not load evidence records from Django.')
        return response.json()
      })
      .then((payload) => {
        if (!active) return
        setEvidence(normalizeEvidencePayload(payload))
        setConnectionState('connected')
      })
      .catch((requestError) => {
        if (!active) return
        setConnectionState(requestError.code === 'EVIDENCE_ENDPOINT_UNAVAILABLE' ? 'unavailable' : 'error')
        setError(requestError.message)
      })
    return () => { active = false }
  }, [])

  const selectedHistory = useMemo(
    () => selectedEvidence?.history?.length ? selectedEvidence.history : ['No detection history was returned by Django.'],
    [selectedEvidence],
  )

  const openEvidence = (item) => {
    setSelectedEvidence(item)
    setComment('')
    setActionMessage('')
  }

  const clearAllEvidence = async () => {
    if (!evidence.length || clearingEvidence) return

    const recordLabel = evidence.length === 1 ? '1 evidence record' : `${evidence.length} evidence records`
    const confirmed = window.confirm(
      `Clear ${recordLabel} and its uploaded video files? This cannot be undone.`,
    )
    if (!confirmed) return

    setClearingEvidence(true)
    setClearMessage('')
    setClearMessageIsError(false)
    setError('')
    try {
      const response = await fetch(`${API_BASE}/evidence/`, { method: 'DELETE' })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(payload.detail || 'Django could not clear the evidence records.')
      }

      setEvidence([])
      setSelectedEvidence(null)
      setClearMessage(payload.file_cleanup_warning
        ? `${payload.detail} ${payload.file_cleanup_warning}`
        : payload.detail)
      setConnectionState('connected')
    } catch (requestError) {
      setClearMessageIsError(true)
      setClearMessage(requestError.message)
    } finally {
      setClearingEvidence(false)
    }
  }

  const executeReviewAction = async (action) => {
    if (!selectedEvidence) return
    setActionMessage('')
    if (!selectedEvidence.reviewUrl) {
      setActionMessage('No Django review endpoint was returned for this incident. No changes were saved.')
      return
    }

    setSavingAction(action)
    try {
      const response = await fetch(selectedEvidence.reviewUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, comment }),
      })
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}))
        throw new Error(payload.detail || 'Django could not save the review decision.')
      }

      const statusLabels = {
        reviewed: 'Reviewed',
        dismissed: 'Dismissed',
        escalated: 'Escalated',
      }
      const updatedEvidence = {
        ...selectedEvidence,
        reviewStatus: statusLabels[action],
      }
      setSelectedEvidence(updatedEvidence)
      setEvidence((current) => current.map((item) => item.id === updatedEvidence.id ? updatedEvidence : item))
      setComment('')
      setActionMessage('Review decision saved.')
    } catch (requestError) {
      setActionMessage(requestError.message)
    } finally {
      setSavingAction('')
    }
  }

  const connectionLabel = {
    loading: 'Connecting to Django',
    connected: 'Evidence service connected',
    unavailable: 'Evidence service unavailable',
    error: 'Evidence service error',
  }[connectionState]

  return (
    <section className="evidence-page">
      <div className="evidence-workspace">
        <header className="evidence-page-header">
          <div>
            <p className="evidence-eyebrow">INCIDENT REVIEW</p>
            <h2>Evidence Management</h2>
            <p className="evidence-subtitle">Review detected examination incidents.</p>
          </div>
          <div className="evidence-page-header-actions">
            <button
              className="clear-evidence-button"
              type="button"
              onClick={clearAllEvidence}
              disabled={!evidence.length || clearingEvidence || connectionState !== 'connected'}
              title={evidence.length ? 'Permanently clear all evidence and uploaded clips' : 'There is no evidence to clear'}
            >
              {clearingEvidence ? 'Clearing…' : `Clear all${evidence.length ? ` (${evidence.length})` : ''}`}
            </button>
            <span className={`evidence-connection is-${connectionState}`}>
              <i />{connectionLabel}
            </span>
          </div>
        </header>

        {error && (
          <p className="evidence-service-message" role="status">
            {error} Evidence records are not replaced with sample data.
          </p>
        )}

        {clearMessage && (
          <p className={`evidence-clear-message${clearMessageIsError ? ' is-error' : ''}`} role="status">{clearMessage}</p>
        )}

        <section className="evidence-list-section" aria-label="Detected evidence incidents">
          <div className="evidence-table-wrap">
            <table className="evidence-table">
              <thead>
                <tr>
                  <th scope="col">Incident ID</th>
                  <th scope="col">Camera</th>
                  <th scope="col">Detected behaviour</th>
                  <th scope="col">Time</th>
                  <th scope="col">Confidence</th>
                  <th scope="col">Review status</th>
                  <th scope="col" className="evidence-action-column"><span className="sr-only">View evidence</span></th>
                </tr>
              </thead>
              <tbody>
                {connectionState === 'loading' && (
                  <tr><td colSpan="7" className="evidence-empty-row">Loading evidence from Django…</td></tr>
                )}
                {connectionState !== 'loading' && evidence.length === 0 && (
                  <tr>
                    <td colSpan="7" className="evidence-empty-row">
                      {connectionState === 'unavailable'
                        ? 'No evidence endpoint is connected to this Django instance.'
                        : 'No evidence records have been returned.'}
                    </td>
                  </tr>
                )}
                {evidence.map((item, index) => (
                  <tr key={`${item.id}-${index}`}>
                    <td data-label="Incident ID" className="incident-id">{item.id}</td>
                    <td data-label="Camera">{item.camera}</td>
                    <td data-label="Detected behaviour" className="behaviour-cell">{item.behaviour}</td>
                    <td data-label="Time">{item.time}</td>
                    <td data-label="Confidence">{item.confidence}</td>
                    <td data-label="Review status"><span className="review-status">{item.reviewStatus}</span></td>
                    <td data-label="" className="evidence-action-column">
                      <button className="view-evidence-button" type="button" onClick={() => openEvidence(item)}>
                        View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {selectedEvidence && (
          <section className="evidence-viewer" aria-labelledby="evidence-viewer-title">
            <div className="evidence-viewer-heading">
              <div>
                <p className="evidence-eyebrow">INCIDENT {selectedEvidence.id}</p>
                <h3 id="evidence-viewer-title">Evidence viewer</h3>
              </div>
              <button className="close-viewer-button" type="button" onClick={() => setSelectedEvidence(null)}>
                Close
              </button>
            </div>

            <div className="evidence-video-grid">
              <div className="evidence-video-panel">
                <div className="video-panel-heading"><span>Evidence video</span></div>
                {selectedEvidence.originalVideo ? (
                  <video controls preload="metadata" src={selectedEvidence.originalVideo} />
                ) : (
                  <div className="video-unavailable">Django did not return an evidence video for this incident.</div>
                )}
              </div>
            </div>

            <div className="evidence-details-grid">
              <article className="detection-summary">
                <p className="evidence-eyebrow">DETECTION SUMMARY</p>
                <h4>{selectedEvidence.behaviour}</h4>
                <p>{selectedEvidence.camera} · {selectedEvidence.time}</p>
                {selectedEvidence.summary && <p className="summary-copy">{selectedEvidence.summary}</p>}
                <p className="human-review-note">
                  This is a suspicious behaviour alert, not proof of cheating. Final assessment remains with the invigilator.
                </p>
              </article>
              <article className="detection-history">
                <div className="history-confidence">
                  <span>Confidence</span>
                  <strong>{selectedEvidence.confidence}</strong>
                </div>
                <div className="history-heading">Detection history</div>
                <ul>
                  {selectedHistory.map((entry, index) => <li key={`${entry}-${index}`}>{entry}</li>)}
                </ul>
              </article>
            </div>

            <form className="review-form" onSubmit={(event) => event.preventDefault()}>
              <label htmlFor="review-comment">Comment</label>
              <textarea
                id="review-comment"
                value={comment}
                onChange={(event) => setComment(event.target.value)}
                placeholder="Add a short review comment"
                rows="3"
              />
              <p className="review-form-note">Comments and decisions are saved only when Django returns a review endpoint for this incident.</p>
              <div className="review-actions">
                <button type="button" className="review-action-button primary" disabled={Boolean(savingAction)} onClick={() => executeReviewAction('reviewed')}>
                  {savingAction === 'reviewed' ? 'Saving…' : 'Mark as Reviewed'}
                </button>
                <button type="button" className="review-action-button secondary" disabled={Boolean(savingAction)} onClick={() => executeReviewAction('dismissed')}>
                  {savingAction === 'dismissed' ? 'Saving…' : 'Dismiss'}
                </button>
                <button type="button" className="review-action-button escalate" disabled={Boolean(savingAction)} onClick={() => executeReviewAction('escalated')}>
                  {savingAction === 'escalated' ? 'Saving…' : 'Escalate'}
                </button>
              </div>
              {actionMessage && <p className="action-message" role="status">{actionMessage}</p>}
            </form>
          </section>
        )}
      </div>
    </section>
  )
}
