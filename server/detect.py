"""Open-vocabulary detection (YOLO-World) for street conditions + privacy blur.
Runs on the laptop. Only type / bbox / confidence leave this module."""
from __future__ import annotations
import threading
from PIL import Image, ImageFilter
from pipeline import PROMPTS, PRIVACY_PROMPTS

_model = None
_lock = threading.Lock()
CLASSES = list(PROMPTS) + PRIVACY_PROMPTS


def model():
    global _model
    with _lock:
        if _model is None:
            from ultralytics import YOLOWorld
            m = YOLOWorld('yolov8s-worldv2.pt')       # downloaded once (~25 MB)
            m.set_classes(CLASSES)
            _model = m
    return _model


def detect(img: Image.Image, conf=0.22):
    """Returns (street, privacy): lists of {label, type, conf, bbox:(x0,y0,x1,y1) normalised}."""
    w, h = img.size
    res = model().predict(img, conf=conf, verbose=False)[0]
    street, privacy = [], []
    for b in res.boxes:
        label = CLASSES[int(b.cls)]
        x0, y0, x1, y1 = b.xyxy[0].tolist()
        d = {'label': label, 'conf': float(b.conf), 'bbox': (x0 / w, y0 / h, x1 / w, y1 / h)}
        if label in PRIVACY_PROMPTS:
            privacy.append(d)
        else:
            d['type'] = PROMPTS[label]
            street.append(d)
    return street, privacy


def blur_regions(img: Image.Image, boxes, pad=0.04):
    """Blur people, faces, cars and plates before footage is written to disk."""
    out = img.copy()
    w, h = img.size
    for b in boxes:
        x0, y0, x1, y1 = b['bbox']
        box = (max(0, int((x0 - pad) * w)), max(0, int((y0 - pad) * h)), min(w, int((x1 + pad) * w)), min(h, int((y1 + pad) * h)))
        if box[2] - box[0] < 2 or box[3] - box[1] < 2:
            continue
        region = out.crop(box).filter(ImageFilter.GaussianBlur(radius=max(8, (box[2] - box[0]) // 8)))
        out.paste(region, box)
    return out
