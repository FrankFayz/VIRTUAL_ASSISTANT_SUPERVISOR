from django.contrib import admin

from .models import Evidence


@admin.register(Evidence)
class EvidenceAdmin(admin.ModelAdmin):
    list_display = ('incident_id', 'detected_behaviour', 'camera', 'confidence', 'review_status', 'detected_at')
    list_filter = ('review_status', 'detected_behaviour', 'camera')
    search_fields = ('incident_id', 'camera', 'detected_behaviour', 'review_comment')
