function labelKey(value) {
  return String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_')
}

export function formatDetectionLabel(value) {
  const label = String(value || 'Unknown detection').replaceAll('_', ' ')
  return label.replace(/\b\w/g, (character) => character.toUpperCase())
}

export function isNormalDetection(value) {
  return labelKey(value) === 'normal'
}
