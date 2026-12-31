
from ultralytics import YOLO
import argparse

parser = argparse.ArgumentParser()
parser.add_argument("--image", required=True)
parser.add_argument("--conf", type=float, default=0.25)
args = parser.parse_args()

MODEL_PATH = "weights/best.pt"

model = YOLO(MODEL_PATH)

results = model.predict(
    source=args.image,
    imgsz=640,
    conf=args.conf,
    iou=0.45,
    save=True
)

for result in results:
    for box in result.boxes:
        class_id = int(box.cls[0])
        confidence = float(box.conf[0])
        class_name = model.names[class_id]

        print(
            f"Detection: {class_name} | "
            f"Confidence: {confidence:.4f}"
        )

print("Inference completed.")
