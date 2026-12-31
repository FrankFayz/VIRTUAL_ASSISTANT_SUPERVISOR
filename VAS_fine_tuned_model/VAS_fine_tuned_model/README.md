
VAS FINE-TUNED YOLOv8n MODEL
============================

Version: 1.0
Architecture: YOLOv8n
Task: Object Detection
Input Image Size: 640 x 640

CLASSES
-------
0 - gesture_use
1 - look_at_others_work
2 - normal
3 - paper_cheating
4 - phone_cheating

IMPORTANT FILES
---------------
weights/best.pt:
The best fine-tuned model. Use this for Django integration.

weights/last.pt:
Final training checkpoint. Kept as a backup.

config/model_config.json:
Class mapping and inference configuration.

requirements.txt:
Python dependencies.

inference_test.py:
Standalone image inference test.

INSTALLATION
------------
Install dependencies using:

pip install -r requirements.txt

TESTING
-------
Run:

python inference_test.py --image path/to/image.jpg

IMPORTANT
---------
VAS identifies suspicious visual behaviours for review.
A detection is not definitive proof of examination malpractice.
An invigilator must review the available evidence.
