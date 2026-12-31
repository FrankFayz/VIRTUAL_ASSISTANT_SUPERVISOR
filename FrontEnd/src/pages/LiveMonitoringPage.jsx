import { useCallback, useEffect, useRef, useState } from 'react'
import './LiveMonitoringPage.css'
import { formatDetectionLabel, isNormalDetection } from '../utils/detectionLabels.js'

const API_BASE = '/api'
const FRAME_INTERVAL_MS = 350
const MAX_FRAME_WIDTH = 640
const EVIDENCE_DURATION_MS = 5000
const EVIDENCE_COOLDOWN_MS = 6500
const EVIDENCE_VIDEO_BITRATE = 800000

function getRecordingMimeType() {
  const candidates = [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ]
  return candidates.find((type) => window.MediaRecorder?.isTypeSupported(type)) || ''
}

function formatModelName(value) {
  if (!value) return 'VAS detection model'
  return String(value)
    .replace(/\.[^.]+$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (character) => character.toUpperCase())
}

export default function LiveMonitoringPage() {
  const videoRef = useRef(null)
  const overlayRef = useRef(null)
  const captureRef = useRef(null)
  const streamRef = useRef(null)
  const runningRef = useRef(false)
  const requestRef = useRef(null)
  const evidenceRecordingRef = useRef(null)
  const evidenceCooldownRef = useRef(0)
  const modelInfoRef = useRef(null)
  const [cameras, setCameras] = useState([])
  const [selectedCamera, setSelectedCamera] = useState('')
  const [detections, setDetections] = useState([])
  const [capturedSize, setCapturedSize] = useState(null)
  const [modelInfo, setModelInfo] = useState(null)
  const [cameraSize, setCameraSize] = useState(null)
  const [running, setRunning] = useState(false)
  const [loadingCamera, setLoadingCamera] = useState(false)
  const [inferenceMs, setInferenceMs] = useState(null)
  const [error, setError] = useState('')
  const [evidenceMessage, setEvidenceMessage] = useState('')
  const [recordingEvidence, setRecordingEvidence] = useState(false)

  useEffect(() => {
    let active = true
    fetch(`${API_BASE}/model-info/`)
      .then(async (response) => {
        if (!response.ok) throw new Error('Could not reach the VAS model service.')
        return response.json()
      })
      .then((data) => {
        if (active) {
          setModelInfo(data)
          modelInfoRef.current = data
        }
      })
      .catch((requestError) => {
        if (active) setError(requestError.message)
      })
    return () => { active = false }
  }, [])

  const stopCamera = useCallback(() => {
    evidenceRecordingRef.current?.stop()
    runningRef.current = false
    requestRef.current?.abort()
    requestRef.current = null
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
    setRunning(false)
    setLoadingCamera(false)
    setDetections([])
    setCapturedSize(null)
    setInferenceMs(null)
    setCameraSize(null)
    if (overlayRef.current) {
      const context = overlayRef.current.getContext('2d')
      context.clearRect(0, 0, overlayRef.current.width, overlayRef.current.height)
    }
  }, [])

  const startEvidenceRecording = useCallback((detectionSnapshot) => {
    const suspiciousDetections = detectionSnapshot.filter((item) => !isNormalDetection(item.label))
    const cameraStream = streamRef.current
    if (!suspiciousDetections.length || !cameraStream) return
    if (evidenceRecordingRef.current || Date.now() < evidenceCooldownRef.current) return

    const mimeType = getRecordingMimeType()
    if (!mimeType || !window.MediaRecorder) {
      setEvidenceMessage('This browser cannot record evidence clips. Use a current Chrome or Edge browser.')
      return
    }

    const primaryDetection = [...suspiciousDetections].sort((left, right) => right.confidence - left.confidence)[0]
    const cameraName = cameraStream.getVideoTracks()[0]?.label || 'Camera'
    const chunks = []
    let stopped = false
    let finalized = false
    let recorder

    try {
      recorder = new window.MediaRecorder(cameraStream, {
        mimeType,
        videoBitsPerSecond: EVIDENCE_VIDEO_BITRATE,
      })
    } catch (recordingError) {
      setEvidenceMessage(recordingError.message || 'Evidence recording could not start.')
      return
    }

    const recording = {
      history: detectionSnapshot.map((item) => ({ ...item, captured_at: new Date().toISOString() })),
      timeoutId: null,
      stop: () => {
        if (recording.timeoutId) window.clearTimeout(recording.timeoutId)
        if (recorder.state !== 'inactive') recorder.stop()
      },
    }

    const uploadEvidence = async () => {
      const videoBlob = new Blob(chunks, { type: mimeType })
      if (!videoBlob.size) {
        setEvidenceMessage('The evidence clip was empty and was not saved.')
        return
      }

      const body = new FormData()
      body.append('original_video', videoBlob, 'evidence.webm')
      body.append('camera', cameraName)
      body.append('detected_behaviour', primaryDetection.label)
      body.append('confidence', String(primaryDetection.confidence))
      body.append('detected_at', new Date().toISOString())
      body.append('model_name', modelInfoRef.current?.model || '')
      body.append(
        'summary',
        `${formatDetectionLabel(primaryDetection.label)} detected at ${(primaryDetection.confidence * 100).toFixed(1)}% confidence.`,
      )
      body.append('detection_history', JSON.stringify(recording.history))

      try {
        const response = await fetch(`${API_BASE}/evidence/`, { method: 'POST', body })
        const payload = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(payload.detail || 'Django could not save the evidence clip.')
        setEvidenceMessage(`Evidence saved for ${formatDetectionLabel(primaryDetection.label)}.`)
      } catch (uploadError) {
        setEvidenceMessage(uploadError.message)
      }
    }

    recorder.ondataavailable = (event) => {
      if (event.data.size) chunks.push(event.data)
    }
    recorder.onstop = () => {
      if (stopped || finalized) return
      stopped = true
      finalized = true
      if (evidenceRecordingRef.current === recording) evidenceRecordingRef.current = null
      setRecordingEvidence(false)
      void uploadEvidence()
    }
    recorder.onerror = () => setEvidenceMessage('The evidence recording failed.')

    try {
      evidenceRecordingRef.current = recording
      evidenceCooldownRef.current = Date.now() + EVIDENCE_COOLDOWN_MS
      recorder.start(250)
      setRecordingEvidence(true)
      setEvidenceMessage('Recording a 5-second evidence clip…')
      recording.timeoutId = window.setTimeout(recording.stop, EVIDENCE_DURATION_MS)
    } catch (recordingError) {
      setEvidenceMessage(recordingError.message || 'Evidence recording could not start.')
      recording.stop()
    }
  }, [])

  const processFrames = useCallback(async () => {
    while (runningRef.current) {
      const video = videoRef.current
      const captureCanvas = captureRef.current
      if (!video || !captureCanvas || video.readyState < 2 || !video.videoWidth) {
        await new Promise((resolve) => window.setTimeout(resolve, 100))
        continue
      }

      const scale = Math.min(1, MAX_FRAME_WIDTH / video.videoWidth)
      const width = Math.round(video.videoWidth * scale)
      const height = Math.round(video.videoHeight * scale)
      captureCanvas.width = width
      captureCanvas.height = height
      const context = captureCanvas.getContext('2d')
      context.drawImage(video, 0, 0, width, height)

      try {
        const blob = await new Promise((resolve) => captureCanvas.toBlob(resolve, 'image/jpeg', 0.78))
        if (!blob) throw new Error('Could not capture a camera frame.')

        const body = new FormData()
        body.append('frame', blob, 'camera-frame.jpg')
        const controller = new AbortController()
        requestRef.current = controller
        const response = await fetch(`${API_BASE}/live-detect/`, {
          method: 'POST',
          body,
          signal: controller.signal,
        })
        const data = await response.json()
        if (!response.ok) throw new Error(data.detail || 'Frame detection failed.')
        if (!runningRef.current) break
        setDetections(data.detections)
        setCapturedSize({ width: data.frame_width, height: data.frame_height })
        setInferenceMs(data.inference_ms)
        if (evidenceRecordingRef.current) {
          data.detections.forEach((item) => {
            evidenceRecordingRef.current.history.push({
              ...item,
              captured_at: new Date().toISOString(),
            })
          })
        }
        if (data.detections.some((item) => !isNormalDetection(item.label))) {
          startEvidenceRecording(data.detections)
        }
      } catch (requestError) {
        if (requestError.name !== 'AbortError' && runningRef.current) {
          setError(requestError.message)
          stopCamera()
          break
        }
      } finally {
        requestRef.current = null
      }

      if (runningRef.current) {
        await new Promise((resolve) => window.setTimeout(resolve, FRAME_INTERVAL_MS))
      }
    }
  }, [startEvidenceRecording, stopCamera])

  const startCamera = async () => {
    setError('')
    setLoadingCamera(true)
    if (!navigator.mediaDevices?.getUserMedia) {
      setError(window.isSecureContext
        ? 'This browser does not support camera access.'
        : 'Camera access requires HTTPS, or localhost during development.')
      setLoadingCamera(false)
      return
    }

    try {
      const videoConstraints = selectedCamera
        ? { deviceId: { exact: selectedCamera }, width: { ideal: 1280 }, height: { ideal: 720 } }
        : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: videoConstraints,
      })
      streamRef.current = stream
      const video = videoRef.current
      const metadataLoaded = new Promise((resolve, reject) => {
        video.addEventListener('loadedmetadata', resolve, { once: true })
        video.addEventListener('error', reject, { once: true })
      })
      video.srcObject = stream
      await metadataLoaded
      await video.play()
      setCameraSize({ width: video.videoWidth, height: video.videoHeight })

      const availableCameras = (await navigator.mediaDevices.enumerateDevices())
        .filter((device) => device.kind === 'videoinput')
      setCameras(availableCameras)
      const activeCamera = stream.getVideoTracks()[0]?.getSettings().deviceId
      setSelectedCamera(activeCamera || '')
      runningRef.current = true
      setRunning(true)
      setLoadingCamera(false)
      void processFrames()
    } catch (cameraError) {
      stopCamera()
      if (cameraError.name === 'NotAllowedError') {
        setError('Camera permission was denied. Allow camera access in your browser and try again.')
      } else if (cameraError.name === 'NotFoundError') {
        setError('No camera was found. Connect a webcam or use a device with a camera.')
      } else {
        setError(cameraError.message || 'Could not start the camera.')
      }
    }
  }

  useEffect(() => {
    const canvas = overlayRef.current
    if (!canvas || !cameraSize) return
    canvas.width = cameraSize.width
    canvas.height = cameraSize.height
    const context = canvas.getContext('2d')
    context.clearRect(0, 0, canvas.width, canvas.height)
    const scaleX = capturedSize ? canvas.width / capturedSize.width : 1
    const scaleY = capturedSize ? canvas.height / capturedSize.height : 1

    detections.forEach((detection) => {
      const [rawX1, rawY1, rawX2, rawY2] = detection.box_xyxy
      const x1 = rawX1 * scaleX
      const y1 = rawY1 * scaleY
      const x2 = rawX2 * scaleX
      const y2 = rawY2 * scaleY
      const isNormal = isNormalDetection(detection.label)
      const color = isNormal ? '#8db4ee' : '#f0cc69'
      const label = `${formatDetectionLabel(detection.label)} ${(detection.confidence * 100).toFixed(1)}%`
      context.strokeStyle = color
      context.lineWidth = Math.max(2, canvas.width / 400)
      context.strokeRect(x1, y1, x2 - x1, y2 - y1)
      context.font = `600 ${Math.max(14, canvas.width / 55)}px system-ui`
      const labelWidth = context.measureText(label).width + 14
      const labelHeight = Math.max(24, canvas.width / 35)
      const labelY = Math.max(labelHeight, y1)
      context.fillStyle = color
      context.fillRect(x1, labelY - labelHeight, labelWidth, labelHeight)
      context.fillStyle = '#11151d'
      context.fillText(label, x1 + 7, labelY - labelHeight / 2 + 5)
    })
  }, [cameraSize, capturedSize, detections])

  useEffect(() => () => {
    runningRef.current = false
    requestRef.current?.abort()
    streamRef.current?.getTracks().forEach((track) => track.stop())
  }, [])

  const suspiciousDetections = detections.filter((item) => !isNormalDetection(item.label))
  const modelName = formatModelName(modelInfo?.model)

  return (
    <section className="monitoring-page">
      <div className="monitoring-workspace">
        <div className="section-heading">
          <div>
            <p className="eyebrow">EXAMINATION MONITORING</p>
            <h2>Live camera</h2>
          </div>
          <span className="model-name">{modelName}</span>
        </div>

        <section className="monitor-grid">
          <article className="camera-card">
            <div className="card-heading">
              <h3>Camera preview</h3>
              <span className={`live-badge ${running ? 'active' : ''}`}>
                <i />{running ? 'Monitoring' : 'Stopped'}
              </span>
            </div>

            <div
              className="camera-stage"
              style={cameraSize ? { aspectRatio: `${cameraSize.width} / ${cameraSize.height}` } : undefined}
            >
              <video ref={videoRef} autoPlay muted playsInline />
              <canvas ref={overlayRef} className="prediction-overlay" />
              {!running && (
                <div className="camera-placeholder">
                  <svg viewBox="0 0 32 32" aria-hidden="true">
                    <path d="M5 9.5h4l2-3h10l2 3h4.5a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2h-22a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2Z" />
                    <circle cx="16" cy="17.5" r="5" />
                  </svg>
                  <strong>Camera is off</strong>
                  <span>Start monitoring when you are ready.</span>
                </div>
              )}
            </div>
            <canvas ref={captureRef} className="hidden-canvas" />

            <div className="camera-controls">
              <label className="camera-select">
                <span>Camera</span>
                <select
                  value={selectedCamera}
                  onChange={(event) => setSelectedCamera(event.target.value)}
                  disabled={running || loadingCamera}
                >
                  <option value="">Default camera</option>
                  {cameras.map((camera, index) => (
                    <option key={camera.deviceId} value={camera.deviceId}>
                      {camera.label || `Camera ${index + 1}`}
                    </option>
                  ))}
                </select>
              </label>
              {!running ? (
                <button className="start-button" onClick={startCamera} disabled={loadingCamera || !modelInfo}>
                  {loadingCamera ? 'Starting…' : 'Start monitoring'}
                </button>
              ) : (
                <button className="stop-button" onClick={stopCamera}>Stop monitoring</button>
              )}
            </div>
            {error && <p className="error-message" role="alert">{error}</p>}
            {(recordingEvidence || evidenceMessage) && (
              <p className={`evidence-capture-message ${recordingEvidence ? 'is-recording' : ''}`} role="status">
                {evidenceMessage}
              </p>
            )}
          </article>

          <aside className="predictions-card">
            <div className="card-heading">
              <div>
                <h3>Latest predictions</h3>
                <p className="card-subtitle">From the most recent frame</p>
              </div>
              {inferenceMs !== null && <span className="frame-time">{inferenceMs} ms</span>}
            </div>
            {!running && detections.length === 0 ? (
              <div className="prediction-empty">Predictions appear here while monitoring.</div>
            ) : detections.length === 0 ? (
              <div className="prediction-empty">
                No detections above {((modelInfo?.confidence_threshold || 0.25) * 100).toFixed(0)}% confidence in this frame.
              </div>
            ) : (
              <ul className="prediction-list">
                {detections.map((detection, index) => (
                  <li
                    key={`${detection.class_id}-${index}`}
                    className={isNormalDetection(detection.label) ? 'normal-prediction' : 'review-prediction'}
                  >
                    <div className="prediction-topline">
                      <span className="prediction-indicator" />
                      <span className="prediction-name">{formatDetectionLabel(detection.label)}</span>
                      <strong>{(detection.confidence * 100).toFixed(1)}%</strong>
                    </div>
                    <div
                      className="confidence-track"
                      role="img"
                      aria-label={`${(detection.confidence * 100).toFixed(1)} percent confidence`}
                    >
                      <span style={{ width: `${detection.confidence * 100}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {running && suspiciousDetections.length > 0 && (
              <p className="review-note">
                {suspiciousDetections.length} prediction{suspiciousDetections.length === 1 ? '' : 's'} need invigilator review.
              </p>
            )}
          </aside>
        </section>

        <p className="page-note">
          Suspicious alerts can save a 5-second evidence clip. Alerts are indicators for human review, not proof of misconduct.
        </p>
      </div>
    </section>
  )
}
