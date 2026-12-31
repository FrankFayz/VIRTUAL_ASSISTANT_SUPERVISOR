from __future__ import annotations

from pathlib import Path
from threading import Lock
from typing import Any

import numpy as np
from django.conf import settings
from ultralytics import YOLO


class ModelLoadError(RuntimeError):
    """Raised when the configured fine-tuned weights cannot be loaded."""


class DetectionError(RuntimeError):
    """Raised when inference cannot be completed for an input frame."""


def _class_names(raw_names: Any) -> dict[int, str]:
    if isinstance(raw_names, dict):
        return {int(class_id): str(name) for class_id, name in raw_names.items()}
    return {class_id: str(name) for class_id, name in enumerate(raw_names)}


class YOLODetector:
    """Thread-safe, lazy-loaded detector for the configured VAS weights."""

    def __init__(self, model_path, confidence, image_size, iou, device):
        self.model_path = Path(model_path)
        self.confidence = confidence
        self.image_size = image_size
        self.iou = iou
        self.device = self._resolve_device(device)
        self._model = None
        self._names = {}
        self._load_lock = Lock()
        self._inference_lock = Lock()

    @staticmethod
    def _resolve_device(device):
        requested = str(device or 'cpu').strip().lower()
        if requested != 'auto':
            return device or 'cpu'

        try:
            import torch
            return 0 if torch.cuda.is_available() else 'cpu'
        except Exception:
            return 'cpu'

    @property
    def model(self):
        if self._model is None:
            with self._load_lock:
                if self._model is None:
                    self._load()
        return self._model

    def _load(self):
        if not self.model_path.is_file():
            raise ModelLoadError(
                f'Configured YOLO weights were not found: {self.model_path}. '
                'Place the configured fine-tuned weights at this path or set VAS_MODEL_PATH.'
            )

        try:
            model = YOLO(str(self.model_path))
            self._model = model
            self._names = _class_names(model.names)
        except Exception as error:
            raise ModelLoadError(
                f'Unable to load YOLO weights from {self.model_path}: {error}'
            ) from error

    def metadata(self):
        model = self.model
        return {
            'model': self.model_path.name,
            'task': model.task,
            'classes': [
                {'id': class_id, 'name': name}
                for class_id, name in self._names.items()
            ],
            'confidence_threshold': self.confidence,
            'image_size': self.image_size,
            'iou_threshold': self.iou,
            'device': self.device,
        }

    def detect(self, image: np.ndarray) -> dict[str, Any]:
        if not isinstance(image, np.ndarray) or image.size == 0:
            raise DetectionError('A non-empty image frame is required.')
        if image.ndim not in (2, 3):
            raise DetectionError('The image frame must have two or three dimensions.')

        try:
            with self._inference_lock:
                result = self.model.predict(
                    source=image,
                    conf=self.confidence,
                    imgsz=self.image_size,
                    iou=self.iou,
                    device=self.device,
                    verbose=False,
                )[0]
        except ModelLoadError:
            raise
        except Exception as error:
            raise DetectionError(f'YOLO inference failed: {error}') from error

        detections = []
        boxes = getattr(result, 'boxes', None)
        if boxes is not None:
            for box in boxes:
                class_id = int(box.cls.item())
                detections.append({
                    'class_id': class_id,
                    'label': self._names.get(class_id, str(class_id)),
                    'confidence': float(box.conf.item()),
                    'box_xyxy': [float(value) for value in box.xyxy[0].tolist()],
                })

        height, width = image.shape[:2]
        return {
            'frame_width': width,
            'frame_height': height,
            'detections': detections,
        }


_detector = YOLODetector(
    model_path=getattr(
        settings,
        'VAS_MODEL_PATH',
        settings.BASE_DIR.parent
        / 'VAS_fine_tuned_model'
        / 'VAS_fine_tuned_model'
        / 'weights'
        / 'best.pt',
    ),
    confidence=getattr(settings, 'VAS_YOLO_CONFIDENCE', 0.25),
    image_size=getattr(settings, 'VAS_YOLO_IMAGE_SIZE', 640),
    iou=getattr(settings, 'VAS_YOLO_IOU', 0.45),
    device=getattr(settings, 'VAS_YOLO_DEVICE', 'cpu'),
)


def get_detector():
    return _detector
