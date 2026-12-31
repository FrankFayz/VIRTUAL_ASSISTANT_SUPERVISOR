import io
import json
import tempfile
from pathlib import Path
from unittest.mock import patch

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import SimpleTestCase, TestCase
from PIL import Image
from rest_framework.test import APIClient


class LiveDetectionApiTests(SimpleTestCase):
    def setUp(self):
        self.client = APIClient(HTTP_HOST='localhost')

    def make_frame(self):
        image_buffer = io.BytesIO()
        Image.new('RGB', (320, 240), 'white').save(image_buffer, format='JPEG')
        return SimpleUploadedFile(
            'frame.jpg',
            image_buffer.getvalue(),
            content_type='image/jpeg',
        )

    def test_model_info_reports_loaded_model_and_dynamic_classes(self):
        detector = {
            'model': 'best.pt',
            'task': 'detect',
            'classes': [
                {'id': 0, 'name': 'gesture_use'},
                {'id': 1, 'name': 'look_at_others_work'},
            ],
            'confidence_threshold': 0.25,
            'image_size': 640,
            'iou_threshold': 0.45,
            'device': 'cpu',
        }
        with patch('monitoring.views.get_detector') as get_detector:
            get_detector.return_value.metadata.return_value = detector
            response = self.client.get('/api/model-info/')

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['model'], 'best.pt')
        self.assertTrue(response.data['classes'])
        self.assertTrue(all(item['name'] for item in response.data['classes']))
        self.assertNotIn('test_metrics', response.data)

    def test_live_detection_returns_model_class_confidence_and_box(self):
        with patch('monitoring.views.get_detector') as get_detector:
            get_detector.return_value.detect.return_value = {
                'frame_width': 320,
                'frame_height': 240,
                'detections': [{
                    'class_id': 0,
                    'label': 'gesture_use',
                    'confidence': 0.8765,
                    'box_xyxy': [12.0, 24.0, 180.0, 200.0],
                }],
            }
            response = self.client.post(
                '/api/live-detect/',
                {'frame': self.make_frame()},
                format='multipart',
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data['detections'], [{
            'class_id': 0,
            'label': 'gesture_use',
            'confidence': 0.8765,
            'box_xyxy': [12.0, 24.0, 180.0, 200.0],
        }])

    def test_live_detection_rejects_missing_or_invalid_frame(self):
        missing = self.client.post('/api/live-detect/', {}, format='multipart')
        invalid = self.client.post(
            '/api/live-detect/',
            {'frame': SimpleUploadedFile('frame.jpg', b'not an image')},
            format='multipart',
        )

        self.assertEqual(missing.status_code, 400)
        self.assertEqual(invalid.status_code, 400)


class EvidenceApiTests(TestCase):
    def setUp(self):
        self.client = APIClient(HTTP_HOST='localhost')

    def make_video(self, name):
        return SimpleUploadedFile(
            name,
            b'webm-test-content',
            content_type='video/webm',
        )

    def test_evidence_upload_is_saved_and_listed_from_sqlite(self):
        with tempfile.TemporaryDirectory() as media_root, self.settings(MEDIA_ROOT=media_root):
            response = self.client.post(
                '/api/evidence/',
                {
                    'camera': 'Exam Hall Camera 1',
                    'detected_behaviour': 'phone_cheating',
                    'confidence': '0.91',
                    'detected_at': '2026-12-17T10:30:00Z',
                    'model_name': 'best.pt',
                    'summary': 'Phone Cheating detected at 91.0% confidence.',
                    'detection_history': json.dumps([
                        {'label': 'phone_cheating', 'confidence': 0.91, 'box_xyxy': [1, 2, 3, 4]},
                    ]),
                    'original_video': self.make_video('original.webm'),
                },
                format='multipart',
            )

            self.assertEqual(response.status_code, 201)
            self.assertEqual(response.data['detected_behaviour'], 'phone_cheating')
            self.assertEqual(response.data['review_status'], 'Unreviewed')
            self.assertTrue(response.data['original_video_url'])

            listed = self.client.get('/api/evidence/')
            self.assertEqual(listed.status_code, 200)
            self.assertEqual(len(listed.data), 1)
            self.assertEqual(listed.data[0]['incident_id'], response.data['incident_id'])

            review = self.client.post(
                response.data['review_url'],
                {'action': 'escalated', 'comment': 'Needs senior invigilator review.'},
                format='json',
            )
            self.assertEqual(review.status_code, 200)
            self.assertEqual(review.data['review_status'], 'Escalated')

    def test_clear_evidence_removes_records_and_uploaded_videos(self):
        with tempfile.TemporaryDirectory() as media_root, self.settings(MEDIA_ROOT=media_root):
            first = self.client.post(
                '/api/evidence/',
                {
                    'camera': 'Exam Hall Camera 1',
                    'detected_behaviour': 'phone_cheating',
                    'confidence': '0.91',
                    'detected_at': '2026-12-17T10:30:00Z',
                    'original_video': self.make_video('first.webm'),
                },
                format='multipart',
            )
            second = self.client.post(
                '/api/evidence/',
                {
                    'camera': 'Exam Hall Camera 2',
                    'detected_behaviour': 'looking_away',
                    'confidence': '0.76',
                    'detected_at': '2026-12-17T10:31:00Z',
                    'original_video': self.make_video('second.webm'),
                },
                format='multipart',
            )

            self.assertEqual(first.status_code, 201)
            self.assertEqual(second.status_code, 201)
            self.assertEqual(Evidence.objects.count(), 2)

            cleared = self.client.delete('/api/evidence/')

            self.assertEqual(cleared.status_code, 200)
            self.assertEqual(cleared.data['deleted_count'], 2)
            self.assertEqual(Evidence.objects.count(), 0)
            self.assertFalse(any(path.is_file() for path in Path(media_root).rglob('*')))
