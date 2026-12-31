import json
from time import perf_counter

import cv2
import numpy as np
from django.core.files.storage import default_storage
from django.db import transaction
from django.urls import reverse
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework import status
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import Evidence
from .services import DetectionError, ModelLoadError, get_detector


MAX_FRAME_SIZE = 4 * 1024 * 1024
MAX_EVIDENCE_VIDEO_SIZE = 25 * 1024 * 1024


def _parse_detected_at(value):
    if not value:
        return timezone.now()
    parsed = parse_datetime(str(value))
    if parsed is None:
        raise ValueError('detected_at must be a valid ISO-8601 timestamp.')
    if timezone.is_naive(parsed):
        parsed = timezone.make_aware(parsed)
    return parsed


def _parse_detection_history(value):
    if value in (None, ''):
        return []
    if isinstance(value, list):
        return value
    try:
        parsed = json.loads(value)
    except (TypeError, json.JSONDecodeError) as error:
        raise ValueError('detection_history must be a JSON array.') from error
    if not isinstance(parsed, list):
        raise ValueError('detection_history must be a JSON array.')
    return parsed


def _validate_video(upload, field_name):
    if upload is None:
        raise ValueError(f'{field_name} is required.')
    if upload.size > MAX_EVIDENCE_VIDEO_SIZE:
        raise ValueError(f'{field_name} exceeds the 25 MB limit.')
    content_type = getattr(upload, 'content_type', '') or ''
    if not content_type.startswith('video/'):
        raise ValueError(f'{field_name} must be a video file.')


def _evidence_payload(evidence):
    return {
        'id': evidence.pk,
        'incident_id': str(evidence.incident_id),
        'camera': evidence.camera,
        'detected_behaviour': evidence.detected_behaviour,
        'confidence': evidence.confidence,
        'time': evidence.detected_at.isoformat(),
        'detected_at': evidence.detected_at.isoformat(),
        'review_status': evidence.get_review_status_display(),
        'original_video_url': evidence.original_video.url if evidence.original_video else '',
        'summary': evidence.summary,
        'detection_history': evidence.detection_history,
        'model_name': evidence.model_name,
        'review_url': reverse('evidence-review', kwargs={'pk': evidence.pk}),
    }


class ModelInfoView(APIView):
    def get(self, request):
        try:
            return Response(get_detector().metadata())
        except ModelLoadError as error:
            return Response({'detail': str(error)}, status=status.HTTP_503_SERVICE_UNAVAILABLE)


class LiveDetectionView(APIView):
    parser_classes = [MultiPartParser]

    def post(self, request):
        frame = request.FILES.get('frame')
        if frame is None:
            return Response(
                {'detail': 'A camera frame is required.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if frame.size > MAX_FRAME_SIZE:
            return Response(
                {'detail': 'Camera frame exceeds the 4 MB limit.'},
                status=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            )

        encoded_frame = np.frombuffer(frame.read(), dtype=np.uint8)
        image = cv2.imdecode(encoded_frame, cv2.IMREAD_COLOR)
        if image is None:
            return Response(
                {'detail': 'The uploaded frame is not a valid image.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        started_at = perf_counter()
        try:
            detection_result = get_detector().detect(image)
        except ModelLoadError as error:
            return Response({'detail': str(error)}, status=status.HTTP_503_SERVICE_UNAVAILABLE)
        except DetectionError as error:
            return Response({'detail': str(error)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)
        inference_ms = (perf_counter() - started_at) * 1000

        return Response({
            'frame_width': detection_result['frame_width'],
            'frame_height': detection_result['frame_height'],
            'inference_ms': round(inference_ms, 1),
            'detections': detection_result['detections'],
        })


class EvidenceListCreateView(APIView):
    parser_classes = [MultiPartParser, FormParser]
    authentication_classes = []

    def get(self, request):
        evidence = Evidence.objects.all()
        return Response([_evidence_payload(item) for item in evidence])

    def post(self, request):
        original_video = request.FILES.get('original_video')
        try:
            _validate_video(original_video, 'original_video')
            detected_behaviour = str(request.data.get('detected_behaviour', '')).strip()
            if not detected_behaviour:
                raise ValueError('detected_behaviour is required.')
            confidence = float(request.data.get('confidence', ''))
            if not 0 <= confidence <= 1:
                raise ValueError('confidence must be between 0 and 1.')
            detected_at = _parse_detected_at(request.data.get('detected_at'))
            detection_history = _parse_detection_history(request.data.get('detection_history'))
        except (TypeError, ValueError) as error:
            return Response({'detail': str(error)}, status=status.HTTP_400_BAD_REQUEST)

        evidence = Evidence.objects.create(
            camera=str(request.data.get('camera', '')).strip(),
            detected_behaviour=detected_behaviour,
            confidence=confidence,
            detected_at=detected_at,
            original_video=original_video,
            summary=str(request.data.get('summary', '')).strip(),
            detection_history=detection_history,
            model_name=str(request.data.get('model_name', '')).strip(),
        )
        return Response(_evidence_payload(evidence), status=status.HTTP_201_CREATED)

    def delete(self, request):
        evidence_records = list(Evidence.objects.all())
        video_names = {
            evidence.original_video.name
            for evidence in evidence_records
            if evidence.original_video and evidence.original_video.name
        }

        with transaction.atomic():
            deleted_count, _ = Evidence.objects.all().delete()

        deleted_files = 0
        failed_files = []
        for video_name in video_names:
            try:
                if default_storage.exists(video_name):
                    default_storage.delete(video_name)
                    deleted_files += 1
            except OSError:
                failed_files.append(video_name)

        response_data = {
            'detail': f'{deleted_count} evidence record(s) cleared.',
            'deleted_count': deleted_count,
            'deleted_files': deleted_files,
        }
        if failed_files:
            response_data['file_cleanup_warning'] = (
                f'{len(failed_files)} video file(s) could not be removed from storage.'
            )
        return Response(response_data)


class EvidenceReviewView(APIView):
    authentication_classes = []
    ACTION_STATUS = {
        'reviewed': 'reviewed',
        'dismissed': 'dismissed',
        'escalated': 'escalated',
    }

    def post(self, request, pk):
        try:
            evidence = Evidence.objects.get(pk=pk)
        except Evidence.DoesNotExist:
            return Response({'detail': 'Evidence record was not found.'}, status=status.HTTP_404_NOT_FOUND)

        action = str(request.data.get('action', '')).strip().lower()
        if action not in self.ACTION_STATUS:
            return Response(
                {'detail': 'action must be reviewed, dismissed, or escalated.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        evidence.review_status = self.ACTION_STATUS[action]
        evidence.review_comment = str(request.data.get('comment', '')).strip()
        evidence.reviewed_at = timezone.now()
        evidence.save(update_fields=['review_status', 'review_comment', 'reviewed_at'])
        return Response(_evidence_payload(evidence))
