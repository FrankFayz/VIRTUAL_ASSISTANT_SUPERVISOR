from django.urls import path

from .views import EvidenceListCreateView, EvidenceReviewView, LiveDetectionView, ModelInfoView


urlpatterns = [
    path('model-info/', ModelInfoView.as_view(), name='model-info'),
    path('live-detect/', LiveDetectionView.as_view(), name='live-detect'),
    path('evidence/', EvidenceListCreateView.as_view(), name='evidence-list-create'),
    path('evidence/<int:pk>/review/', EvidenceReviewView.as_view(), name='evidence-review'),
]
