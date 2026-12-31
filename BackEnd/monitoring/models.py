import uuid

from django.db import models


class Evidence(models.Model):
    REVIEW_STATUS_CHOICES = [
        ('unreviewed', 'Unreviewed'),
        ('reviewed', 'Reviewed'),
        ('dismissed', 'Dismissed'),
        ('escalated', 'Escalated'),
    ]

    incident_id = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    camera = models.CharField(max_length=255, blank=True)
    detected_behaviour = models.CharField(max_length=100)
    confidence = models.FloatField()
    detected_at = models.DateTimeField()
    original_video = models.FileField(upload_to='evidence/original/')
    summary = models.TextField(blank=True)
    detection_history = models.JSONField(default=list, blank=True)
    model_name = models.CharField(max_length=255, blank=True)
    review_status = models.CharField(
        max_length=20,
        choices=REVIEW_STATUS_CHOICES,
        default='unreviewed',
    )
    review_comment = models.TextField(blank=True)
    reviewed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-detected_at', '-created_at']

    def __str__(self):
        return f'{self.incident_id} - {self.detected_behaviour}'
